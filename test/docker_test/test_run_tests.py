#!/usr/bin/env python3
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
"""Exercise the runner of the .qtest files with shell scripts as test files and a stand-in for qore."""

import importlib.util
import os
from pathlib import Path
import select
import signal
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
RUNNER = ROOT / "test/docker_test/run-tests.py"
# only a fault makes a test wait this long
TIMEOUT = 20

spec = importlib.util.spec_from_file_location("run_tests", RUNNER)
run_tests = importlib.util.module_from_spec(spec)
spec.loader.exec_module(run_tests)


class RunTestsTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix="v8-run-tests-")
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        (self.directory / "test").mkdir()
        fake_bin = self.directory / "bin"
        fake_bin.mkdir()
        qore = fake_bin / "qore"
        # the arguments that every file is started with; the file itself is a shell script
        qore.write_text('#!/bin/sh\n[ $# -eq 3 ] && [ "$1" = --enable-debug ] && [ "$3" = -vv ] || exit 99\n'
                        'exec sh -eu "$2"\n')
        qore.chmod(0o755)
        self.env = dict(os.environ, PATH=f"{fake_bin}{os.pathsep}{os.environ['PATH']}")
        for name in run_tests.CATALOGUE_VARIABLES:
            self.env[name] = "live"
        for test in run_tests.NO_CATALOGUE:
            self.script(test, "exit 0")

    def script(self, test, body, marker=None):
        name = test if test.startswith("test/") else f"test/{test}.qtest"
        (self.directory / name).write_text((f"# test-parallel:{marker}\n" if marker else "") + body + "\n")

    def run_all(self, *args, status=0):
        with subprocess.Popen([sys.executable, "-I", "-B", str(RUNNER), *args], cwd=self.directory, env=self.env,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as process:
            try:
                stdout, stderr = process.communicate(timeout=TIMEOUT)
            except subprocess.TimeoutExpired:
                # files that wait for each other: the runner ends them
                process.terminate()
                stdout, stderr = process.communicate(timeout=TIMEOUT)
                self.fail(f"the runner did not end: {stdout}{stderr}")
        self.assertEqual(status, process.returncode, stdout + stderr)
        return subprocess.CompletedProcess(args, process.returncode, stdout, stderr)

    def read(self, descriptor, end):
        """Read from a FIFO until the given text, or until the last writer has ended if there is none."""
        data = b""
        while not end or not data.endswith(end):
            self.assertTrue(select.select([descriptor], [], [], TIMEOUT)[0], f"nothing more after {data}")
            block = os.read(descriptor, 100)
            if not block:
                self.assertFalse(end, f"the writers ended after {data}")
                break
            data += block
        return data

    def end_processes(self):
        """End the processes that a file wrote to "children", where the runner did not."""
        children = self.directory / "children"
        for child in children.read_text().split() if children.exists() else ():
            try:
                os.kill(int(child), signal.SIGKILL)
            except ProcessLookupError:
                pass

    def pair(self, marker=None):
        """Two files that pass only if they run at the same time: each opens a FIFO that the other one opens."""
        os.mkfifo(self.directory / "a-b")
        os.mkfifo(self.directory / "b-a")
        self.script("a", "echo a > a-b; read x < b-a", marker)
        self.script("b", "read x < a-b; echo b > b-a", marker)

    def alone(self, name):
        """A file that fails if another file that takes part runs at the same time."""
        return f"mkdir lock; echo {name} >> order; rmdir lock"

    def test_every_file_runs_once(self):
        for i in range(20):
            self.script(f"new-{i:02}", 'echo "$0" >> ran')
        self.run_all("--jobs", "4")
        self.assertEqual([f"test/new-{i:02}.qtest" for i in range(20)],
                         sorted((self.directory / "ran").read_text().split()))

    def test_two_files_run_at_the_same_time(self):
        self.pair()
        result = self.run_all()
        self.assertIn("11 test files, 0 failed", result.stdout)

    def test_exclusive_files_run_alone_and_last(self):
        for name in ("a", "b", "c"):
            self.script(name, self.alone(name), " exclusive - it needs the lock")
        self.script("z", "[ ! -e order ]; echo z >> parallel")
        for name in ("y", "x"):
            self.script(name, "[ ! -e order ]; echo x >> parallel")
        self.run_all("--jobs", "4")
        self.assertEqual(["a", "b", "c"], (self.directory / "order").read_text().split())
        self.assertEqual(3, len((self.directory / "parallel").read_text().split()))

    def test_one_job_runs_one_file_at_a_time(self):
        for name in ("a", "b", "c", "d"):
            self.script(name, self.alone(name))
        self.run_all("--jobs", "1")
        self.assertEqual(["a", "b", "c", "d"], (self.directory / "order").read_text().split())

    def test_failed_files_are_listed(self):
        self.script("bad", "echo bad output; exit 3")
        self.script("killed", "kill -9 $$")
        self.script("also-bad", "exit 1", " exclusive - why")
        self.script("good", "exit 0")
        result = self.run_all(status=1)
        self.assertTrue(result.stdout.endswith(
            "Failed tests:\n  test/also-bad.qtest\n  test/bad.qtest\n  test/killed.qtest\n"), result.stdout)
        self.assertIn("bad output\n-- FAILED (exit status 3): test/bad.qtest, ", result.stdout)
        self.assertIn("-- FAILED (signal 9): test/killed.qtest, ", result.stdout)
        self.assertIn("-- passed: test/good.qtest, ", result.stdout)

    def test_output_is_printed_whole(self):
        # both files write while the other one runs, to both streams
        os.mkfifo(self.directory / "a-b")
        os.mkfifo(self.directory / "b-a")
        self.script("a", "echo a1; echo x > a-b; read x < b-a; echo a2 >&2; echo x > a-b; echo a3")
        self.script("b", "read x < a-b; echo b1; echo x > b-a; read x < a-b; echo b2 >&2; echo b3")
        output = self.run_all().stdout
        for name in ("a", "b"):
            self.assertIn(f"{name}1\n{name}2\n{name}3\n-- passed: test/{name}.qtest, ", output)

    def test_output_that_is_not_text(self):
        self.script("raw", r"printf '\377\000end\n'")
        result = subprocess.run([sys.executable, "-I", "-B", str(RUNNER)], cwd=self.directory, env=self.env,
                                capture_output=True, timeout=TIMEOUT)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn(b"\xff\x00end\n-- passed: test/raw.qtest, ", result.stdout)

    def test_fixtures_run_without_the_live_catalog(self):
        report = 'echo "$0 ${QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT-} ${QORE_TYPESCRIPT_ACTION_SCRIPTS-}' \
            ' ${QORE_TYPESCRIPT_ACTION_TEST_SCRIPTS-}" >> seen'
        for test in run_tests.NO_CATALOGUE:
            self.script(test, report)
        self.script("other", report)
        self.run_all()
        seen = {line.split()[0]: line.split()[1:] for line in (self.directory / "seen").read_text().splitlines()}
        self.assertEqual({"test/other.qtest": ["live"] * 3, **{test: [] for test in run_tests.NO_CATALOGUE}}, seen)

    def test_runner_prefix(self):
        self.script("a", 'echo "$PREFIX" > prefix')
        self.run_all("--jobs", "2", "env", "PREFIX=given")
        self.assertEqual("given\n", (self.directory / "prefix").read_text())

    def test_a_program_that_cannot_be_started_is_an_error(self):
        result = self.run_all("no-such-program", status=1)
        self.assertIn("no-such-program", result.stderr)
        self.assertNotIn("passed", result.stdout)

    def test_invalid_markers(self):
        self.script("good", "echo ran > ran")
        for marker in (" exclusive", " exclusive -", " exclusive - ", "exclusive - why", " serial - why",
                       " exclusive - why\n# test-parallel: exclusive - again"):
            with self.subTest(marker=marker):
                self.script("marked", "exit 0", marker)
                result = self.run_all(status=2)
                self.assertIn("test/marked.qtest: the marker must be", result.stderr)
        self.assertFalse((self.directory / "ran").exists(), "no file runs")

    def test_missing_files(self):
        gone = sorted(run_tests.NO_CATALOGUE)[0]
        (self.directory / gone).unlink()
        self.assertIn(gone, self.run_all(status=2).stderr)
        for test in (self.directory / "test").iterdir():
            test.unlink()
        self.assertIn("no test/*.qtest file", self.run_all(status=2).stderr)
        self.run_all("--jobs", "0", status=2)

    def test_a_process_left_by_a_file_does_not_hold_the_run(self):
        # it has the output of its file open; the file fails or is killed, and the run goes on
        self.addCleanup(self.end_processes)
        for name, end in (("a", "exit 0"), ("b", "exit 3"), ("c", "kill -9 $$"), ("d", "kill -9 0")):
            self.script(name, f"sleep 1000 & echo $! >> children; echo {name} output; {end}")
        self.script("later", "echo later output", " exclusive - why")
        result = self.run_all(status=1)
        self.assertTrue(result.stdout.endswith(
            "Failed tests:\n  test/b.qtest\n  test/c.qtest\n  test/d.qtest\n"), result.stdout)
        for name in ("a", "b", "c", "d", "later"):
            self.assertIn(f"{name} output\n-- ", result.stdout)

    def test_termination_ends_the_files(self):
        # the files and their children hold the write end of a FIFO: its reader gets the end when the last one ended
        self.addCleanup(self.end_processes)
        os.mkfifo(self.directory / "held")
        for name in ("a", "b"):
            self.script(name, "exec 9> held; sleep 1000 & echo $! >> children; echo ready >&9; wait")
        # this one waits for its turn, and the other one for the end of all of these
        self.script("c", "echo ran > ran")
        self.script("later", "echo ran > ran", " exclusive - why")
        # opened for reading and writing first, so that the open does not wait for a file
        opened = os.open(self.directory / "held", os.O_RDWR)
        held = os.open(self.directory / "held", os.O_RDONLY)
        self.addCleanup(os.close, held)
        with subprocess.Popen([sys.executable, "-I", "-B", str(RUNNER)], cwd=self.directory, env=self.env,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as process:
            try:
                self.read(held, b"ready\nready\n")
                os.close(opened)
                opened = None
                process.send_signal(signal.SIGTERM)
                self.assertEqual(b"", self.read(held, None))
                output = process.communicate(timeout=TIMEOUT)[0]
            finally:
                if opened is not None:
                    os.close(opened)
                process.terminate()
        self.assertEqual(128 + signal.SIGTERM, process.returncode, output)
        self.assertFalse((self.directory / "ran").exists(), "no other file is started")

    def test_this_checkout(self):
        """Every .qtest file of the checkout runs in exactly one of the two groups, and the markers are valid."""
        directory = os.getcwd()
        self.addCleanup(os.chdir, directory)
        os.chdir(ROOT)
        parallel, exclusive = run_tests.find_tests()
        self.assertEqual(sorted(f"test/{name}" for name in os.listdir("test") if name.endswith(".qtest")),
                         sorted(parallel + exclusive))
        self.assertTrue(parallel)


if __name__ == "__main__":
    unittest.main()
