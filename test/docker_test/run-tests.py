#!/usr/bin/env python3
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
"""Run every test/*.qtest file of this checkout, some of them at the same time, and report the ones that failed.

usage: run-tests.py [--jobs N] [RUNNER...]

RUNNER, if given, prefixes each command, for example "gosu qore:qore". The output of a file is printed whole when the
file has ended, so that the output of two files is never mixed; a line is printed when a file starts, so that the log
names the files that run when a job is stopped at its time limit.

A new file runs beside others without being listed anywhere. A file that cannot run beside others says so, with the
reason, on a line of its own at the start of a line, in the form that Qore's run_tests.sh uses:

    # test-parallel: exclusive - <why>

These files run after the others, one at a time. Files that run at the same time must not share anything: listen on
port 0, write to a directory of their own, and use an address that refuses connections only if nobody else can listen
there.

The exit status is 0 if every file passed, 1 if a file failed, and 2 if the files could not be run.
"""

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import tempfile
import threading
import time


# These fixtures register their own local apps; do not preload the live catalog.
NO_CATALOGUE = frozenset((
    "test/hubspot-oauth.qtest", "test/shopify-oauth.qtest", "test/log-values.qtest",
    "test/app-connection-options.qtest", "test/ts-app-initialization.qtest", "test/request-options.qtest",
    "test/ts-post-auth-options.qtest", "test/ts-schema-type-build.qtest", "test/ts-schema-sandbox-first.qtest",
))
CATALOGUE_VARIABLES = ("QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT", "QORE_TYPESCRIPT_ACTION_SCRIPTS",
                       "QORE_TYPESCRIPT_ACTION_TEST_SCRIPTS")
MARKER = re.compile(rb"^# test-parallel:(.*)$", re.MULTILINE)
EXCLUSIVE = re.compile(rb" exclusive - \S.*")


class UsageError(Exception):
    """The files cannot be run as they are."""


def is_exclusive(path):
    markers = MARKER.findall(Path(path).read_bytes())
    if not markers:
        return False
    if len(markers) > 1 or not EXCLUSIVE.fullmatch(markers[0]):
        raise UsageError(f"{path}: the marker must be one line '# test-parallel: exclusive - <why>'")
    return True


def find_tests():
    """Return the files that run beside others and the files that run alone."""
    tests = sorted(str(path) for path in Path("test").glob("*.qtest"))
    if not tests:
        raise UsageError("no test/*.qtest file in the current directory")
    missing = NO_CATALOGUE.difference(tests)
    if missing:
        raise UsageError(f"files without the live catalog do not exist: {', '.join(sorted(missing))}")
    exclusive = [test for test in tests if is_exclusive(test)]
    return [test for test in tests if test not in exclusive], exclusive


class TestRun:
    def __init__(self, runner):
        self.runner = runner
        self.lock = threading.Lock()
        self.processes = set()
        self.stopped = False

    def say(self, text, output=None):
        """Print a line and, before it, the output of a file: nothing else is printed between them."""
        with self.lock:
            if output is not None:
                output.seek(0)
                for block in iter(lambda: output.read(1 << 20), b""):
                    sys.stdout.buffer.write(block)
            sys.stdout.buffer.write(f"-- {text}\n".encode())
            sys.stdout.buffer.flush()

    def start(self, command, output):
        # started under the lock: stop() ends every process that was started, and none is started afterwards
        with self.lock:
            if self.stopped:
                return None
            process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=output,
                                       stderr=subprocess.STDOUT, start_new_session=True)
            self.processes.add(process)
            return process

    def run(self, test):
        """Run a file; return whether it passed."""
        command = list(self.runner)
        if test in NO_CATALOGUE:
            command += ["env"] + [word for name in CATALOGUE_VARIABLES for word in ("-u", name)]
        command += ["qore", "--enable-debug", test, "-vv"]
        with tempfile.TemporaryFile() as output:
            self.say(f"started: {test}")
            begun = time.monotonic()
            process = self.start(command, output)
            if process is None:
                return False
            # wait without reaping: stop() may only signal the process group of a process that still has its ID
            os.waitid(os.P_PID, process.pid, os.WEXITED | os.WNOWAIT)
            with self.lock:
                self.processes.discard(process)
                status = process.wait()
            result = "passed" if status == 0 else f"FAILED ({describe(status)})"
            self.say(f"{result}: {test}, {time.monotonic() - begun:.1f} s", output)
            return status == 0

    def stop(self):
        """End the files that run and start no other."""
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        with self.lock:
            self.stopped = True
            for process in self.processes:
                # each file leads a process group of its own
                os.killpg(process.pid, signal.SIGKILL)


def describe(status):
    return f"signal {-status}" if status < 0 else f"exit status {status}"


def run_all(run, tests, jobs):
    """Run the files, as many at a time as given; return the ones that failed."""
    failed = []
    with ThreadPoolExecutor(max_workers=jobs) as pool:
        futures = {pool.submit(run.run, test): test for test in tests}
        try:
            for future in as_completed(futures):
                if not future.result():
                    failed.append(futures[future])
        except BaseException:
            run.stop()
            raise
    return failed


def stop_on_signal(number, frame):
    raise SystemExit(128 + number)


def main():
    parser = argparse.ArgumentParser(description="run every test/*.qtest file")
    parser.add_argument("--jobs", type=int, default=2, help="the files that run at the same time (default: 2)")
    parser.add_argument("runner", nargs=argparse.REMAINDER, help="the prefix of each command")
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error("--jobs must be at least 1")
    try:
        parallel, exclusive = find_tests()
    except UsageError as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 2
    signal.signal(signal.SIGTERM, stop_on_signal)
    begun = time.monotonic()
    run = TestRun(args.runner)
    failed = run_all(run, parallel, args.jobs) + run_all(run, exclusive, 1)
    count = len(parallel) + len(exclusive)
    run.say(f"{count} test files, {len(failed)} failed, {time.monotonic() - begun:.0f} s")
    if failed:
        print("Failed tests:")
        for test in sorted(failed):
            print(f"  {test}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
