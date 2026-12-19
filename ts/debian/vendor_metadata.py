#!/usr/bin/python3
# Copyright 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
"""Check and regenerate the catalogue's vendored-dependency metadata.

The vendor manifest, the copyright map, the notice manifest and debian/copyright describe the exact Yarn cache that
yarn.lock selects. ``check`` needs no cache: it fails when any of them disagrees with yarn.lock, package.json,
.yarnrc.yml, the dependency patches or with each other, so CI rejects a lockfile change whose packaging metadata was
not regenerated. ``refresh`` regenerates all four from a prefetched cache: archives whose bytes are unchanged keep
their reviewed records, removed archives lose theirs, and every new archive needs a review record (see
README.source). No network access, publication or licensing decision is performed.
"""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import tempfile
import zipfile

MANIFEST = 'debian/vendor-manifest.json'
COPYRIGHT_MAP = 'debian/copyright-map.json'
NOTICES = 'debian/notice-manifest.json'
COPYRIGHT = 'debian/copyright'
LICENSE_TEXTS = 'debian/license-texts.json'
PROVENANCE = 'debian/third-party-provenance.json'
STANZA = 'Files: vendor/yarn-cache/'
STANZA_COMMENT = (' Exact nested-file scopes, original metadata, evidence and archive digest are\n'
                  ' recorded in copyright-map.json. License choices and bundled component grants\n'
                  ' retain their individual scopes; original notices are in dependency-notices/.')
LIFECYCLE_SCRIPTS = ('preinstall', 'install', 'postinstall')
NATIVE_SUFFIXES = ('.node',)
LICENSE_ID = re.compile(r'[A-Za-z0-9][A-Za-z0-9.+-]*')
SUPPLEMENTAL_DIR = 'debian/upstream-notices'
MANIFEST_REVIEW = ('license', 'repository', 'notice_files')
COPYRIGHT_REVIEW = ('license', 'archive_licenses', 'copyright', 'author_metadata', 'evidence', 'exceptions', 'review')


class MetadataError(ValueError):
    """Packaging metadata disagrees with the dependency inputs or with itself."""


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def dump_json(data):
    """The serialization of every reviewed JSON file, so unchanged data keeps its exact bytes."""
    return (json.dumps(data, indent=2, ensure_ascii=False) + '\n').encode()


def parse_lock(text):
    """Return {descriptor: fields} for the top-level scalar fields of each yarn.lock entry."""
    entries = {}
    current = None
    for number, line in enumerate(text.splitlines(), 1):
        if not line.strip() or line.startswith('#'):
            continue
        if not line.startswith(' '):
            if not line.endswith(':'):
                raise MetadataError(f'yarn.lock:{number}: unexpected line')
            key = line[:-1].strip('"')
            if key in entries:
                raise MetadataError(f'yarn.lock:{number}: duplicate entry {key}')
            current = entries[key] = {}
        elif line.startswith('  ') and not line.startswith('   '):
            if current is None:
                raise MetadataError(f'yarn.lock:{number}: field outside an entry')
            name, _, value = line.strip().partition(':')
            if value.strip():
                current[name] = value.strip().strip('"')
    return entries


def package_name(resolution):
    """The package name of a resolution such as @scope/name@npm:1.0.0 or name@patch:name@npm%3A1.0.0#..."""
    scoped = resolution.startswith('@')
    name = resolution[1:].partition('@')[0] if scoped else resolution.partition('@')[0]
    if not name:
        raise MetadataError('Invalid yarn.lock resolution: ' + resolution)
    return ('@' + name) if scoped else name


def supported_architectures(config_text):
    """The os/cpu/libc values that .yarnrc.yml prefetches for package builders ("current" is the build host)."""
    supported = {}
    section = None
    for line in config_text.splitlines():
        if line.startswith('supportedArchitectures:'):
            section = supported
            continue
        if section is not None:
            match = re.fullmatch(r'  (os|cpu|libc): \[(.*)\]', line)
            if match:
                values = {value.strip() for value in match.group(2).split(',')} - {'current'}
                section[match.group(1)] = values
            elif line and not line.startswith(' '):
                section = None
    if set(supported) != {'os', 'cpu', 'libc'}:
        raise MetadataError('.yarnrc.yml must list supportedArchitectures os, cpu and libc')
    return supported


def condition_supported(conditions, supported):
    """Whether a yarn.lock conditions expression (only "&" of key=value terms) selects a supported builder."""
    for term in conditions.split('&'):
        key, _, value = term.strip().partition('=')
        if key not in supported or not value:
            raise MetadataError('Unsupported yarn.lock condition: ' + conditions)
        if value not in supported[key]:
            return False
    return True


def expected_archives(lock_text, config_text):
    """The cache archives the lock selects: [(name, version, checksum or None, cache key)] and the excluded count."""
    entries = parse_lock(lock_text)
    metadata = entries.pop('__metadata', None)
    if not metadata or 'cacheKey' not in metadata:
        raise MetadataError('yarn.lock has no __metadata cacheKey')
    supported = supported_architectures(config_text)
    expected = []
    excluded = 0
    for key, entry in entries.items():
        resolution = entry.get('resolution')
        if not resolution or 'version' not in entry:
            raise MetadataError('yarn.lock entry without resolution or version: ' + key)
        if '@workspace:' in resolution:
            excluded += 1
            continue
        conditions = entry.get('conditions')
        checksum = entry.get('checksum')
        # Yarn records a checksum for every archive it fetched (fsevents, for example, although only macOS installs
        # it); an entry without one is fetched only when its conditions match a supported package builder.
        if checksum is None and conditions and not condition_supported(conditions, supported):
            excluded += 1
            continue
        if checksum is not None:
            key_part, _, digest = checksum.partition('/')
            if key_part != metadata['cacheKey'] or not re.fullmatch('[0-9a-f]{128}', digest):
                raise MetadataError('Invalid yarn.lock checksum for ' + resolution)
            checksum = digest
        elif not conditions:
            raise MetadataError('yarn.lock entry without checksum or conditions: ' + resolution)
        expected.append((package_name(resolution), entry['version'], checksum, metadata['cacheKey']))
    return expected, excluded


def archive_for(record_names, name, version, checksum, cache_key):
    """The single archive name for a lock entry: by checksum prefix, or by name, version and cache key."""
    if checksum is not None:
        suffix = '-' + checksum[:10] + '.zip'
        matches = [archive for archive in record_names if archive.endswith(suffix)]
    else:
        slug = name.lstrip('@').replace('/', '-') + '-npm-' + version + '-'
        matches = [archive for archive in record_names
                   if archive.startswith(('@' if name.startswith('@') else '') + slug)
                   and archive.endswith('-' + cache_key + '.zip')]
    if len(matches) != 1:
        raise MetadataError(f'{name}@{version}: expected exactly one cache archive, found {len(matches)}')
    return matches[0]


def license_ids(expressions):
    return sorted(set(LICENSE_ID.findall(' '.join(expressions))) - {'AND', 'OR'})


def render_stanza(record):
    """The debian/copyright paragraph of an archive whose license expressions combine only with AND.

    Returns None for OR expressions, whose license line was written by hand when they were reviewed."""
    expressions = [record['license'], *record['archive_licenses'], *[e['license'] for e in record['exceptions']]]
    if any(' OR ' in expression for expression in expressions):
        return None
    holders = record['copyright'] or ['Not stated in the upstream archive']
    return (STANZA + record['archive'] + '\nCopyright: ' + '\n '.join(holders)
            + '\nLicense: ' + ' and '.join(license_ids(expressions))
            + '\nComment: ' + record['name'] + ' ' + record['version'] + '.\n' + STANZA_COMMENT)


def archive_stanzas(text):
    """Split debian/copyright into its paragraphs and index the archive ones."""
    paragraphs = text.split('\n\n')
    stanzas = {}
    for index, paragraph in enumerate(paragraphs):
        if paragraph.startswith(STANZA):
            name = paragraph[len(STANZA):].partition('\n')[0]
            if name in stanzas:
                raise MetadataError('debian/copyright has two paragraphs for ' + name)
            stanzas[name] = index
    return paragraphs, stanzas


def read(root, relative):
    path = root / relative
    if path.is_symlink() or not path.is_file():
        raise MetadataError('Missing metadata input: ' + relative)
    return path.read_bytes()


def lock_patches(lock):
    """The repository patch files that yarn.lock applies."""
    return set(re.findall(r'#\./(dependency-patches/[^:"&]+\.patch)::', lock.decode()))


def check_bound(data, expected, label):
    if sha256(data) != expected:
        raise MetadataError(f'{label} changed; regenerate the vendored-dependency metadata')


def malformed(function):
    """Report missing or mistyped fields of the metadata or reviews as metadata errors."""
    def wrapper(*args, **kwargs):
        try:
            return function(*args, **kwargs)
        except (KeyError, TypeError, AttributeError, json.JSONDecodeError, UnicodeDecodeError) as error:
            raise MetadataError(f'Malformed metadata or review ({type(error).__name__}: {error})') from error
    wrapper.__name__, wrapper.__doc__ = function.__name__, function.__doc__
    return wrapper


@malformed
def check(root):
    """Verify the metadata against the dependency inputs without the cache; return a summary."""
    manifest_bytes = read(root, MANIFEST)
    manifest = json.loads(manifest_bytes)
    lock = read(root, 'yarn.lock')
    config = read(root, '.yarnrc.yml')
    for data, field, label in [(lock, 'lock_sha256', 'yarn.lock'), (read(root, 'package.json'), 'package_sha256',
                               'package.json'), (config, 'yarn_config_sha256', '.yarnrc.yml')]:
        check_bound(data, manifest[field], label)
    if lock_patches(lock) != set(manifest['patches']):
        raise MetadataError('The manifest patches differ from the patches yarn.lock applies')
    for name, expected in manifest['patches'].items():
        check_bound(read(root, name), expected, name)

    records = {record['archive']: record for record in manifest['archives']}
    if len(records) != len(manifest['archives']) or list(records) != sorted(records):
        raise MetadataError('Manifest archives must be unique and sorted')
    expected, excluded = expected_archives(lock.decode(), config.decode())
    selected = {}
    for name, version, checksum, cache_key in expected:
        archive = archive_for(records, name, version, checksum, cache_key)
        if archive in selected:
            raise MetadataError('Two yarn.lock entries select ' + archive)
        record = records[archive]
        if (record['name'], record['version']) != (name, version):
            raise MetadataError(f'{archive}: manifest says {record["name"]}@{record["version"]}, '
                                f'yarn.lock {name}@{version}')
        selected[archive] = record
    if set(selected) != set(records):
        raise MetadataError('Manifest archives yarn.lock does not select: '
                            + ', '.join(sorted(set(records) - set(selected))))

    mapping = json.loads(read(root, COPYRIGHT_MAP))
    check_bound(manifest_bytes, mapping['vendor_manifest_sha256'], 'The copyright map\'s vendor manifest')
    copyright_bytes = read(root, COPYRIGHT)
    texts = json.loads(read(root, LICENSE_TEXTS))['licenses']
    for data, field, label in [(copyright_bytes, 'copyright_sha256', 'debian/copyright'),
                               (read(root, LICENSE_TEXTS), 'license_texts_sha256', 'license-texts.json'),
                               (read(root, PROVENANCE), 'provenance_sha256', 'third-party-provenance.json')]:
        check_bound(data, mapping[field], label)
    mapped = {record['archive']: record for record in mapping['archives']}
    if list(mapped) != list(records):
        raise MetadataError('The copyright map must cover the manifest archives, in order')
    for archive, record in mapped.items():
        source = records[archive]
        if (record['sha256'], record['name'], record['version']) != (source['sha256'], source['name'],
                                                                      source['version']):
            raise MetadataError('The copyright map differs from the manifest: ' + archive)
        expressions = [record['license'], *record['archive_licenses'], *[e['license'] for e in record['exceptions']]]
        missing = set(license_ids(expressions)) - set(texts)
        if missing:
            raise MetadataError(f'{archive}: no license text for {", ".join(sorted(missing))}')
        if not record['copyright'] or not record['evidence'] or not record['review']:
            raise MetadataError('Unreviewed copyright record: ' + archive)
    for review in mapping['scanner_review']:
        if review['archive'] not in records:
            raise MetadataError('Scanner review of an archive that is not vendored: ' + review['archive'])

    paragraphs, stanzas = archive_stanzas(copyright_bytes.decode())
    if set(stanzas) != set(records):
        raise MetadataError('debian/copyright archive paragraphs differ from the manifest: '
                            + ', '.join(sorted(set(stanzas) ^ set(records))))
    for archive, index in stanzas.items():
        rendered = render_stanza(mapped[archive])
        if rendered is not None and paragraphs[index] != rendered:
            raise MetadataError('debian/copyright paragraph differs from the copyright map: ' + archive)
    licenses = {p.partition('\n')[0][len('License: '):] for p in paragraphs if p.startswith('License: ')}
    if licenses != set(texts):
        raise MetadataError('debian/copyright license paragraphs differ from license-texts.json')

    notices = json.loads(read(root, NOTICES))
    check_bound(manifest_bytes, notices['vendor_manifest_sha256'], 'The notice manifest\'s vendor manifest')
    if list(notices['bundled']) != list(records):
        raise MetadataError('The notice manifest must cover the manifest archives, in order')
    for archive, members in notices['bundled'].items():
        if sorted(members) != sorted(records[archive]['notice_files']):
            raise MetadataError('Bundled notices differ from the manifest: ' + archive)
    for supplement in notices['supplemental']:
        if supplement['archive'] not in records:
            raise MetadataError('Supplemental notice of an archive that is not vendored: ' + supplement['archive'])
    return {'archives': len(records), 'excluded': excluded, 'scanner_reviews': len(mapping['scanner_review'])}


def members_of(data):
    with zipfile.ZipFile(io.BytesIO(data)) as container:
        names = container.namelist()
        if len(set(names)) != len(names):
            raise MetadataError('Duplicate ZIP members')
        files = sorted(name for name in names if not name.endswith('/'))
        return files, {name: container.read(name) for name in files}


def root_package(name, contents):
    path = 'node_modules/' + name + '/package.json'
    if path not in contents:
        raise MetadataError('Archive has no package.json for ' + name)
    return json.loads(contents[path])


def lifecycle(name, contents):
    """Install-time code Yarn could run: root lifecycle scripts or an implicit node-gyp build, plus nested
    manifests that declare lifecycle scripts or binding.gyp files anywhere (which need review)."""
    root = 'node_modules/' + name + '/'
    package = root_package(name, contents)
    hooks = sorted(set(package.get('scripts') or {}) & set(LIFECYCLE_SCRIPTS))
    gyp = sorted(path for path in contents if PurePosixPath(path).name == 'binding.gyp')
    nested = sorted(path for path in contents if path.endswith('/package.json') and path != root + 'package.json'
                    and set(json.loads(contents[path]).get('scripts') or {}) & set(LIFECYCLE_SCRIPTS))
    return {'root_hooks': hooks, 'binding_gyp': gyp, 'nested_hooks': nested,
            'has_install_script': bool(hooks) or root + 'binding.gyp' in contents}


@malformed
def refresh(root, cache, reviews=None):
    """Regenerate the four metadata files from a prefetched cache; return a summary of the changes."""
    reviews = reviews or {'archives': {}, 'scanner_review': []}
    lock = read(root, 'yarn.lock')
    config = read(root, '.yarnrc.yml')
    old_manifest = json.loads(read(root, MANIFEST))
    old_records = {record['archive']: record for record in old_manifest['archives']}
    old_mapping = json.loads(read(root, COPYRIGHT_MAP))
    old_mapped = {record['archive']: record for record in old_mapping['archives']}
    old_notices = json.loads(read(root, NOTICES))

    cached = {path.name: path for path in cache.iterdir() if path.suffix == '.zip'}
    expected, _ = expected_archives(lock.decode(), config.decode())
    selected = {}
    for name, version, checksum, cache_key in expected:
        archive = archive_for(cached, name, version, checksum, cache_key)
        if archive in selected:
            raise MetadataError('Two yarn.lock entries select ' + archive)
        data = cached[archive].read_bytes()
        if checksum is not None and hashlib.sha512(data).hexdigest() != checksum:
            raise MetadataError('Cache archive differs from its yarn.lock checksum: ' + archive)
        selected[archive] = (name, version, data)
    unused = set(cached) - set(selected)
    if unused:
        raise MetadataError('The cache has archives yarn.lock does not select: ' + ', '.join(sorted(unused)))
    unknown = set(reviews['archives']) - (set(selected) - set(old_records))
    if unknown:
        raise MetadataError('Reviews of archives that are not new: ' + ', '.join(sorted(unknown)))
    texts = json.loads(read(root, LICENSE_TEXTS))['licenses']
    for archive, review in reviews['archives'].items():
        validate_review(archive, review, texts)

    manifest_records, mapped_records, bundled = [], [], {}
    scanner = [review for review in old_mapping['scanner_review'] if review['archive'] in selected]
    stanzas = {}
    old_text = read(root, COPYRIGHT).decode()
    if not old_text.endswith('\n') or old_text.endswith('\n\n'):
        raise MetadataError('debian/copyright must end with exactly one newline')
    old_paragraphs, old_stanzas = archive_stanzas(old_text[:-1])
    added = []
    for archive in sorted(selected):
        name, version, data = selected[archive]
        digest = sha256(data)
        if archive in old_records:
            if old_records[archive]['sha256'] != digest:
                raise MetadataError('A retained archive changed its bytes: ' + archive)
            manifest_records.append(old_records[archive])
            mapped_records.append(old_mapped[archive])
            bundled[archive] = old_notices['bundled'][archive]
            stanzas[archive] = old_paragraphs[old_stanzas[archive]]
            continue
        if archive not in reviews['archives']:
            raise MetadataError('New archive needs a review record: ' + archive)
        added.append(archive)
        members, contents = members_of(data)
        package = root_package(name, contents)
        if (package.get('name'), package.get('version')) != (name, version):
            raise MetadataError(f'{archive}: package.json is not {name}@{version}')
        found = lifecycle(name, contents)
        review = reviews['archives'][archive]
        if (found['root_hooks'] or found['binding_gyp'] or found['nested_hooks']) and not review.get('lifecycle'):
            raise MetadataError(f'{archive}: install-time code needs a lifecycle review: {found}')
        if 'from' in review:
            manifest_record, mapped_record, notice_hashes, scans = carried(review['from'], old_records,
                                                                           old_mapped, old_notices, old_mapping,
                                                                           name, package, contents)
            stanza_record = None
            scanner += [dict(scan, archive=archive) for scan in scans]
        else:
            manifest_record = dict(review['manifest'])
            mapped_record = dict(review['copyright'])
            notice_hashes = None
            stanza_record = review.get('debian_license')
        native = [path for path in members if path.endswith(NATIVE_SUFFIXES)]
        manifest_record = {'archive': archive, 'sha256': digest, 'name': name, 'version': version,
                           'license': manifest_record['license'], 'repository': manifest_record['repository'],
                           'notice_files': manifest_record['notice_files'], 'native_files': native,
                           'has_install_script': found['has_install_script'],
                           **({'license_review': manifest_record['license_review']}
                              if 'license_review' in manifest_record else {})}
        for path in manifest_record['notice_files']:
            if path not in contents:
                raise MetadataError(f'{archive}: notice file {path} is not in the archive')
        hashes = {path: sha256(contents[path]) for path in manifest_record['notice_files']}
        if notice_hashes is not None and hashes != notice_hashes:
            raise MetadataError(f'{archive}: notice bytes differ from {review["from"]}; review it as new')
        mapped_record = {'archive': archive, 'sha256': digest, 'name': name, 'version': version,
                         'declared_license': package.get('license'), 'license': mapped_record['license'],
                         'archive_licenses': mapped_record['archive_licenses'],
                         'copyright': mapped_record['copyright'], 'author_metadata': mapped_record['author_metadata'],
                         'evidence': mapped_record['evidence'], 'file_count': len(members),
                         'members_sha256': sha256('\n'.join(members).encode()),
                         'exceptions': mapped_record['exceptions'], 'review': mapped_record['review']}
        for exception in mapped_record['exceptions']:
            if not exception['files'] or not set(exception['files']) <= set(members) or not exception['basis']:
                raise MetadataError('Invalid copyright exception: ' + archive)
        for path in mapped_record['evidence']:
            if path not in contents:
                raise MetadataError(f'{archive}: evidence {path} is not in the archive')
        manifest_records.append(manifest_record)
        mapped_records.append(mapped_record)
        bundled[archive] = hashes
        stanza = render_stanza(mapped_record)
        if stanza is None:
            if not stanza_record:
                raise MetadataError(f'{archive}: an OR license needs a reviewed debian_license line')
            stanza = render_stanza({**mapped_record, 'archive_licenses': [], 'exceptions': [],
                                    'license': 'PLACEHOLDER'}).replace('License: PLACEHOLDER',
                                                                       'License: ' + stanza_record)
        stanzas[archive] = stanza
    scanner += reviews.get('scanner_review', [])
    for review in scanner:
        if review['archive'] not in selected:
            raise MetadataError('Scanner review of an archive that is not vendored: ' + review['archive'])

    manifest = dict(old_manifest, lock_sha256=sha256(lock), package_sha256=sha256(read(root, 'package.json')),
                    yarn_config_sha256=sha256(config), archives=manifest_records,
                    patches={name: sha256(read(root, name)) for name in sorted(lock_patches(lock))})
    manifest_bytes = dump_json(manifest)

    # Archive paragraphs follow the header paragraphs, then come the other paragraphs and the license texts.
    licensed = [index for index, paragraph in enumerate(old_paragraphs) if paragraph.startswith('License: ')]
    if licensed and licensed != list(range(licensed[0], len(old_paragraphs))):
        raise MetadataError('debian/copyright license paragraphs must come last')
    if old_stanzas:
        first, last = min(old_stanzas.values()), max(old_stanzas.values())
        if sorted(old_stanzas.values()) != list(range(first, last + 1)):
            raise MetadataError('debian/copyright archive paragraphs must be contiguous')
    else:
        first = last = (licensed[0] if licensed else len(old_paragraphs))
        last -= 1
    tail = [p for p in old_paragraphs[last + 1:] if not p.startswith('License: ')]
    licenses = ['License: ' + name + '\n' + '\n'.join(' ' + line if line else ' .'
                                                       for line in text.rstrip('\n').split('\n'))
                for name, text in texts.items()]
    existing = {p.partition('\n')[0]: p for p in old_paragraphs[last + 1:] if p.startswith('License: ')}
    licenses = [existing.get(paragraph.partition('\n')[0], paragraph) for paragraph in licenses]
    licenses.sort(key=lambda paragraph: paragraph.partition('\n')[0])
    copyright_bytes = '\n\n'.join(old_paragraphs[:first] + [stanzas[a] for a in sorted(stanzas)]
                                  + tail + licenses).encode() + b'\n'

    mapping = dict(old_mapping, vendor_manifest_sha256=sha256(manifest_bytes), archives=mapped_records,
                   scanner_review=scanner, copyright_sha256=sha256(copyright_bytes),
                   license_texts_sha256=sha256(read(root, LICENSE_TEXTS)),
                   provenance_sha256=sha256(read(root, PROVENANCE)))
    # the supplemental upstream notices of removed archives go with them, files included
    supplemental, dropped = [], []
    for supplement in old_notices['supplemental']:
        if supplement['archive'] in selected:
            supplemental.append(supplement)
            continue
        relative = PurePosixPath(supplement['file'])
        if relative.parent != PurePosixPath(SUPPLEMENTAL_DIR) or relative.name in ('', '.', '..'):
            raise MetadataError('Invalid supplemental notice path: ' + supplement['file'])
        dropped.append(str(relative))
    notices = dict(old_notices, vendor_manifest_sha256=sha256(manifest_bytes), bundled=bundled,
                   supplemental=supplemental)
    replace_files(root, {MANIFEST: manifest_bytes, COPYRIGHT: copyright_bytes, COPYRIGHT_MAP: dump_json(mapping),
                         NOTICES: dump_json(notices)})
    # after the records no longer name them; a file that is already gone needs nothing
    for relative in dropped:
        (root / relative).unlink(missing_ok=True)
    return {'archives': len(manifest_records), 'added': added,
            'removed': sorted(set(old_records) - set(selected)), 'dropped_notices': dropped}


def validate_review(archive, review, texts):
    """A review either carries the predecessor's records forward or gives every reviewed field."""
    if not isinstance(review, dict):
        raise MetadataError('Invalid review record: ' + archive)
    if 'from' in review:
        if set(review) - {'from', 'lifecycle'}:
            raise MetadataError(f'{archive}: a carried review takes only "from" and "lifecycle"')
        return
    manifest, mapping = review.get('manifest'), review.get('copyright')
    if not isinstance(manifest, dict) or not isinstance(mapping, dict):
        raise MetadataError(f'{archive}: a review needs "manifest" and "copyright" records, or "from"')
    missing = [key for key in MANIFEST_REVIEW if key not in manifest]
    missing += [key for key in COPYRIGHT_REVIEW if key not in mapping]
    if missing:
        raise MetadataError(f'{archive}: the review lacks {", ".join(missing)}')
    if not mapping['copyright'] or not mapping['evidence'] or not mapping['review']:
        raise MetadataError(f'{archive}: copyright holders, evidence and the review are required')
    # an archive without a license or notice file (such as a prebuilt binding) has an empty list
    if not isinstance(manifest['notice_files'], list):
        raise MetadataError(f'{archive}: notice_files must be a list of the archive\'s notice files')
    expressions = [mapping['license'], *mapping['archive_licenses'], *[e['license'] for e in mapping['exceptions']]]
    absent = set(license_ids(expressions)) - set(texts)
    if absent:
        raise MetadataError(f'{archive}: add the license text first: {", ".join(sorted(absent))}')


def replace_files(root, files):
    """Write every file beside its target first, then replace them, so a failure leaves the old set intact."""
    written = {}
    try:
        for relative, data in files.items():
            target = root / relative
            handle, temporary = tempfile.mkstemp(dir=target.parent, prefix='.' + target.name + '.')
            written[relative] = temporary
            with os.fdopen(handle, 'wb') as output:
                output.write(data)
            os.chmod(temporary, 0o644)
        for relative, temporary in written.items():
            os.replace(temporary, root / relative)
        written.clear()
    finally:
        for temporary in written.values():
            os.unlink(temporary)


def carried(previous, old_records, old_mapped, old_notices, old_mapping, name, package, contents):
    """The reviewed records of the archive an upgrade replaces, when its license evidence is unchanged."""
    if previous not in old_records:
        raise MetadataError('Carried review of an archive that was not vendored: ' + previous)
    manifest_record, mapped_record = old_records[previous], old_mapped[previous]
    if manifest_record['name'] != name:
        raise MetadataError(f'{previous} is not a previous version of {name}')
    if mapped_record['exceptions'] or render_stanza(mapped_record) is None:
        raise MetadataError(f'{previous} has file exceptions or an OR license; review the new version as new')
    if (package.get('license'), package.get('repository')) != (mapped_record['declared_license'],
                                                              manifest_record['repository']):
        raise MetadataError(f'{name}: the declared license or repository changed since {previous}')
    for path in mapped_record['evidence']:
        if path not in contents:
            raise MetadataError(f'{name}: evidence {path} of {previous} is missing')
    scans = [{key: value for key, value in scan.items() if key != 'archive'}
             for scan in old_mapping['scanner_review'] if scan['archive'] == previous]
    return manifest_record, mapped_record, old_notices['bundled'][previous], scans


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('operation', choices=['check', 'refresh'])
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parent.parent,
                        help='the ts/ directory (default: the one containing this script)')
    parser.add_argument('--cache', type=Path, help='refresh: the prefetched Yarn cache directory')
    parser.add_argument('--reviews', type=Path, help='refresh: the review records of new archives (JSON)')
    args = parser.parse_args()
    try:
        if args.operation == 'check':
            summary = check(args.root)
            print('vendored-dependency metadata matches yarn.lock: {archives} archives, {excluded} entries '
                  'excluded, {scanner_reviews} scanner reviews'.format(**summary))
        else:
            if args.cache is None:
                parser.error('refresh requires --cache')
            reviews = json.loads(args.reviews.read_text()) if args.reviews else None
            summary = refresh(args.root, args.cache, reviews)
            print(f'refreshed {summary["archives"]} archives: {len(summary["added"])} added, '
                  f'{len(summary["removed"])} removed; run check, then the offline verifiers with the cache')
            for relative in summary['dropped_notices']:
                print('removed the supplemental notice of a removed archive: ' + relative)
    except MetadataError as error:
        raise SystemExit('VENDOR-METADATA-ERROR: ' + str(error))


if __name__ == '__main__':
    main()
