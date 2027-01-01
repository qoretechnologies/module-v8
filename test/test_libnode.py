#!/usr/bin/env python3
# Copyright (C) 2026 Qore Technologies, s.r.o.
"""Exercise libnode discovery without compiling or requiring a Node installation."""

import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class LibnodeTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.lib = self.root / "lib"
        self.lib.mkdir()
        inc = self.root / "include" / "node"
        inc.mkdir(parents=True)
        self.inc = inc
        self.write_version(24, 12, 0)
        self.env = dict(os.environ, NODE_INCLUDE_DIR=str(inc), NODE_LIB_DIR=str(self.lib))
        module = Path(__file__).parents[1] / "cmake" / "FindQoreLibnode.cmake"
        (self.root / "CMakeLists.txt").write_text(
            'cmake_minimum_required(VERSION 3.21)\nproject(probe NONE)\n'
            f'include("{module}")\n'
            'file(WRITE "${CMAKE_BINARY_DIR}/selected" "${LIBNODE}")\n'
        )
        self.build = self.root / "build"
        self.old = self.lib / "libnode.so.127"
        self.old.touch()
        (self.lib / "libnode.so").symlink_to(self.old)
        self.match = self.lib / "libnode.so.137"

    def write_version(self, major, minor, patch, abi=137):
        (self.inc / "node_version.h").write_text(
            f"#define NODE_MAJOR_VERSION {major}\n#define NODE_MINOR_VERSION {minor}\n"
            f"#define NODE_PATCH_VERSION {patch}\n"
            f"#define NODE_MODULE_VERSION NODE_EMBEDDER_MODULE_VERSION\n#define NODE_MODULE_VERSION {abi}\n"
        )

    def configure(self, *args):
        return subprocess.run(
            ["cmake", "-S", self.root, "-B", self.build, *args], env=self.env,
            capture_output=True, text=True,
        )

    def test_retry_after_mismatch(self):
        result = self.configure()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("NODE_MODULE_VERSION=137", result.stderr)
        self.assertNotIn("LIBNODE:", (self.build / "CMakeCache.txt").read_text())
        self.match.touch()
        result = self.configure()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.build / "selected").read_text(), str(self.match))

    def test_supported_versions(self):
        self.match.touch()
        (self.lib / "libnode.so.127").touch()
        for major, minor, patch, abi in ((22, 20, 0, 127), (22, 22, 1, 127), (24, 3, 0, 137), (24, 12, 0, 137),
                                         (25, 0, 0, 141)):
            with self.subTest(version=f"{major}.{minor}.{patch}"):
                (self.lib / f"libnode.so.{abi}").touch()
                self.write_version(major, minor, patch, abi)
                result = self.configure()
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(f"Node {major}.{minor}.{patch}, module ABI version: {abi}", result.stdout)

    def test_unsupported_versions(self):
        self.match.touch()
        for major, minor, patch, abi in ((20, 19, 0, 115), (22, 13, 0, 127), (22, 19, 0, 127), (23, 11, 0, 131),
                                         (24, 2, 0, 137), (24, 0, 0, 137)):
            with self.subTest(version=f"{major}.{minor}.{patch}"):
                (self.lib / f"libnode.so.{abi}").touch()
                self.write_version(major, minor, patch, abi)
                result = self.configure()
                self.assertNotEqual(result.returncode, 0)
                # CMake wraps the message across lines
                error = " ".join(result.stderr.split())
                self.assertIn(f"Node {major}.{minor}.{patch} (", error)
                self.assertIn("Node 22.20 or a newer 22.x, or Node 24.3 or newer is required", error)
                self.assertFalse((self.build / "selected").exists())

    def test_version_missing(self):
        self.match.touch()
        (self.inc / "node_version.h").write_text("#define NODE_MODULE_VERSION 137\n")
        result = self.configure()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Cannot determine NODE_MAJOR_VERSION", result.stderr)

    def test_library_directory_selects_its_headers(self):
        del self.env["NODE_INCLUDE_DIR"]
        self.match.touch()
        result = self.configure()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.build / "selected").read_text(), str(self.match))

    def add_node(self, prefix, abi, node, v8, lib=True):
        """Makes the headers, and the library unless it is to be missing, of a Node installation."""
        inc = prefix / "include" / "node"
        inc.mkdir(parents=True)
        major, minor, patch = node
        (inc / "node_version.h").write_text(
            f"#define NODE_MAJOR_VERSION {major}\n#define NODE_MINOR_VERSION {minor}\n"
            f"#define NODE_PATCH_VERSION {patch}\n#define NODE_MODULE_VERSION {abi}\n"
        )
        (inc / "v8-version.h").write_text(f"#define V8_MAJOR_VERSION {v8[0]}\n#define V8_MINOR_VERSION {v8[1]}\n")
        (prefix / "lib").mkdir()
        if lib:
            name = f"libnode.{abi}.dylib" if sys.platform == "darwin" else f"libnode.so.{abi}"
            (prefix / "lib" / name).touch()
        return inc

    def search_only(self, prefix, **env):
        """Leaves only one prefix to search, so that a Node of the host is not found; env selects an installation."""
        lists = self.root / "CMakeLists.txt"
        text = lists.read_text()
        if "CMAKE_SYSTEM_PREFIX_PATH" not in text:
            lists.write_text(text.replace("include(", f'set(CMAKE_SYSTEM_PREFIX_PATH "{prefix}")\ninclude(', 1))
        self.env = {k: v for k, v in self.env.items() if not k.startswith(("NODE_", "CMAKE_"))} | env

    def configure_only(self, prefix, *args):
        """Configures with only one prefix to search."""
        self.search_only(prefix)
        return self.configure(*args)

    def assert_selected(self, directory):
        # macOS has two paths for a temporary directory
        self.assertEqual(Path((self.build / "selected").read_text()).resolve().parent, directory.resolve())

    def test_too_old(self):
        inc = self.add_node(self.root / "opt" / "nodejs", 115, (20, 19, 5), (11, 3))
        result = self.configure_only(self.root / "opt" / "nodejs")
        self.assertNotEqual(result.returncode, 0)
        stderr = " ".join(result.stderr.split())
        self.assertIn(f"Node 20.19.5 (V8 11.3, NODE_MODULE_VERSION 115) in {inc} is not supported", stderr)
        self.assertIn("or Node 24.3 or newer is required. Install a supported version", stderr)
        self.assertFalse((self.build / "selected").exists())

    def test_newer_beside_an_old_one(self):
        opt = self.root / "opt"
        self.add_node(opt / "nodejs", 115, (20, 19, 5), (11, 3))
        self.add_node(opt / "nodejs-21", 120, (21, 7, 3), (11, 8))
        # the newest has no library, so it cannot be used
        self.add_node(opt / "nodejs-24", 137, (24, 12, 0), (13, 6), lib=False)
        self.add_node(opt / "nodejs-22", 127, (22, 21, 1), (12, 4))
        result = self.configure_only(opt / "nodejs")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Skipping Node 20.19.5", result.stdout)
        self.assert_selected(opt / "nodejs-22" / "lib")

    def test_newest_of_several(self):
        # the layout of Homebrew: each version has a prefix below opt
        brew = self.root / "homebrew"
        self.add_node(brew, 115, (20, 19, 5), (11, 3))
        self.add_node(brew / "opt" / "node@22", 127, (22, 21, 1), (12, 4))
        self.add_node(brew / "opt" / "node@24", 137, (24, 12, 0), (13, 6))
        result = self.configure_only(brew)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assert_selected(brew / "opt" / "node@24" / "lib")

    def test_explicit_old_one_is_not_replaced(self):
        opt = self.root / "opt"
        inc = self.add_node(opt / "nodejs", 115, (20, 19, 5), (11, 3))
        self.add_node(opt / "nodejs-22", 127, (22, 21, 1), (12, 4))
        for env in ({"NODE_INCLUDE_DIR": str(inc)}, {"NODE_LIB_DIR": str(opt / "nodejs" / "lib")}):
            with self.subTest(env=list(env)):
                self.search_only(opt / "nodejs", **env)
                result = self.configure()
                self.assertNotEqual(result.returncode, 0)
                stderr = "".join(result.stderr.split())
                self.assertIn("NODE_MODULE_VERSION115", stderr)
                self.assertRegex(stderr, "setNODE_INCLUDE_DIR=[^ ]*/opt/nodejs-22/include/nodeand")
                self.assertFalse((self.build / "selected").exists())
        # nor with a library given to CMake
        library = next((opt / "nodejs" / "lib").iterdir())
        result = self.configure_only(opt / "nodejs", f"-DLIBNODE={library}")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("is not supported", " ".join(result.stderr.split()))

    def test_prefix_with_a_slash_at_its_end(self):
        # as the prefix "/", below which an installation can be in /opt
        inc = self.add_node(self.root / "old", 115, (20, 19, 5), (11, 3))
        self.add_node(self.root / "opt" / "nodejs-22", 127, (22, 21, 1), (12, 4))
        self.search_only(f"{self.root}/", NODE_INCLUDE_DIR=str(inc))
        result = self.configure()
        self.assertNotEqual(result.returncode, 0)
        stderr = "".join(result.stderr.split())
        self.assertIn(f"setNODE_INCLUDE_DIR={self.root}/opt/nodejs-22/include/nodeand", stderr)

    def test_oldest_supported(self):
        self.add_node(self.root / "opt" / "nodejs", 127, (22, 20, 0), (12, 4))
        self.add_node(self.root / "opt" / "nodejs-24", 137, (24, 12, 0), (13, 6))
        result = self.configure_only(self.root / "opt" / "nodejs")
        self.assertEqual(result.returncode, 0, result.stderr)
        # a version that is new enough is used as before, also if there is a newer one
        self.assert_selected(self.root / "opt" / "nodejs" / "lib")

    def test_unsupported_version_of_a_supported_line(self):
        # the ABI of a version does not tell if it is supported: 22.13 has that of 22.20, and 24.2 that of 24.3
        opt = self.root / "opt"
        self.add_node(opt / "nodejs", 127, (22, 13, 0), (12, 4))
        self.add_node(opt / "nodejs-22", 127, (22, 20, 0), (12, 4))
        self.add_node(opt / "nodejs-23", 131, (23, 11, 0), (12, 9))
        self.add_node(opt / "nodejs-24", 137, (24, 2, 0), (13, 6))
        result = self.configure_only(opt / "nodejs")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Skipping Node 22.13.0", result.stdout)
        self.assertIn("Node 22.20.0, module ABI version: 127", result.stdout)
        self.assert_selected(opt / "nodejs-22" / "lib")

    def test_unversioned_real_file_override(self):
        del self.env["NODE_LIB_DIR"]
        unversioned = self.lib / "libnode.so"
        unversioned.unlink()
        unversioned.touch()
        result = self.configure(f"-DLIBNODE={unversioned}")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Node header/library mismatch", result.stderr)
        self.assertNotIn("LIBNODE:", (self.build / "CMakeCache.txt").read_text())

    # find_library() treats a name as a file name only if it ends in a suffix of the platform, so a
    # versioned .dylib is only found on macOS (and a Linux build never uses one)
    @unittest.skipUnless(sys.platform == "darwin", "versioned .dylib names are only searched on macOS")
    def test_versioned_dylib(self):
        match = self.lib / "libnode.137.dylib"
        match.touch()
        result = self.configure()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.build / "selected").read_text(), str(match))

    def test_override_and_automatic_search(self):
        del self.env["NODE_LIB_DIR"]
        self.match.touch()
        result = self.configure(f"-DLIBNODE={self.old}")
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("LIBNODE:", (self.build / "CMakeCache.txt").read_text())
        result = self.configure()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.build / "selected").read_text(), str(self.match))


class ImportCallbacksTest(unittest.TestCase):
    """The check of V8's import callbacks: restricted programs refuse imports as before."""

    KNOWN = "void SetHostImportModuleDynamicallyCallback(\n  Callback c);\nvoid SetHostInitializeImportMetaObjectCallback("

    def configure(self, header):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "v8-isolate.h").write_text(header)
            module = Path(__file__).parents[1] / "cmake" / "CheckV8ImportCallbacks.cmake"
            (root / "CMakeLists.txt").write_text(
                'cmake_minimum_required(VERSION 3.21)\nproject(probe NONE)\n'
                f'set(_node_include_dir "{root}")\ninclude("{module}")\n'
            )
            result = subprocess.run(["cmake", "-S", root, "-B", root / "build"], capture_output=True, text=True)
            return result.returncode, " ".join(result.stderr.split())

    def test_known_callbacks(self):
        self.assertEqual(self.configure(self.KNOWN), (0, ""))
        self.assertEqual(self.configure(self.KNOWN + "SetHostImportModuleWithPhaseDynamicallyCallback("), (0, ""))

    def test_unknown_callback(self):
        returncode, stderr = self.configure(self.KNOWN + "SetHostImportOtherCallback(")
        self.assertNotEqual(returncode, 0)
        self.assertIn("does not know: SetHostImportOtherCallback.", stderr)

    def test_missing_callback(self):
        returncode, stderr = self.configure("")
        self.assertNotEqual(returncode, 0)
        self.assertIn("has no SetHostImportModuleDynamicallyCallback()", stderr)


if __name__ == "__main__":
    unittest.main()
