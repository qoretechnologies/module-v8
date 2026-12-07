#!/usr/bin/env python3
"""Check the i18n catalogs that an install of this module left (qore#8869).

A user module's catalogs are installed only into the catalog root, as <root>/<domain>/<locale>/<Module>.json (Qore's
QORE_INSTALL_USER_MODULE_CATALOGS()), and the runtime reads them only there.  After an install, for every module of
this repository that ships catalogs (qlib/<Module>/i18n):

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
    modules = sorted(path.parent.name for path in (source / "qlib").glob("*/i18n") if path.is_dir())
    if not modules:
        return [f"no module with catalogs below {source / 'qlib'}"]
    for module in modules:
        expected = source_catalogs(source / "qlib" / module / "i18n", module)
        if not expected:
            problems.append(f"{module}: the source tree has no catalogs")
            continue
        # the catalog root: the prefix of a manifest entry that is an expected fragment
        root = None
        for path in installed:
            for relative in expected:
                if path.endswith("/" + relative):
                    root = path[:-len(relative) - 1]
                    break
            if root is not None:
                break
        if root is None:
            problems.append(f"{module}: the install manifest lists none of its {len(expected)} catalogs")
            continue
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
        # the installed module directory: the directory of the installed <Module>.qm
        module_dirs = sorted({path[:-len(module) - 4] for path in installed if path.endswith(f"/{module}/{module}.qm")})
        if not module_dirs:
            problems.append(f"{module}: the install manifest does not list {module}/{module}.qm")
        for module_dir in module_dirs:
            staged = Path(destdir + module_dir)
            for leftover in (staged / "i18n", staged.parent / f"{module}.i18n"):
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
