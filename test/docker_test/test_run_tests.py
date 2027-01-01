#!/usr/bin/env python3
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
"""Exercise the runner of the .qtest files with shell scripts as test files and a stand-in for qore."""

from datetime import datetime, timezone
import importlib.util
import json
import os
from pathlib import Path
import re
import select
import signal
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
RUNNER = ROOT / "test/docker_test/run-tests.py"
# only a fault makes a test wait this long
TIMEOUT = 60

spec = importlib.util.spec_from_file_location("run_tests", RUNNER)
run_tests = importlib.util.module_from_spec(spec)
spec.loader.exec_module(run_tests)

# what QUnit prints at the end of a file that passed
SUMMARY = "Ran 1 test case, 1 succeeded (1 assertion)"
# what the runner says of a file that ended with 0 without it
NO_SUMMARY = " without QUnit's summary: it did not run to its end"

# the files that every directory of a test has
FIXTURES = len(run_tests.NO_CATALOGUE)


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
        # removed with the directory above, also after a run that is killed
        self.env["TMPDIR"] = str(self.directory / "tmp")
        (self.directory / "tmp").mkdir()
        # the time of the CI job that runs these tests is not that of the runs here
        for name in ("CI_JOB_STARTED_AT", "CI_JOB_TIMEOUT"):
            self.env.pop(name, None)
        for test in run_tests.NO_CATALOGUE:
            self.script(test, ":")

    def script(self, test, body, marker=None, memory=None, summary=SUMMARY):
        """Write a file that ends with QUnit's summary, if its body does not end it before."""
        if summary:
            body += f"\necho '{summary}'"
        name = test if test.startswith("test/") else f"test/{test}.qtest"
        (self.directory / name).write_text((f"# test-parallel:{marker}\n" if marker else "")
                                           + (f"# test-memory:{memory}\n" if memory else "") + body + "\n")

    def run_all(self, *args, status=0, ignored=()):
        """Run every file with a runner that is started with the given signals ignored."""
        with subprocess.Popen([sys.executable, "-I", "-B", str(RUNNER), *args], cwd=self.directory, env=self.env,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                              preexec_fn=lambda: [signal.signal(number, signal.SIG_IGN) for number in ignored]
                              ) as process:
            try:
                stdout, stderr = process.communicate(timeout=TIMEOUT)
            except subprocess.TimeoutExpired:
                # files that wait for each other: the runner ends them
                process.terminate()
                stdout, stderr = process.communicate(timeout=TIMEOUT)
                self.fail(f"the runner did not end: {stdout}{stderr}")
        self.assertEqual(status, process.returncode, stdout + stderr)
        return subprocess.CompletedProcess(args, process.returncode, stdout, stderr)

    def run_changed(self, change, status=0):
        """Run every file with a runner that the given code has changed."""
        code = ("import importlib.util, pathlib, sys\n"
                f"spec = importlib.util.spec_from_file_location('run_tests', {str(RUNNER)!r})\n"
                "module = importlib.util.module_from_spec(spec)\nspec.loader.exec_module(module)\n"
                f"{change}sys.argv[1:] = []\nsys.exit(module.main())\n")
        result = subprocess.run([sys.executable, "-I", "-B", "-c", code], cwd=self.directory, env=self.env,
                                capture_output=True, text=True, timeout=TIMEOUT)
        self.assertEqual(status, result.returncode, result.stdout + result.stderr)
        return result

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

    def starting_order(self, **durations):
        """The files of this directory, without the fixtures, in the order in which they start."""
        return [test for test in self.in_directory(
            run_tests.find_tests, {f"test/{name}.qtest": seconds for name, seconds in durations.items()})
            if test.path not in run_tests.NO_CATALOGUE]

    def in_directory(self, function, *args):
        directory = os.getcwd()
        os.chdir(self.directory)
        try:
            return function(*args)
        finally:
            os.chdir(directory)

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
        result = self.run_all("--jobs", "2")
        self.assertIn(f"{FIXTURES + 2} test files, {FIXTURES + 2} ran, 0 failed", result.stdout)

    def test_exclusive_files_run_alone_and_first(self):
        for name in ("a", "b", "c"):
            self.script(name, "[ ! -e parallel ]; " + self.alone(name), " exclusive - it needs the lock")
        for name in ("x", "y", "z"):
            self.script(name, "[ ! -e lock ]; echo x >> parallel")
        self.run_all("--jobs", "4")
        self.assertEqual(["a", "b", "c"], (self.directory / "order").read_text().split())
        self.assertEqual(3, len((self.directory / "parallel").read_text().split()))

    def test_the_largest_and_the_longest_files_start_first(self):
        self.script("large", ":", memory=" 4000 - why")
        self.script("little", ":", memory=" 100 - why")
        for name in ("a", "b", "c", "d", "new"):
            self.script(name, ":", " exclusive - why" if name == "a" else None)
        order = [test.path[5:-6] for test in self.starting_order(a=1, b=5, c=300, d=61, large=2, little=3)]
        self.assertEqual(["a", "large", "c", "d", "new", "b", "little"], order)

    def test_a_file_starts_when_its_memory_fits(self):
        # the jobs would allow all of them at once
        run = run_tests.TestRun([], 4, 10000, 1)
        self.script("big", ":", memory=" 6000 - why")
        self.script("big-2", ":", memory=" 5000 - why")
        self.script("huge", ":", memory=" 20000 - why")
        self.script("small", ":")
        self.script("small-2", ":")
        self.script("alone", ":", " exclusive - why")
        tests = {test.path[5:-6]: test for test in self.starting_order()}
        self.assertEqual(3072, tests["small"].memory)

        def fits(name, *running):
            run.running = {tests[other]: None for other in running}
            return run.fits(tests[name])

        self.assertTrue(fits("big"))
        self.assertTrue(fits("small", "big"))
        self.assertFalse(fits("small", "big", "small-2"))
        self.assertFalse(fits("big-2", "big"))
        self.assertTrue(fits("small", "big-2"))
        # more than the job has: alone
        self.assertTrue(fits("huge"))
        self.assertFalse(fits("huge", "small"))
        self.assertFalse(fits("small", "huge"))
        self.assertTrue(fits("alone"))
        self.assertFalse(fits("alone", "small"))
        self.assertFalse(fits("small", "alone"))

    def test_files_that_do_not_fit_together_run_one_after_the_other(self):
        huge = f" {1 << 40} - more than any machine has"
        for name in ("big", "big-2"):
            self.script(name, self.alone(name), memory=huge)
        self.run_all("--jobs", "4")
        self.assertEqual(["big", "big-2"], sorted((self.directory / "order").read_text().split()))

    def cgroup(self, name, **files):
        directory = self.directory / name
        for file, text in files.items():
            path = directory / file.replace("__", "/").replace("_DOT_", ".")
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
        directory.mkdir(exist_ok=True)
        return directory

    def test_the_cpus_of_the_job(self):
        for name, files, online, expected in (
                ("quota", {"cpu_DOT_max": "800000 100000\n"}, 32, (8, True)),
                ("part", {"cpu_DOT_max": "150000 100000\n"}, 32, (2, True)),
                ("small", {"cpu_DOT_max": "1000 100000\n"}, 32, (1, True)),
                ("fewer-online", {"cpu_DOT_max": "800000 100000\n"}, 4, (4, True)),
                ("unlimited", {"cpu_DOT_max": "max 100000\n"}, 32, (32, False)),
                ("none", {}, 6, (6, False)),
                ("v1", {"cpu__cpu_DOT_cfs_quota_us": "400000\n", "cpu__cpu_DOT_cfs_period_us": "100000\n"},
                 32, (4, True)),
                ("v1-unlimited", {"cpu__cpu_DOT_cfs_quota_us": "-1\n", "cpu__cpu_DOT_cfs_period_us": "100000\n"},
                 32, (32, False)),
                ("empty", {"cpu_DOT_max": ""}, 3, (3, False))):
            with self.subTest(name=name):
                self.assertEqual(expected, run_tests.job_cpus(self.cgroup(name, **files), online))

    def test_the_memory_of_the_job(self):
        meminfo = self.directory / "meminfo"
        meminfo.write_text("MemTotal: 134217728 kB\nMemAvailable: 67108864 kB\n")
        for name, files, expected in (
                ("limit", {"memory_DOT_max": "8589934592\n"}, (8192, True)),
                ("more-than-available", {"memory_DOT_max": "171798691840\n"}, (65536, True)),
                ("unlimited", {"memory_DOT_max": "max\n"}, (16384, False)),
                ("none", {}, (16384, False)),
                ("v1", {"memory__memory_DOT_limit_in_bytes": "4294967296\n"}, (4096, True)),
                ("v1-unlimited", {"memory__memory_DOT_limit_in_bytes": "9223372036854771712\n"}, (16384, False))):
            with self.subTest(name=name):
                self.assertEqual(expected, run_tests.job_memory(self.cgroup(name, **files), meminfo))
        # less is available on the machine than a job without a limit would use
        meminfo.write_text("MemAvailable: 8388608 kB\n")
        self.assertEqual((8192, False), run_tests.job_memory(self.cgroup("none"), meminfo))

    def test_a_job_without_limits_does_not_take_the_machine(self):
        # a machine with 64 CPUs and 512 GiB
        meminfo = self.directory / "meminfo"
        meminfo.write_text("MemAvailable: 536870912 kB\n")
        for name, files in (("none", {}), ("unlimited", {"cpu_DOT_max": "max 100000\n", "memory_DOT_max": "max\n"})):
            with self.subTest(name=name):
                cgroup = self.cgroup(name, **files)
                self.assertEqual(4, run_tests.job_count("auto", run_tests.job_cpus(cgroup, 64)[0]))
                self.assertEqual(16384, run_tests.job_memory(cgroup, meminfo)[0])

    def test_the_limit_of_the_job_is_printed_and_used(self):
        # the files on a machine that has 64 GiB available, except for the last one, which has 8 GiB
        limit = "memory_DOT_max"
        for name, files, available, printed, used in (
                ("twelve", {limit: "12884901888\n"}, 65536,
                 "memory.max: 12884901888", (11264, 12288, "by the limit of")),
                ("sixteen", {limit: "17179869184\n"}, 65536,
                 "memory.max: 17179869184", (15360, 16384, "by the limit of")),
                ("max", {limit: "max\n"}, 65536, "memory.max: max", (15360, 16384, "no limit for")),
                ("missing", {}, 65536, "memory.max: cannot be read", (15360, 16384, "no limit for")),
                ("v1", {"memory__memory_DOT_limit_in_bytes": "8589934592\n"}, 65536,
                 "memory/memory.limit_in_bytes: 8589934592", (7168, 8192, "by the limit of")),
                ("less-available", {limit: "17179869184\n"}, 8192, "memory.max: 17179869184",
                 (7168, 8192, "by the limit of"))):
            with self.subTest(name=name):
                cgroup = self.cgroup(name, **files)
                meminfo = self.directory / f"meminfo-{name}"
                meminfo.write_text(f"MemAvailable: {available * 1024} kB\n")
                output = self.run_changed(f"module.CGROUP = pathlib.Path({str(cgroup)!r})\n"
                                          f"module.MEMINFO = pathlib.Path({str(meminfo)!r})\n").stdout
                self.assertIn(f"-- the memory limit of the job: {cgroup}/{printed}\n", output)
                self.assertRegex(output, rf" at a time in {used[0]} MiB \(CPUs: .*; memory: {used[1]} MiB, "
                                         rf"{used[2]} the job\), for ")

    def test_the_number_of_jobs(self):
        self.assertEqual([1, 1, 1, 2, 4, 4], [run_tests.job_count("auto", cpus) for cpus in (1, 2, 3, 4, 8, 64)])
        self.assertEqual(7, run_tests.job_count("7", 1))

    def test_one_job_runs_one_file_at_a_time(self):
        for name in ("a", "b", "c", "d"):
            self.script(name, self.alone(name))
        self.run_all("--jobs", "1")
        self.assertEqual(["a", "b", "c", "d"], (self.directory / "order").read_text().split())

    def test_failed_files_are_listed(self):
        self.script("bad", "echo bad output; exit 3")
        self.script("killed", "kill -9 $$")
        self.script("also-bad", "exit 1", " exclusive - why")
        # no signal is blocked in a file
        self.script("terminated", "kill -TERM $$; kill -CHLD $$; exit 0")
        self.script("good", ":")
        result = self.run_all(status=1)
        self.assertTrue(result.stdout.endswith(
            "Failed tests:\n  test/also-bad.qtest\n  test/bad.qtest\n  test/killed.qtest\n"
            "  test/terminated.qtest\n"), result.stdout)
        self.assertIn("-- FAILED (signal 15): test/terminated.qtest, ", result.stdout)
        self.assertIn("bad output\n-- FAILED (exit status 3): test/bad.qtest, ", result.stdout)
        self.assertNotIn("left processes running", result.stdout)
        self.assertIn("-- FAILED (signal 9): test/killed.qtest, ", result.stdout)
        self.assertIn("-- passed: test/good.qtest, ", result.stdout)

    def test_output_is_printed_whole(self):
        # both files write while the other one runs, to both streams
        os.mkfifo(self.directory / "a-b")
        os.mkfifo(self.directory / "b-a")
        self.script("a", "echo a1; echo x > a-b; read x < b-a; echo a2 >&2; echo x > a-b; echo a3")
        self.script("b", "read x < a-b; echo b1; echo x > b-a; read x < a-b; echo b2 >&2; echo b3")
        output = self.run_all("--jobs", "2").stdout
        for name in ("a", "b"):
            self.assertIn(f"{name}1\n{name}2\n{name}3\n{SUMMARY}\n-- passed: test/{name}.qtest, ", output)

    def test_a_failure_beside_three_other_files(self):
        # all four run at the same time: "good" lets the others go on when each of them has written its first line
        for fifo in ("ready", "never", "go-fails", "go-crashes", "go-hangs"):
            os.mkfifo(self.directory / fifo)
        for name, end in (("fails", "exit 7"), ("crashes", "kill -SEGV $$"), ("hangs", "read x < never")):
            self.script(name, f"echo {name} 1; echo > ready; read x < go-{name}; echo {name} 2 >&2; {end}",
                        memory=" 100 - why")
        self.script("good", "echo good 1; exec 3<> ready; read x <&3; read x <&3; read x <&3\n"
                            "for name in fails crashes hangs; do echo > go-$name; done; echo good 2",
                    memory=" 100 - why")
        # before the other files, which are smaller here
        for test in run_tests.NO_CATALOGUE:
            self.script(test, ":", " exclusive - why")
        output = self.run_all("--jobs", "4", "--time-limit", "5", status=1).stdout
        self.assertIn("fails 1\nfails 2\n-- FAILED (exit status 7): test/fails.qtest, ", output)
        self.assertIn("crashes 1\ncrashes 2\n-- FAILED (signal 11): test/crashes.qtest, ", output)
        self.assertRegex(output, r"hangs 1\nhangs 2\n\n=== the time limit of 5 s is over; processes of the file:\n"
                                 r"===   process [0-9]+ \(sh -eu test/hangs\.qtest\)\n"
                                 r"-- FAILED \(time limit of 5 s\): test/hangs\.qtest, ")
        self.assertIn(f"good 1\ngood 2\n{SUMMARY}\n-- passed: test/good.qtest, ", output)
        self.assertTrue(output.endswith(
            "Failed tests:\n  test/crashes.qtest\n  test/fails.qtest\n  test/hangs.qtest\n"), output)

    def test_the_end_of_the_time_of_the_job(self):
        self.addCleanup(self.end_processes)
        os.mkfifo(self.directory / "never")
        self.script("first", ":", " exclusive - why")
        # it starts next, as it is the largest one
        self.script("stuck", "echo stuck output; sleep 1000 & echo $! >> children; read x < never",
                    memory=" 4000 - why")
        self.script("later", "echo ran > ran")
        now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        self.env.update(CI_JOB_STARTED_AT=now, CI_JOB_TIMEOUT=str(run_tests.RESERVED_TIME + 4))
        output = self.run_all("--jobs", "1", status=1).stdout
        self.assertIn("-- passed: test/first.qtest, ", output)
        self.assertIn("stuck output\n-- FAILED (ended at the end of the time of the run): test/stuck.qtest, ", output)
        names = "".join(f"  {test}\n" for test in sorted({"test/later.qtest"} | run_tests.NO_CATALOGUE))
        self.assertIn(f"-- {FIXTURES + 3} test files, 2 ran, 1 failed, ", output)
        self.assertTrue(output.endswith(f"Tests that did not run:\n{names}Failed tests:\n  test/stuck.qtest\n"),
                        output)
        self.assertFalse((self.directory / "ran").exists())

    def test_a_file_that_did_not_run_is_an_error(self):
        # the runner loses a file, by a fault that is put in here
        self.script("lost", "echo ran > ran", " exclusive - why")
        result = self.run_changed(
            "run = module.TestRun.run\n"
            "module.TestRun.run = lambda self, test: None if 'lost' in test.path else run(self, test)\n", status=1)
        self.assertIn(f"-- {FIXTURES + 1} test files, {FIXTURES} ran, 0 failed, ", result.stdout)
        self.assertTrue(result.stdout.endswith("Tests that did not run:\n  test/lost.qtest\n"), result.stdout)

    def test_the_time_of_a_run(self):
        start = datetime(2026, 12, 27, 10, 0, tzinfo=timezone.utc).timestamp()
        for started in ("2026-12-27T10:00:00Z", "2026-12-27T11:00:00+01:00"):
            job = {"CI_JOB_STARTED_AT": started, "CI_JOB_TIMEOUT": "9000"}
            self.assertEqual(9000 - 720 - run_tests.RESERVED_TIME, run_tests.run_time(job, start + 720))
            self.assertEqual(0, run_tests.run_time(job, start + 9000))
        for environ in ({}, {"CI_JOB_TIMEOUT": "9000"}, {"CI_JOB_STARTED_AT": "2026-12-27T10:00:00Z"}):
            self.assertEqual(run_tests.RUN_TIME, run_tests.run_time(environ, start))
            github = dict(environ, GITHUB_ACTIONS="true")
            self.assertEqual(run_tests.GITHUB_RUN_TIME, run_tests.run_time(github, start))
        # a job that tells its limit is not one of GitHub Actions
        job = {"CI_JOB_STARTED_AT": "2026-12-27T10:00:00Z", "CI_JOB_TIMEOUT": "9000", "GITHUB_ACTIONS": "true"}
        self.assertEqual(9000 - run_tests.RESERVED_TIME, run_tests.run_time(job, start))
        for environ in ({"CI_JOB_STARTED_AT": "today", "CI_JOB_TIMEOUT": "9000"},
                        {"CI_JOB_STARTED_AT": "2026-12-27T10:00:00Z", "CI_JOB_TIMEOUT": "2h"}):
            self.assertRaises(run_tests.UsageError, run_tests.run_time, environ, start)

    def test_the_time_limit_of_the_job_on_github(self):
        workflow = (Path(__file__).resolve().parents[2] / ".github/workflows/pull_request.yml").read_text()
        job = workflow.split("\n  qore_tests:\n")[1]
        limit = re.search(r"^    timeout-minutes: (\d+)$", job.split("\n    steps:\n")[0], re.MULTILINE)
        # half an hour is for the build and the other checks of the job
        self.assertGreaterEqual(int(limit[1]) * 60, run_tests.GITHUB_RUN_TIME + 1800)

    def test_the_longest_files_are_named(self):
        # the times are given: how long a file takes depends on what else the machine does
        durations = {f"test/long-{i:02}.qtest": 5.0 for i in reversed(range(run_tests.LONGEST_FILES))}
        durations |= {"test/short.qtest": 1.0, "test/longest.qtest": 61.6}
        expected = ["  test/longest.qtest: 62 s"]
        expected += [f"  test/long-{i:02}.qtest: 5 s" for i in range(run_tests.LONGEST_FILES - 1)]
        self.assertEqual(expected, run_tests.longest_files(durations))
        self.assertEqual(["  test/short.qtest: 1 s"], run_tests.longest_files({"test/short.qtest": 1.0}))

    def test_a_run_names_its_longest_files(self):
        for i in range(run_tests.LONGEST_FILES):
            self.script(f"file-{i}", ":")
        output = self.run_all().stdout
        lines = output.split("Tests that took the longest:\n")[1].splitlines()[:run_tests.LONGEST_FILES + 1]
        named = [line for line in lines if re.search(r"^  test/\S+\.qtest: \d+ s$", line)]
        self.assertEqual(run_tests.LONGEST_FILES, len(set(named)), output)

    def check_summary_fault(self, body, summary, reason):
        """Run a file that ends with 0, but not as a test that passed, among files that pass."""
        self.script("faulty", body, summary=summary)
        self.script("good", ":")
        output = self.run_all(status=1).stdout
        self.assertIn(f"-- FAILED (exit status 0{reason}): test/faulty.qtest, ", output)
        self.assertIn("-- passed: test/good.qtest, ", output)
        self.assertIn(f"-- {FIXTURES + 2} test files, {FIXTURES + 2} ran, 1 failed, ", output)
        self.assertTrue(output.endswith("Failed tests:\n  test/faulty.qtest\n"), output)

    def test_a_launcher_that_skips_a_file(self):
        # the runner's prefix ends with 0 and does not start one of the files
        self.script("sentinel", "echo ran > marker; exit 7")
        self.script("good", ":")
        launcher = self.directory / "launcher"
        launcher.write_text('#!/bin/sh\ncase "$*" in *test/sentinel.qtest*) exit 0;; esac\nexec "$@"\n')
        launcher.chmod(0o755)
        output = self.run_all("--jobs", "2", str(launcher), status=1).stdout
        self.assertFalse((self.directory / "marker").exists())
        self.assertIn(f"-- FAILED (exit status 0{NO_SUMMARY}): test/sentinel.qtest, ", output)
        self.assertIn(f"-- {FIXTURES + 2} test files, {FIXTURES + 2} ran, 1 failed, ", output)
        self.assertTrue(output.endswith("Failed tests:\n  test/sentinel.qtest\n"), output)

    def test_a_file_that_ends_before_its_first_case(self):
        self.check_summary_fault("echo 'QUnit Test \"T\" v1.0'; exit 0", SUMMARY, NO_SUMMARY)

    def test_a_summary_that_is_not_a_whole_line(self):
        for cut in ("Ran 12 test cases, 12 succ", "Ran 12 test cases, 12 succeeded (45 assertions",
                    "Ran 12 test cases, 12 succeeded", "an 12 test cases, 12 succeeded (45 assertions)",
                    "expected: Ran 12 test cases, 12 succeeded (45 assertions)",
                    "Ran 12 test cases, 12 succeeded (45 assertions) expected"):
            with self.subTest(cut):
                self.check_summary_fault(f"echo '{cut}'", None, NO_SUMMARY)
        # the last line without its end
        self.check_summary_fault(f"printf '{SUMMARY}'", None, NO_SUMMARY)

    def test_a_summary_of_no_case(self):
        self.check_summary_fault(":", "Ran 0 test cases (0 assertions)", ", but it ran no test case")

    def test_a_summary_with_failed_cases(self):
        for summary, failed, errors in (
                ("Ran 4 test cases, 1 succeeded, 2 failed, 1 skipped (2 assertions, 1 succeeded)", 2, 0),
                ("Ran 4 test cases, 3 succeeded, 1 error (2 assertions)", 0, 1),
                ("Ran 9 test cases, 1 failed, 8 errors (1 assertion, 0 succeeded)", 1, 8)):
            with self.subTest(summary):
                self.check_summary_fault(":", summary,
                                         f", but its summary has {failed} failed test cases and {errors} errors")

    def test_a_file_whose_cases_are_all_skipped_passes(self):
        self.script("one", ":", summary="Ran 1 test case, 1 skipped (0 assertions)")
        self.script("many", ":", summary="Ran 3 test cases, 3 skipped (2 assertions, 2 skipped)")
        output = self.run_all().stdout
        self.assertIn("-- passed: test/one.qtest, ", output)
        self.assertIn("-- passed: test/many.qtest, ", output)
        self.assertTrue(output.endswith(
            "Tests with skipped test cases:\n  test/many.qtest: 3\n  test/one.qtest: 1\n"), output)

    def test_skipped_cases_are_listed(self):
        self.script("some", "echo 'Ran 9 test cases, 9 skipped (0 assertions)'\necho after",
                    summary="Ran 12 test cases, 10 succeeded, 2 skipped (45 assertions)")
        self.script("none", ":", summary="Ran 3 test cases, 3 succeeded (4 assertions)")
        self.script("failed", "echo 'Ran 2 test cases, 1 error, 1 skipped (4 assertions)'; exit 1")
        self.assertTrue(self.run_all(status=1).stdout.endswith(
            "Tests with skipped test cases:\n  test/failed.qtest: 1\n  test/some.qtest: 2\n"
            "Failed tests:\n  test/failed.qtest\n"))

    def test_each_file_has_a_temporary_directory_of_its_own(self):
        for name in ("a", "b"):
            self.script(name, 'echo "$TMPDIR" > dir-$(basename "$0"); [ -z "$(ls -A "$TMPDIR")" ]; '
                              'stat -c %a "$TMPDIR" >> modes; mkdir "$TMPDIR/d"; echo x > "$TMPDIR/d/x"')
        self.run_all()
        directories = [(self.directory / f"dir-{name}.qtest").read_text().strip() for name in ("a", "b")]
        self.assertEqual(2, len(set(directories)))
        for directory in directories:
            self.assertFalse(Path(directory).exists(), directory)
        self.assertEqual("1777\n1777\n", (self.directory / "modes").read_text())

    def test_nothing_is_printed_while_an_output_is_printed(self):
        run = run_tests.TestRun([], 1, 0, 1)
        locked = []

        class Output:
            def seek(self, position):
                pass

            def read(self, size):
                locked.append(run.output_lock.locked())
                return b""

        run.say("the end", Output())
        self.assertEqual([True], locked)
        self.assertFalse(run.output_lock.locked())

    def test_output_that_is_not_text(self):
        self.script("raw", r"printf '\377\000end\n'")
        result = subprocess.run([sys.executable, "-I", "-B", str(RUNNER)], cwd=self.directory, env=self.env,
                                capture_output=True, timeout=TIMEOUT)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn(b"\xff\x00end\n" + SUMMARY.encode() + b"\n-- passed: test/raw.qtest, ", result.stdout)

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
        result = self.run_all("no-such-program", status=2)
        self.assertIn("no-such-program", result.stderr)
        self.assertEqual("", result.stdout)
        # every file fails, and the reason is in its output
        (self.directory / "bin/qore").unlink()
        self.env["PATH"] = str(self.directory / "bin")
        result = self.run_all(status=1)
        self.assertIn("FileNotFoundError", result.stdout)
        self.assertIn(f"-- {FIXTURES} test files, {FIXTURES} ran, {FIXTURES} failed", result.stdout)
        self.assertNotIn("passed", result.stdout)

    def test_invalid_markers(self):
        self.script("good", "echo ran > ran")
        for marker in (" exclusive", " exclusive -", " exclusive - ", "exclusive - why", " serial - why",
                       " exclusive - why\n# test-parallel: exclusive - again"):
            with self.subTest(marker=marker):
                self.script("marked", ":", marker)
                result = self.run_all(status=2)
                self.assertIn("test/marked.qtest: a marker must be", result.stderr)
        for memory in (" 0 - why", " 4000", " 4000 - ", " many - why", "4000 - why", " -1 - why",
                       " 4000 - why\n# test-memory: 5000 - again"):
            with self.subTest(memory=memory):
                self.script("marked", ":", memory=memory)
                self.assertIn("test/marked.qtest: a marker must be", self.run_all(status=2).stderr)
        self.assertFalse((self.directory / "ran").exists(), "no file runs")

    def test_missing_files(self):
        gone = sorted(run_tests.NO_CATALOGUE)[0]
        (self.directory / gone).unlink()
        self.assertIn(gone, self.run_all(status=2).stderr)
        for test in (self.directory / "test").iterdir():
            test.unlink()
        self.assertIn("no test/*.qtest file", self.run_all(status=2).stderr)
        for args in (("--jobs", "0"), ("--jobs", "many"), ("--time-limit", "0")):
            self.run_all(*args, status=2)

    def test_a_process_left_by_a_file_is_named_and_ended(self):
        # it has the output of its file open; the file fails or is killed, and the run goes on
        self.addCleanup(self.end_processes)
        os.mkfifo(self.directory / "held")
        held = os.open(self.directory / "held", os.O_RDONLY | os.O_NONBLOCK)
        self.addCleanup(os.close, held)
        # "e" leaves a process in a session of its own with a child, and "f" one that ends by itself
        for name, end in (("a", ":"), ("b", "exit 3"), ("c", "kill -9 $$"), ("d", "kill -9 0")):
            self.script(name, f"exec 9> held; sleep 1000 & echo $! >> children; echo {name} output; {end}")
        self.script("e", "exec 9> held; mkfifo ready; setsid sh -c 'echo $$ >> children; sleep 2000 & "
                         "echo $! >> children; echo ready > ready; wait' & read x < ready")
        self.script("f", "mkfifo go; { read x < go; exit 0; } & echo > go")
        self.script("later", "echo later output")
        result = self.run_all("--jobs", "4", status=1)
        self.assertTrue(result.stdout.endswith(
            "Tests that left processes running:\n  test/a.qtest\n  test/b.qtest\n  test/c.qtest\n"
            "  test/e.qtest\nFailed tests:\n  test/b.qtest\n  test/c.qtest\n  test/d.qtest\n"), result.stdout)
        # "d" ended its own child with itself, and nothing else
        self.assertIn("-- FAILED (signal 9): test/d.qtest, ", result.stdout)
        self.assertIn(f"a output\n{SUMMARY}\n-- passed: ", result.stdout)
        for name in ("b", "c", "d"):
            self.assertIn(f"{name} output\n-- FAILED ", result.stdout)
        for name in ("a", "b", "c"):
            self.assertRegex(result.stdout,
                             rf"-- left running by test/{name}\.qtest, ended now: process [0-9]+ \(sleep 1000\)\n")
        self.assertRegex(result.stdout, r"-- left running by test/e\.qtest, ended now: process [0-9]+ \(sh -c ")
        self.assertRegex(result.stdout, r"-- left running by test/e\.qtest, ended now: process [0-9]+ \(sleep 2000\)")
        self.assertIn(f"later output\n{SUMMARY}\n-- ", result.stdout)
        # the last writer has ended
        self.assertEqual(b"", self.read(held, None))

    def test_a_file_starts_with_the_default_actions_of_the_signals(self):
        # the state that the process of the file inherits, as grep inherits it from the shell
        self.script("state", "grep -E '^Sig(Blk|Ign):' /proc/self/status")
        self.script("default", "kill -INT $$; echo default goes on")
        # files that set the action themselves
        self.script("ignores", "trap '' INT; kill -INT $$; echo ignores goes on")
        self.script("handles", "trap 'echo handled' INT; kill -INT $$; echo handles goes on")
        # a shell starts a background command with SIGINT and SIGQUIT ignored, and nohup one with SIGHUP ignored; an
        # interactive shell ignores the signals of job control, and a program that it runs may pass that on
        job_control = (signal.SIGTSTP, signal.SIGTTIN, signal.SIGTTOU)
        for ignored in ((), (signal.SIGINT, signal.SIGQUIT), job_control,
                        (*run_tests.DEFAULT_SIGNALS, signal.SIGPIPE)):
            with self.subTest(ignored=ignored):
                output = self.run_all(status=1, ignored=ignored).stdout
                self.assertIn(f"SigBlk:\t{0:016x}\nSigIgn:\t{0:016x}\n{SUMMARY}\n-- passed: test/state.qtest, ",
                              output)
                self.assertIn(f"-- FAILED (signal {int(signal.SIGINT)}): test/default.qtest, ", output)
                self.assertNotIn("default goes on", output)
                self.assertIn(f"\nignores goes on\n{SUMMARY}\n-- passed: test/ignores.qtest, ", output)
                self.assertIn(f"\nhandled\nhandles goes on\n{SUMMARY}\n-- passed: test/handles.qtest, ", output)

    def test_time_limit(self):
        self.addCleanup(self.end_processes)
        os.mkfifo(self.directory / "never")
        # the first one prints something for the signal, as QUnit does, and its child is ended; the other one is
        # ended by the signal
        self.script("stuck", "trap 'echo the stacks; exit 0' USR1; echo begun; sleep 1000 & "
                             "echo $! >> children; wait")
        self.script("other", "echo other begun; read x < never")
        self.script("good", "echo ran > ran")
        result = self.run_all("--jobs", "4", "--time-limit", "1", status=1)
        self.assertRegex(result.stdout, r"begun\n\n=== the time limit of 1 s is over; processes of the file:\n"
                                        r"(===   process [0-9]+ \(.*\)\n){2}the stacks\n"
                                        r"-- FAILED \(time limit of 1 s\): test/stuck\.qtest, ")
        self.assertIn("-- FAILED (time limit of 1 s): test/other.qtest, ", result.stdout)
        self.assertIn("-- passed: test/good.qtest, ", result.stdout)
        self.assertNotIn("left running", result.stdout)

    def test_a_file_that_goes_on_after_the_signal_is_ended(self):
        # the time for the call stacks is made short here
        code = ("import importlib.util, json\n"
                f"spec = importlib.util.spec_from_file_location('run_tests', {str(RUNNER)!r})\n"
                "module = importlib.util.module_from_spec(spec)\nspec.loader.exec_module(module)\n"
                "module.STACK_TIME = 1\n"
                "print(json.dumps(module.Supervisor(1, ['sh', '-c', \"trap '' USR1; sleep 1000\"]).run()))\n")
        result = subprocess.run([sys.executable, "-I", "-B", "-c", code], capture_output=True, text=True,
                                timeout=TIMEOUT)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertEqual({"status": -signal.SIGKILL, "timeout": True, "left": []},
                         json.loads(result.stdout.splitlines()[-1]))

    def test_durations(self):
        self.script("a", ":")
        self.script("bad", "exit 1")
        written = self.directory / "durations.tsv"
        self.run_all("--write-durations", str(written), status=1)
        durations = run_tests.read_durations(written)
        # the time of a file that failed says nothing about it
        self.assertEqual(sorted({"test/a.qtest"} | run_tests.NO_CATALOGUE), sorted(durations))
        self.assertTrue(all(0 <= seconds < TIMEOUT for seconds in durations.values()))
        written.write_text("test/a.qtest\tlong\n")
        self.assertRaises(run_tests.UsageError, run_tests.read_durations, written)

    def test_termination_ends_the_files(self):
        self.check_end(signal.SIGTERM, 128 + signal.SIGTERM)

    def test_the_files_end_when_the_runner_is_killed(self):
        self.check_end(signal.SIGKILL, -signal.SIGKILL)

    def check_end(self, number, status):
        # the files and their children hold the write end of a FIFO: its reader gets the end when the last one ended
        self.addCleanup(self.end_processes)
        os.mkfifo(self.directory / "held")
        for name in ("a", "b"):
            self.script(name, "exec 9> held; sleep 1000 & echo $! >> children; echo ready >&9; wait")
        # this one waits for its turn: the time of the files "a" and "b" is not known either, and they come first
        self.script("c", "echo ran > ran")
        # opened for reading and writing first, so that the open does not wait for a file
        opened = os.open(self.directory / "held", os.O_RDWR)
        held = os.open(self.directory / "held", os.O_RDONLY)
        self.addCleanup(os.close, held)
        with subprocess.Popen([sys.executable, "-I", "-B", str(RUNNER), "--jobs", "2"], cwd=self.directory,
                              env=self.env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as process:
            try:
                self.read(held, b"ready\nready\n")
                os.close(opened)
                opened = None
                process.send_signal(number)
                self.assertEqual(b"", self.read(held, None))
                output = process.communicate(timeout=TIMEOUT)[0]
            finally:
                if opened is not None:
                    os.close(opened)
                process.terminate()
        self.assertEqual(status, process.returncode, output)
        self.assertFalse((self.directory / "ran").exists(), "no other file is started")

    def test_this_checkout(self):
        """The markers of this checkout are valid, and the list of durations names no file that is gone."""
        directory = os.getcwd()
        self.addCleanup(os.chdir, directory)
        os.chdir(ROOT)
        durations = run_tests.read_durations()
        tests = run_tests.find_tests(durations)
        paths = sorted(test.path for test in tests)
        self.assertEqual(sorted(f"test/{name}" for name in os.listdir("test") if name.endswith(".qtest")), paths)
        self.assertTrue(any(not test.exclusive for test in tests))
        self.assertEqual(set(), set(durations).difference(paths))


if __name__ == "__main__":
    unittest.main()
