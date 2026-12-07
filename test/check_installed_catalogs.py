#!/usr/bin/env python3
"""Check the i18n catalogs that an install of this module left (qore#8869).

A user module's catalogs are installed only into the catalog root, as <root>/<domain>/<locale>/<Module>.json (Qore's
QORE_INSTALL_USER_MODULE_CATALOGS()), and the runtime reads them only there.  After an install, for every module of
this repository that ships catalogs (qlib/<Module>/i18n for a split-dir module, qlib/<Module>.i18n for a flat one):

- every catalog of the source tree is installed, with the content of the source;
- the catalog root holds no other catalog of the module (one that the source no longer ships is stale: the install
  reconciles the root with qore_finalize_catalog_install());
- no catalog directory is left beside the installed module sources (<Module>/i18n or <Module>.i18n), which nothing
  reads and no install updates.

The installed paths are taken from the install manifest (install_manifest.txt in the build directory), so the check
follows the catalog root and module directory that the installed Qore's CMake configuration chose.

Usage: check_installed_catalogs.py [--destdir DIR] <source dir> <install_manifest.txt>
"""

import argparse
import os
from pathlib import Path
import sys

GENERATOR_RECORD = ".qore-generator.json"


def source_catalogs(catalog_dir, module):
    """Returns {relative installed path below the catalog root: source file} for a module's catalog directory."""
    result = {}
    for entry in sorted(catalog_dir.iterdir()):
        if entry.name.startswith("."):
            continue
        if entry.is_dir():
            for locale_file in sorted(entry.glob("*.json")):
                result[f"{entry.name}/{locale_file.stem}/{module}.json"] = locale_file
        elif entry.suffix == ".json":
            # the flat <domain>.<locale>.json layout
            domain, _, locale = entry.stem.rpartition(".")
            if not domain:
                raise ValueError(f"invalid flat catalog file name: {entry}")
            result[f"{domain}/{locale}/{module}.json"] = entry
    return result


def check(source, manifest, destdir=""):
    """Returns the list of problems found; an empty list means the installed catalogs match the source tree."""
    installed = [line.strip() for line in manifest.read_text().splitlines() if line.strip()]
    problems = []
    qlib = source / "qlib"
    # {module: (catalog directory, installed module file below the module directory)}
    modules = {}
    for path in qlib.glob("*/i18n"):
        if path.is_dir():
            modules[path.parent.name] = (path, f"/{path.parent.name}/{path.parent.name}.qm")
    for path in qlib.glob("*.i18n"):
        if path.is_dir():
            module = path.name[:-len(".i18n")]
            if module in modules:
                problems.append(f"{module}: the source tree has both {module}/i18n and {module}.i18n")
                continue
            modules[module] = (path, f"/{module}.qm")
    if not modules and not problems:
        return [f"no module with catalogs below {qlib}"]
    for module, (catalog_dir, module_file) in sorted(modules.items()):
        expected = source_catalogs(catalog_dir, module)
        if not expected:
            problems.append(f"{module}: the source tree has no catalogs")
            continue
        # the catalog root: the prefix of the manifest entries that are expected fragments, which must be one
        roots = set()
        for path in installed:
            for relative in expected:
                if path.endswith("/" + relative):
                    roots.add(path[:-len(relative) - 1])
        if not roots:
            problems.append(f"{module}: the install manifest lists none of its {len(expected)} catalogs")
            continue
        if len(roots) > 1:
            problems.append(f"{module}: the install manifest lists its catalogs below more than one root: "
                            + ", ".join(sorted(roots)))
            continue
        root = roots.pop()
        listed = set(installed)
        staged_root = Path(destdir + root)
        for relative, source_file in expected.items():
            target = staged_root / relative
            if root + "/" + relative not in listed:
                problems.append(f"{module}: {root}/{relative} is not in the install manifest")
            if not target.is_file():
                problems.append(f"{module}: {target} was not installed")
            elif target.read_bytes() != source_file.read_bytes():
                problems.append(f"{module}: {target} differs from {source_file}")
        for target in sorted(staged_root.glob(f"*/*/{module}.json")):
            relative = target.relative_to(staged_root).as_posix()
            if relative not in expected:
                problems.append(f"{module}: {target} is stale: the source tree has no catalog for it")
        # the installed modules directory: the directory that holds the installed <Module>/<Module>.qm or <Module>.qm
        # (a flat module's /<Module>.qm must not match a split-dir module's /<Module>/<Module>.qm)
        modules_dirs = sorted({path[:-len(module_file)] for path in installed if path.endswith(module_file)
                               and (module_file != f"/{module}.qm" or not path.endswith(f"/{module}/{module}.qm"))})
        if not modules_dirs:
            problems.append(f"{module}: the install manifest does not list {module_file[1:]}")
        for modules_dir in modules_dirs:
            staged = Path(destdir + modules_dir)
            # the module may have changed its form: both forms of a leftover are checked
            for leftover in (staged / module / "i18n", staged / f"{module}.i18n"):
                if leftover.exists() or leftover.is_symlink():
                    problems.append(f"{module}: {leftover} is a catalog directory beside the installed sources")
        print(f"{module}: {len(expected)} catalogs checked below {staged_root}")
    return problems


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--destdir", default=os.environ.get("DESTDIR", ""),
                        help="the DESTDIR the install was staged in (default: $DESTDIR)")
    parser.add_argument("source", type=Path, help="the module's source directory")
    parser.add_argument("manifest", type=Path, help="install_manifest.txt of the build that was installed")
    args = parser.parse_args(argv)
    problems = check(args.source, args.manifest, args.destdir)
    for problem in problems:
        print(f"ERROR: {problem}", file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
