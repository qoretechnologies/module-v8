#!/usr/bin/python3
# Copyright 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
"""Exercise the vendored-dependency metadata check and refresh with synthetic lockfiles and caches."""
import hashlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import vendor_metadata as vm

MIT = 'MIT License\n\nPermission is hereby granted.\n'
MIT0 = 'MIT No Attribution\n\nPermission is hereby granted.\n'
REVIEW = 'Package grant reviewed.'
CONFIG = ('nodeLinker: node-modules\nsupportedArchitectures:\n  os: [current, linux]\n'
          '  cpu: [current, x64, arm64]\n  libc: [current, glibc]\n')


def archive_bytes(name, version, extra=None, package=None):
    """A Yarn-style cache ZIP: node_modules/<name>/ with a package.json and a LICENSE."""
    buffer = io.BytesIO()
    root = 'node_modules/' + name + '/'
    files = {'package.json': json.dumps({'name': name, 'version': version, 'license': 'MIT',
                                         'repository': 'example/' + name, **(package or {})}),
             'LICENSE': 'Copyright (c) 2026 Example\n' + MIT, 'index.js': 'module.exports = 1;\n',
             **(extra or {})}
    with zipfile.ZipFile(buffer, 'w') as archive:
        for path, content in sorted(files.items()):
            archive.writestr(root + path, content)
    return buffer.getvalue()


class Package:
    def __init__(self, name, version, conditions=None, checksum=True, **kwargs):
        self.name, self.version, self.conditions = name, version, conditions
        self.data = archive_bytes(name, version, **kwargs)
        self.sha512 = hashlib.sha512(self.data).hexdigest()
        self.checksum = checksum
        slug = name.replace('/', '-') + '-npm-' + version + '-0123456789-'
        self.archive = slug + (self.sha512[:10] if checksum else '10c0') + '.zip'

    def lock(self):
        lines = [f'"{self.name}@npm:^{self.version}":', f'  version: {self.version}',
                 f'  resolution: "{self.name}@npm:{self.version}"', '  dependencies:', '    other: "npm:^1.0.0"']
        if self.checksum:
            lines.append(f'  checksum: 10c0/{self.sha512}')
        if self.conditions:
            lines.append(f'  conditions: {self.conditions}')
        return '\n'.join(lines + ['  languageName: node', '  linkType: hard', ''])

    def review(self):
        root = 'node_modules/' + self.name + '/'
        return {'manifest': {'license': 'MIT', 'repository': 'example/' + self.name,
                             'notice_files': [root + 'LICENSE']},
                'copyright': {'license': 'MIT', 'archive_licenses': ['MIT'], 'copyright': ['2026 Example'],
                              'author_metadata': None, 'evidence': [root + 'package.json', root + 'LICENSE'],
                              'exceptions': [], 'review': REVIEW}}


class VendorMetadataTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name) / 'ts'
        self.cache = Path(temporary.name) / 'cache'
        (self.root / 'debian').mkdir(parents=True)
        self.cache.mkdir()
        (self.root / 'package.json').write_text('{"name": "qore-typescript-api"}\n')
        (self.root / '.yarnrc.yml').write_text(CONFIG)
        (self.root / 'debian/license-texts.json').write_text(json.dumps({'schema': 1, 'licenses': {'MIT': MIT}}))
        (self.root / 'debian/third-party-provenance.json').write_text('{"documents": []}\n')
        empty = vm.dump_json({'schema': 1, 'archives': [], 'patches': {}})
        (self.root / vm.MANIFEST).write_bytes(empty)
        (self.root / vm.COPYRIGHT_MAP).write_bytes(vm.dump_json({'schema': 1, 'archives': [], 'scanner_review': []}))
        (self.root / vm.NOTICES).write_bytes(vm.dump_json({'schema': 1, 'bundled': {}, 'supplemental': [],
                                                           'additional': {}}))
        (self.root / vm.COPYRIGHT).write_text('Format: https://www.debian.org/doc/packaging-manuals/copyright-format'
                                              '/1.0/\n\nFiles: *\nCopyright: 2026 Example\nLicense: MIT\n')
        self.alpha = Package('alpha', '1.0.0')
        self.scoped = Package('@scope/beta', '2.0.0')
        self.binding = Package('@scope/binding-linux-x64-gnu', '3.0.0', conditions='os=linux & cpu=x64 & libc=glibc',
                               checksum=False)
        self.darwin = Package('darwin-only', '1.0.0', conditions='os=darwin', checksum=False)
        self.fetched = Package('fetched-darwin', '1.0.0', conditions='os=darwin')
        self.packages = [self.alpha, self.scoped, self.binding, self.darwin, self.fetched]
        self.write_lock(self.packages)
        for package in self.packages:
            if package is not self.darwin:
                self.cache_add(package)
        self.reviews = {'archives': {p.archive: p.review() for p in self.packages if p is not self.darwin},
                        'scanner_review': []}

    def write_lock(self, packages):
        workspace = ('"qore-typescript-api@workspace:.":\n  version: 0.0.0-use.local\n'
                     '  resolution: "qore-typescript-api@workspace:."\n  languageName: unknown\n  linkType: soft\n')
        text = '# yarn lockfile\n\n__metadata:\n  version: 10\n  cacheKey: 10c0\n\n' + '\n'.join(
            p.lock() for p in packages) + '\n' + workspace
        (self.root / 'yarn.lock').write_text(text)

    def cache_add(self, package):
        (self.cache / package.archive).write_bytes(package.data)

    def refresh(self, reviews=None):
        return vm.refresh(self.root, self.cache, reviews if reviews is not None else self.reviews)

    def snapshot(self):
        return {name: (self.root / name).read_bytes() for name in (vm.MANIFEST, vm.COPYRIGHT_MAP, vm.NOTICES,
                                                                    vm.COPYRIGHT)}

    def load(self, name):
        return json.loads((self.root / name).read_bytes())

    def save(self, name, data):
        (self.root / name).write_bytes(vm.dump_json(data))

    def test_refresh_selects_fetched_and_platform_archives_and_passes_check(self):
        summary = self.refresh()
        self.assertEqual(summary['archives'], 4)
        self.assertEqual(sorted(summary['added']), sorted(p.archive for p in self.packages if p is not self.darwin))
        # the workspace and the unfetched darwin binding are excluded; the fetched darwin archive is not
        self.assertEqual(vm.check(self.root), {'archives': 4, 'excluded': 2, 'scanner_reviews': 0})
        manifest = self.load(vm.MANIFEST)
        self.assertEqual([r['archive'] for r in manifest['archives']], sorted(r['archive'] for r in manifest['archives']))
        record = next(r for r in manifest['archives'] if r['name'] == '@scope/beta')
        self.assertEqual(record['sha256'], hashlib.sha256(self.scoped.data).hexdigest())
        self.assertEqual((record['native_files'], record['has_install_script']), ([], False))
        self.assertEqual(manifest['lock_sha256'], hashlib.sha256((self.root / 'yarn.lock').read_bytes()).hexdigest())
        mapped = next(r for r in self.load(vm.COPYRIGHT_MAP)['archives'] if r['name'] == '@scope/beta')
        self.assertEqual((mapped['declared_license'], mapped['file_count']), ('MIT', 3))
        notices = self.load(vm.NOTICES)['bundled'][self.scoped.archive]
        self.assertEqual(list(notices), ['node_modules/@scope/beta/LICENSE'])
        copyright_text = (self.root / vm.COPYRIGHT).read_text()
        self.assertIn(vm.STANZA + self.scoped.archive + '\nCopyright: 2026 Example\nLicense: MIT\n'
                      'Comment: @scope/beta 2.0.0.\n', copyright_text)
        self.assertTrue(copyright_text.endswith('License: MIT\n MIT License\n .\n Permission is hereby granted.\n'))
        self.assertTrue(copyright_text.startswith('Format: '))

    def test_refresh_is_idempotent(self):
        self.refresh()
        first = self.snapshot()
        self.assertEqual(self.refresh({'archives': {}})['added'], [])
        self.assertEqual(self.snapshot(), first)

    def test_upgrade_carries_the_unchanged_review_forward(self):
        self.refresh()
        mapping = self.load(vm.COPYRIGHT_MAP)
        mapping['scanner_review'] = [{'archive': self.alpha.archive, 'name': 'alpha', 'decision': 'kept'}]
        self.save(vm.COPYRIGHT_MAP, mapping)
        self.refresh({'archives': {}})
        upgraded = Package('alpha', '1.1.0', extra={'lib.js': '// new\n'})
        self.write_lock([upgraded if p is self.alpha else p for p in self.packages])
        (self.cache / self.alpha.archive).unlink()
        self.cache_add(upgraded)
        summary = self.refresh({'archives': {upgraded.archive: {'from': self.alpha.archive}}})
        self.assertEqual((summary['added'], summary['removed']), ([upgraded.archive], [self.alpha.archive]))
        vm.check(self.root)
        mapped = next(r for r in self.load(vm.COPYRIGHT_MAP)['archives'] if r['name'] == 'alpha')
        self.assertEqual((mapped['version'], mapped['file_count'], mapped['copyright']), ('1.1.0', 4, ['2026 Example']))
        self.assertEqual(self.load(vm.COPYRIGHT_MAP)['scanner_review'],
                         [{'archive': upgraded.archive, 'name': 'alpha', 'decision': 'kept'}])
        self.assertNotIn(self.alpha.archive, (self.root / vm.COPYRIGHT).read_text())

    def test_carried_review_is_refused_when_license_evidence_changed(self):
        self.refresh()
        cases = [({'LICENSE': 'Copyright (c) 2027 Someone else\n' + MIT}, None, 'notice bytes differ'),
                 (None, {'license': 'ISC'}, 'declared license or repository changed'),
                 (None, {'repository': 'elsewhere/alpha'}, 'declared license or repository changed')]
        for extra, package, message in cases:
            upgraded = Package('alpha', '1.1.0', extra=extra, package=package)
            self.write_lock([upgraded if p is self.alpha else p for p in self.packages])
            for path in self.cache.iterdir():
                if path.name.startswith('alpha-'):
                    path.unlink()
            self.cache_add(upgraded)
            with self.assertRaisesRegex(vm.MetadataError, message):
                self.refresh({'archives': {upgraded.archive: {'from': self.alpha.archive}}})
        with self.assertRaisesRegex(vm.MetadataError, 'was not vendored'):
            self.refresh({'archives': {upgraded.archive: {'from': 'missing.zip'}}})
        with self.assertRaisesRegex(vm.MetadataError, 'is not a previous version'):
            self.refresh({'archives': {upgraded.archive: {'from': self.scoped.archive}}})

    def test_carried_review_is_refused_for_exceptions_and_or_licenses(self):
        self.refresh()
        mapping = self.load(vm.COPYRIGHT_MAP)
        mapping['archives'][[r['name'] for r in mapping['archives']].index('alpha')]['license'] = 'MIT OR ISC'
        self.save(vm.COPYRIGHT_MAP, mapping)
        upgraded = Package('alpha', '1.1.0')
        self.write_lock([upgraded if p is self.alpha else p for p in self.packages])
        (self.cache / self.alpha.archive).unlink()
        self.cache_add(upgraded)
        with self.assertRaisesRegex(vm.MetadataError, 'exceptions or an OR license'):
            self.refresh({'archives': {upgraded.archive: {'from': self.alpha.archive}}})

    def test_removed_packages_lose_their_records(self):
        self.refresh()
        mapping = self.load(vm.COPYRIGHT_MAP)
        mapping['scanner_review'] = [{'archive': self.scoped.archive, 'name': '@scope/beta'}]
        self.save(vm.COPYRIGHT_MAP, mapping)
        self.refresh({'archives': {}})
        self.write_lock([p for p in self.packages if p is not self.scoped])
        (self.cache / self.scoped.archive).unlink()
        self.assertEqual(self.refresh({'archives': {}})['removed'], [self.scoped.archive])
        self.assertEqual(vm.check(self.root)['archives'], 3)
        self.assertEqual(self.load(vm.COPYRIGHT_MAP)['scanner_review'], [])
        self.assertNotIn(self.scoped.archive, self.load(vm.NOTICES)['bundled'])
        self.assertNotIn('@scope/beta', (self.root / vm.COPYRIGHT).read_text())

    def supplement(self, package, file):
        return {'archive': package.archive, 'name': package.name, 'version': package.version, 'file': file,
                'sha256': '0' * 64, 'url': 'https://raw.githubusercontent.com/example/x/' + 'a' * 40 + '/LICENSE',
                'git_head': 'a' * 40}

    def test_removed_packages_lose_their_supplemental_notices(self):
        self.refresh()
        notices = self.load(vm.NOTICES)
        (self.root / 'debian/upstream-notices').mkdir()
        kept, gone = 'debian/upstream-notices/alpha-LICENSE', 'debian/upstream-notices/beta-LICENSE'
        for relative in (kept, gone):
            (self.root / relative).write_text('license\n')
        notices['supplemental'] = [self.supplement(self.alpha, kept), self.supplement(self.scoped, gone)]
        self.save(vm.NOTICES, notices)
        self.write_lock([p for p in self.packages if p is not self.scoped])
        (self.cache / self.scoped.archive).unlink()
        summary = self.refresh({'archives': {}})
        self.assertEqual(summary['dropped_notices'], [gone])
        self.assertEqual([s['file'] for s in self.load(vm.NOTICES)['supplemental']], [kept])
        self.assertFalse((self.root / gone).exists())
        self.assertTrue((self.root / kept).exists())
        vm.check(self.root)
        # nothing more to drop
        self.assertEqual(self.refresh({'archives': {}})['dropped_notices'], [])

    def test_a_supplemental_notice_outside_its_directory_is_never_removed(self):
        self.refresh()
        outside = self.root / 'package.json'
        for file in ['package.json', 'debian/upstream-notices/../../package.json', 'debian/upstream-notices/x/y']:
            notices = self.load(vm.NOTICES)
            notices['supplemental'] = [self.supplement(self.scoped, file)]
            self.save(vm.NOTICES, notices)
            before = self.snapshot()
            self.write_lock([p for p in self.packages if p is not self.scoped])
            (self.cache / self.scoped.archive).unlink()
            with self.assertRaisesRegex(vm.MetadataError, 'Invalid supplemental notice path'):
                self.refresh({'archives': {}})
            self.assertEqual(self.snapshot(), before)
            self.assertTrue(outside.exists())
            self.write_lock(self.packages)
            self.cache_add(self.scoped)

    def test_refresh_refuses_unreviewed_changed_or_unselected_archives(self):
        with self.assertRaisesRegex(vm.MetadataError, 'needs a review record: ' + self.alpha.archive):
            self.refresh({'archives': {k: v for k, v in self.reviews['archives'].items() if k != self.alpha.archive}})
        self.refresh()
        with self.assertRaisesRegex(vm.MetadataError, 'Reviews of archives that are not new'):
            self.refresh({'archives': {self.alpha.archive: self.alpha.review()}})
        (self.cache / 'stray-npm-1.0.0-0123456789-0123456789.zip').write_bytes(b'stray')
        with self.assertRaisesRegex(vm.MetadataError, 'does not select: stray'):
            self.refresh({'archives': {}})
        (self.cache / 'stray-npm-1.0.0-0123456789-0123456789.zip').unlink()
        (self.cache / self.alpha.archive).write_bytes(self.alpha.data + b'tampered')
        with self.assertRaisesRegex(vm.MetadataError, 'differs from its yarn.lock checksum'):
            self.refresh({'archives': {}})
        (self.cache / self.alpha.archive).write_bytes(self.alpha.data)
        # a platform binding has no checksum: changed bytes are caught against the reviewed digest
        (self.cache / self.binding.archive).write_bytes(archive_bytes(self.binding.name, '3.0.0', {'x.js': ''}))
        with self.assertRaisesRegex(vm.MetadataError, 'retained archive changed its bytes'):
            self.refresh({'archives': {}})
        (self.cache / self.binding.archive).unlink()
        with self.assertRaisesRegex(vm.MetadataError, 'found 0'):
            self.refresh({'archives': {}})

    def test_refresh_leaves_the_metadata_unchanged_when_it_fails(self):
        self.refresh()
        before = self.snapshot()
        self.write_lock(self.packages + [Package('gamma', '1.0.0')])
        with self.assertRaisesRegex(vm.MetadataError, 'found 0'):
            self.refresh({'archives': {}})
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(sorted(p.name for p in (self.root / 'debian').iterdir() if p.name.startswith('.')), [])

    def test_new_archives_need_complete_reviews(self):
        root = 'node_modules/alpha/'
        cases = [
            (lambda r: r.pop('manifest'), 'needs "manifest" and "copyright"'),
            (lambda r: r['copyright'].pop('evidence'), 'lacks evidence'),
            (lambda r: r['copyright'].update(copyright=[]), 'copyright holders'),
            (lambda r: r['copyright'].update(license='MIT-0'), 'add the license text first: MIT-0'),
            (lambda r: r['manifest'].update(notice_files=[root + 'NOTICE']), 'notice file .*NOTICE is not in'),
            (lambda r: r['manifest'].update(notice_files=root + 'LICENSE'), 'notice_files must be a list'),
            (lambda r: r['copyright'].update(review=''), 'evidence and the review are required'),
            (lambda r: r['copyright'].update(evidence=[root + 'missing.txt']), 'evidence .*missing.txt is not in'),
            (lambda r: r['copyright'].update(exceptions=[{'files': [root + 'missing.js'], 'license': 'MIT',
                                                          'basis': 'x'}]), 'Invalid copyright exception'),
            (lambda r: r['copyright'].update(exceptions=[{'files': [root + 'index.js'], 'license': 'MIT',
                                                          'basis': ''}]), 'Invalid copyright exception'),
            (lambda r: r.update({'from': self.alpha.archive}), 'takes only "from"'),
        ]
        for change, message in cases:
            review = self.alpha.review()
            change(review)
            with self.assertRaisesRegex(vm.MetadataError, message):
                self.refresh({'archives': {**self.reviews['archives'], self.alpha.archive: review}})
        self.assertEqual(self.load(vm.MANIFEST)['archives'], [])

    def test_an_archive_without_notice_files_can_be_reviewed(self):
        # a prebuilt binding ships no license file: its review has no notice files, and nothing is bundled for it
        review = self.alpha.review()
        review['manifest']['notice_files'] = []
        self.refresh({'archives': {**self.reviews['archives'], self.alpha.archive: review}})
        record = {r['archive']: r for r in self.load(vm.MANIFEST)['archives']}[self.alpha.archive]
        self.assertEqual(record['notice_files'], [])
        self.assertEqual(self.load(vm.NOTICES)['bundled'][self.alpha.archive], {})
        vm.check(self.root)

    def test_or_licenses_need_a_reviewed_license_line(self):
        review = self.alpha.review()
        review['copyright']['license'] = 'ISC OR MIT'
        texts = self.load('debian/license-texts.json')
        texts['licenses']['ISC'] = 'ISC\n'
        self.save('debian/license-texts.json', texts)
        reviews = {'archives': {**self.reviews['archives'], self.alpha.archive: review}}
        with self.assertRaisesRegex(vm.MetadataError, 'OR license needs a reviewed debian_license'):
            self.refresh(reviews)
        review['debian_license'] = 'ISC or MIT'
        self.refresh(reviews)
        self.assertIn(vm.STANZA + self.alpha.archive + '\nCopyright: 2026 Example\nLicense: ISC or MIT\n',
                      (self.root / vm.COPYRIGHT).read_text())
        # a hand-written OR line is kept by later refreshes and accepted by the check
        self.refresh({'archives': {}})
        vm.check(self.root)

    def test_new_license_texts_get_a_license_paragraph(self):
        texts = self.load('debian/license-texts.json')
        texts['licenses']['MIT-0'] = MIT0
        self.save('debian/license-texts.json', texts)
        review = self.alpha.review()
        review['copyright'].update(license='MIT-0', archive_licenses=['(MIT-0) AND (MIT)', 'MIT-0'],
                                   exceptions=[{'files': ['node_modules/alpha/index.js'], 'license': '(MIT-0) AND (MIT)',
                                                'basis': 'Embedded grant verified.'}])
        self.refresh({'archives': {**self.reviews['archives'], self.alpha.archive: review}})
        text = (self.root / vm.COPYRIGHT).read_text()
        self.assertIn('\nLicense: MIT and MIT-0\nComment: alpha 1.0.0.\n', text)
        self.assertTrue(text.endswith('License: MIT\n MIT License\n .\n Permission is hereby granted.\n\n'
                                      'License: MIT-0\n MIT No Attribution\n .\n Permission is hereby granted.\n'))
        vm.check(self.root)

    def test_install_time_code_needs_a_lifecycle_review(self):
        cases = [({'package': {'scripts': {'postinstall': 'node setup.js'}}}, True),
                 ({'extra': {'binding.gyp': '{}'}}, True),
                 ({'extra': {'deps/inner/package.json': json.dumps({'scripts': {'install': 'make'}})}}, False),
                 ({'extra': {'src/binding.gyp': '{}'}}, False)]
        for kwargs, root_hook in cases:
            package = Package('alpha', '1.0.0', **kwargs)
            self.write_lock([package if p is self.alpha else p for p in self.packages])
            for path in self.cache.iterdir():
                if path.name.startswith('alpha-'):
                    path.unlink()
            self.cache_add(package)
            reviews = {'archives': {**{k: v for k, v in self.reviews['archives'].items() if k != self.alpha.archive},
                                    package.archive: package.review()}}
            with self.assertRaisesRegex(vm.MetadataError, 'needs a lifecycle review'):
                self.refresh(reviews)
            reviews['archives'][package.archive]['lifecycle'] = 'Reviewed: the hook only prints a message.'
            self.refresh(reviews)
            record = next(r for r in self.load(vm.MANIFEST)['archives'] if r['name'] == 'alpha')
            self.assertEqual(record['has_install_script'], root_hook)
            self.save(vm.MANIFEST, {'schema': 1, 'archives': [], 'patches': {}})
            self.save(vm.COPYRIGHT_MAP, {'schema': 1, 'archives': [], 'scanner_review': []})
            self.save(vm.NOTICES, {'schema': 1, 'bundled': {}, 'supplemental': [], 'additional': {}})
            (self.root / vm.COPYRIGHT).write_text('Files: *\nCopyright: 2026 Example\nLicense: MIT\n')

    def test_native_files_are_recorded(self):
        package = Package('alpha', '1.0.0', extra={'binding.linux-x64.node': 'ELF'})
        self.write_lock([package if p is self.alpha else p for p in self.packages])
        (self.cache / self.alpha.archive).unlink()
        self.cache_add(package)
        self.refresh({'archives': {**{k: v for k, v in self.reviews['archives'].items() if k != self.alpha.archive},
                                   package.archive: package.review()}})
        record = next(r for r in self.load(vm.MANIFEST)['archives'] if r['name'] == 'alpha')
        self.assertEqual(record['native_files'], ['node_modules/alpha/binding.linux-x64.node'])

    def test_check_detects_every_kind_of_drift(self):
        self.refresh()
        vm.check(self.root)
        original = self.snapshot()
        inputs = {name: (self.root / name).read_bytes() for name in ('yarn.lock', 'package.json', '.yarnrc.yml')}

        def restore():
            for name, data in {**original, **inputs}.items():
                (self.root / name).write_bytes(data)

        def edit_json(name, change):
            data = self.load(name)
            change(data)
            self.save(name, data)

        cases = [
            (lambda: (self.root / 'yarn.lock').write_bytes(inputs['yarn.lock'] + b'\n'), 'yarn.lock changed'),
            (lambda: (self.root / 'package.json').write_text('{}'), 'package.json changed'),
            (lambda: (self.root / '.yarnrc.yml').write_bytes(inputs['.yarnrc.yml'] + b'#\n'), '.yarnrc.yml changed'),
            (lambda: edit_json(vm.MANIFEST, lambda m: m['archives'].pop(0)), 'expected exactly one cache archive'),
            (lambda: edit_json(vm.MANIFEST, lambda m: m['archives'].append(dict(m['archives'][-1], archive='zz.zip'))),
             'yarn.lock does not select: zz.zip'),
            (lambda: edit_json(vm.MANIFEST, lambda m: m['archives'][0].update(version='9.9.9')),
             'manifest says @scope/beta@9.9.9, yarn.lock @scope/beta@2.0.0'),
            (lambda: edit_json(vm.MANIFEST, lambda m: m.pop('lock_sha256')), 'Malformed metadata .*lock_sha256'),
            (lambda: (self.root / vm.COPYRIGHT_MAP).write_text('{'), 'Malformed metadata .*JSONDecodeError'),
            (lambda: edit_json(vm.MANIFEST, lambda m: m['archives'].reverse()), 'unique and sorted'),
            (lambda: edit_json(vm.MANIFEST, lambda m: m['patches'].update({'dependency-patches/x.patch': '0' * 64})),
             'patches differ'),
            (lambda: edit_json(vm.COPYRIGHT_MAP, lambda m: m['archives'][0].update(license='ISC')),
             "copyright map's vendor manifest|license text"),
        ]
        for change, message in cases:
            restore()
            change()
            with self.assertRaisesRegex(vm.MetadataError, message):
                vm.check(self.root)

        # consistent but wrong derived records: rebind the hashes so only the content check can fail
        def rebound(change):
            restore()
            change()
            manifest = (self.root / vm.MANIFEST).read_bytes()
            copyright_bytes = (self.root / vm.COPYRIGHT).read_bytes()
            for name in (vm.COPYRIGHT_MAP, vm.NOTICES):
                data = self.load(name)
                data['vendor_manifest_sha256'] = vm.sha256(manifest)
                if name == vm.COPYRIGHT_MAP:
                    data['copyright_sha256'] = vm.sha256(copyright_bytes)
                self.save(name, data)

        texts = self.load('debian/license-texts.json')
        cases = [
            (lambda: edit_json(vm.COPYRIGHT_MAP, lambda m: m['archives'][0].update(copyright=['Someone else'])),
             'paragraph differs from the copyright map'),
            (lambda: edit_json(vm.COPYRIGHT_MAP, lambda m: m['archives'][0].update(review='')), 'Unreviewed'),
            (lambda: edit_json(vm.COPYRIGHT_MAP, lambda m: m['archives'][0].update(license='ISC')),
             'no license text for ISC'),
            (lambda: edit_json(vm.COPYRIGHT_MAP, lambda m: m['archives'][0].update(sha256='0' * 64)),
             'copyright map differs from the manifest'),
            (lambda: edit_json(vm.COPYRIGHT_MAP, lambda m: m['archives'].pop()), 'cover the manifest archives'),
            (lambda: edit_json(vm.COPYRIGHT_MAP, lambda m: m['scanner_review'].append({'archive': 'gone.zip'})),
             'Scanner review of an archive'),
            (lambda: edit_json(vm.NOTICES, lambda m: m['bundled'].popitem()), 'notice manifest must cover'),
            (lambda: edit_json(vm.NOTICES, lambda m: next(iter(m['bundled'].values())).update({'x': '0' * 64})),
             'Bundled notices differ'),
            (lambda: edit_json(vm.NOTICES, lambda m: m['supplemental'].append({'archive': 'gone.zip'})),
             'Supplemental notice of an archive'),
            (lambda: (self.root / vm.COPYRIGHT).write_text(original[vm.COPYRIGHT].decode().replace(
                vm.STANZA + self.alpha.archive, vm.STANZA + 'other.zip')), 'archive paragraphs differ'),
            (lambda: (self.root / vm.COPYRIGHT).write_text(original[vm.COPYRIGHT].decode() + '\nLicense: ISC\n x\n'),
             'license paragraphs differ'),
        ]
        for change, message in cases:
            rebound(change)
            with self.assertRaisesRegex(vm.MetadataError, message):
                vm.check(self.root)
        self.assertEqual(self.load('debian/license-texts.json'), texts)
        restore()
        vm.check(self.root)

    def test_patches_the_lock_applies_are_bound(self):
        patch = self.root / 'dependency-patches/alpha-security.patch'
        patch.parent.mkdir()
        patch.write_text('--- a/index.js\n+++ b/index.js\n')
        patched = Package('alpha', '1.0.0', extra={'index.js': 'module.exports = 2;\n'})
        patched.archive = 'alpha-patch-0123456789-' + patched.sha512[:10] + '.zip'
        lock = (self.root / 'yarn.lock').read_text()
        lock += ('\n"alpha@patch:alpha@npm%3A^1.0.0#./dependency-patches/alpha-security.patch::locator=x":\n'
                 '  version: 1.0.0\n  resolution: "alpha@patch:alpha@npm%3A1.0.0#./dependency-patches/'
                 'alpha-security.patch::version=1.0.0&hash=1&locator=x"\n  checksum: 10c0/' + patched.sha512 + '\n'
                 '  languageName: node\n  linkType: hard\n')
        (self.root / 'yarn.lock').write_text(lock)
        self.cache_add(patched)
        self.refresh({'archives': {**self.reviews['archives'], patched.archive: patched.review()}})
        manifest = self.load(vm.MANIFEST)
        self.assertEqual(manifest['patches'], {'dependency-patches/alpha-security.patch': vm.sha256(patch.read_bytes())})
        self.assertEqual(vm.check(self.root)['archives'], 5)
        patch.write_text('--- a/index.js\n+++ b/index.js\n@@ changed\n')
        with self.assertRaisesRegex(vm.MetadataError, 'alpha-security.patch changed'):
            vm.check(self.root)
        manifest['patches'] = {}
        self.save(vm.MANIFEST, manifest)
        with self.assertRaisesRegex(vm.MetadataError, 'patches differ from the patches yarn.lock applies'):
            vm.check(self.root)

    def test_lock_parsing_and_conditions(self):
        entries = vm.parse_lock((self.root / 'yarn.lock').read_text())
        self.assertEqual(entries['__metadata']['cacheKey'], '10c0')
        self.assertEqual(entries['"alpha@npm:^1.0.0"'.strip('"')]['version'], '1.0.0')
        self.assertNotIn('dependencies', entries['alpha@npm:^1.0.0'])
        self.assertEqual(vm.package_name('@scope/beta@npm:2.0.0'), '@scope/beta')
        self.assertEqual(vm.package_name('braces@patch:braces@npm%3A3.0.3#./x.patch::version=3.0.3'), 'braces')
        supported = vm.supported_architectures(CONFIG)
        self.assertEqual(supported, {'os': {'linux'}, 'cpu': {'x64', 'arm64'}, 'libc': {'glibc'}})
        self.assertTrue(vm.condition_supported('os=linux & cpu=arm64 & libc=glibc', supported))
        self.assertFalse(vm.condition_supported('os=linux & cpu=x64 & libc=musl', supported))
        for bad in ('os=linux & arch=x64', 'os'):
            with self.assertRaisesRegex(vm.MetadataError, 'Unsupported yarn.lock condition'):
                vm.condition_supported(bad, supported)
        with self.assertRaisesRegex(vm.MetadataError, 'supportedArchitectures'):
            vm.supported_architectures('nodeLinker: node-modules\n')
        for text, message in [('__metadata:\n  cacheKey: 10c0\nalpha:\n  version: 1\n', 'without resolution'),
                              ('alpha:\n  version: 1\n  resolution: "alpha@npm:1"\n', 'no __metadata cacheKey'),
                              ('__metadata:\n  cacheKey: 10c0\nx@npm:1:\n  version: 1\n  resolution: "x@npm:1"\n',
                               'without checksum or conditions'),
                              ('__metadata:\n  cacheKey: 10c0\nx@npm:1:\n  version: 1\n  resolution: "x@npm:1"\n'
                               '  checksum: 9c0/abc\n', 'Invalid yarn.lock checksum'),
                              ('a:\n  version: 1\na:\n  version: 1\n', 'duplicate entry'),
                              ('  version: 1\n', 'field outside an entry'),
                              ('not a key\n', 'unexpected line')]:
            with self.assertRaisesRegex(vm.MetadataError, message):
                vm.expected_archives(text, CONFIG)


if __name__ == '__main__':
    unittest.main()
