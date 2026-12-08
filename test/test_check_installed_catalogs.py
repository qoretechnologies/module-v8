"""Unit tests of check_installed_catalogs.py (qore#8869)."""

import contextlib
import io
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))

import check_installed_catalogs  # noqa: E402


class CheckInstalledCatalogsTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix="check-installed-catalogs-")
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.source = self.root / "src"
        catalogs = self.source / "qlib/Mod/i18n"
        (catalogs / "dom").mkdir(parents=True)
        (catalogs / "dom/en-US.json").write_text('{"a": "A"}\n')
        (catalogs / "dom/de.json").write_text('{"a": "A de"}\n')
        (catalogs / "flat.en-US.json").write_text('{"f": "F"}\n')
        (catalogs / check_installed_catalogs.GENERATOR_RECORD).write_text("{}\n")
        (self.source / "qlib/Mod/Mod.qm").write_text("# Mod\n")
        # a module without catalogs is not checked
        (self.source / "qlib/Bare").mkdir()
        self.stage = self.root / "stage"
        self.prefix = "/opt/prefix"
        self.catalog_root = f"{self.prefix}/share/qore/i18n"
        self.module_dir = f"{self.prefix}/share/qore-modules/Mod"
        self.manifest = self.root / "install_manifest.txt"
        self.install()

    def install(self):
        """Installs the source tree as the Qore macros do, and writes the manifest."""
        entries = []
        for relative, source_file in check_installed_catalogs.source_catalogs(
                self.source / "qlib/Mod/i18n", "Mod").items():
            path = f"{self.catalog_root}/{relative}"
            self.staged(path).parent.mkdir(parents=True, exist_ok=True)
            self.staged(path).write_bytes(source_file.read_bytes())
            entries.append(path)
        path = f"{self.module_dir}/Mod.qm"
        self.staged(path).parent.mkdir(parents=True, exist_ok=True)
        self.staged(path).write_text("# Mod\n")
        entries.append(path)
        self.manifest.write_text("\n".join(entries) + "\n")

    def staged(self, path):
        return Path(str(self.stage) + path)

    def check(self):
        with contextlib.redirect_stdout(io.StringIO()):
            return check_installed_catalogs.check(self.source, self.manifest, str(self.stage))

    def test_matching_install(self):
        self.assertEqual([], self.check())
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(0, check_installed_catalogs.main(
                ["--destdir", str(self.stage), str(self.source), str(self.manifest)]))

    def test_stale_content(self):
        self.staged(f"{self.catalog_root}/dom/de/Mod.json").write_text('{"a": "old"}\n')
        problems = self.check()
        self.assertEqual(1, len(problems), problems)
        self.assertIn("dom/de/Mod.json differs from", problems[0])

    def test_missing_catalog(self):
        self.staged(f"{self.catalog_root}/flat/en-US/Mod.json").unlink()
        problems = self.check()
        self.assertEqual(1, len(problems), problems)
        self.assertIn("flat/en-US/Mod.json was not installed", problems[0])

    def test_stale_catalog_in_root(self):
        stale = self.staged(f"{self.catalog_root}/dropped/en-US/Mod.json")
        stale.parent.mkdir(parents=True)
        stale.write_text("{}\n")
        # another module's fragment is not this module's to check
        other = self.staged(f"{self.catalog_root}/dropped/en-US/Other.json")
        other.write_text("{}\n")
        problems = self.check()
        self.assertEqual(1, len(problems), problems)
        self.assertIn("dropped/en-US/Mod.json is stale", problems[0])

    def test_catalogs_beside_the_sources(self):
        for leftover in (f"{self.module_dir}/i18n/dom/en-US.json", f"{self.prefix}/share/qore-modules/Mod.i18n/x.json"):
            self.staged(leftover).parent.mkdir(parents=True)
            self.staged(leftover).write_text("{}\n")
        problems = self.check()
        self.assertEqual(2, len(problems), problems)
        self.assertTrue(all("beside the installed sources" in problem for problem in problems), problems)
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(1, check_installed_catalogs.main(
                ["--destdir", str(self.stage), str(self.source), str(self.manifest)]))

    def test_flat_module(self):
        flat = self.source / "qlib/Flat.i18n"
        (flat / "fdom").mkdir(parents=True)
        (flat / "fdom/en-US.json").write_text('{"x": "X"}\n')
        (self.source / "qlib/Flat.qm").write_text("# Flat\n")
        entries = self.manifest.read_text().splitlines()
        for relative, source_file in check_installed_catalogs.source_catalogs(flat, "Flat").items():
            path = f"{self.catalog_root}/{relative}"
            self.staged(path).parent.mkdir(parents=True, exist_ok=True)
            self.staged(path).write_bytes(source_file.read_bytes())
            entries.append(path)
        path = f"{self.prefix}/share/qore-modules/Flat.qm"
        self.staged(path).write_text("# Flat\n")
        entries.append(path)
        # a split-dir Flat/Flat.qm elsewhere does not make <dir>/Flat a modules directory of the flat module
        other = f"{self.prefix}/other/Flat/Flat.qm"
        self.staged(other).parent.mkdir(parents=True)
        self.staged(other).write_text("# Flat\n")
        self.staged(f"{self.prefix}/other/Flat/Flat/i18n").mkdir(parents=True)
        entries.append(other)
        self.manifest.write_text("\n".join(entries) + "\n")
        self.assertEqual([], self.check())
        # a flat module's leftovers, in both forms
        for leftover in (f"{self.prefix}/share/qore-modules/Flat.i18n/fdom/en-US.json",
                         f"{self.prefix}/share/qore-modules/Flat/i18n/fdom/en-US.json"):
            self.staged(leftover).parent.mkdir(parents=True)
            self.staged(leftover).write_text("{}\n")
        self.staged(f"{self.catalog_root}/fdom/en-US/Flat.json").write_text("{}\n")
        problems = self.check()
        self.assertEqual(3, len(problems), problems)
        self.assertEqual(2, sum("Flat: " in problem and "beside the installed sources" in problem
                                for problem in problems), problems)
        self.assertTrue(any("fdom/en-US/Flat.json differs from" in problem for problem in problems), problems)

    def test_catalogs_below_two_roots(self):
        other = "/opt/other/share/qore/i18n/dom/de/Mod.json"
        self.staged(other).parent.mkdir(parents=True)
        self.staged(other).write_text('{"a": "A de"}\n')
        self.manifest.write_text(self.manifest.read_text() + other + "\n")
        problems = self.check()
        self.assertEqual(1, len(problems), problems)
        self.assertIn("below more than one root", problems[0])

    def test_nothing_installed(self):
        self.manifest.write_text(f"{self.module_dir}/Mod.qm\n")
        problems = self.check()
        self.assertEqual(1, len(problems), problems)
        self.assertIn("lists none of its 3 catalogs", problems[0])


if __name__ == "__main__":
    unittest.main()
