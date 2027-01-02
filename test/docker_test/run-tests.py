#!/usr/bin/env python3
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
"""Run every test/*.qtest file of this checkout, some of them at the same time, and report the ones that failed.

usage: run-tests.py [--jobs N|auto] [--time-limit SECONDS] [--write-durations FILE] [RUNNER...]

RUNNER, if given, prefixes each command, for example "gosu qore:qore". The output of a file is printed whole when the
file has ended, so that the output of two files is never mixed; a line is printed when a file starts, so that the log
names the files that run when a job is stopped at its time limit.

A new file runs beside others without being listed anywhere. What a file needs is said in the file, with the reason, on
a line of its own at the start of a line. A file that cannot run beside others uses the form of Qore's run_tests.sh:

    # test-parallel: exclusive - <why>

These files run first, one at a time: files that check how long something takes, and those that need more than half of
a job's memory. Another file whose processes need more than DEFAULT_MEMORY together says how much:

    # test-memory: <MiB> - <why>

Files that run at the same time must not share anything: listen on port 0, write below TMPDIR, which is a directory of
its own for each file and is removed after it, and use an address that refuses connections only if nobody else can
listen there.

"auto", the default, runs one file for each two CPUs that the job may use, at most MAX_JOBS. A file starts only when the
memory of the files that run and its own fit into the memory that the job may use. The CPUs and the memory are those of
the job's control group; the machine has more of both. Without a limit there the job shares the machine with others: it
then runs at most MAX_JOBS files in at most UNLIMITED_MEMORY. Files with a test-memory line start first, as they fit
worst later; then the longest files, by test-durations.tsv.

A file that runs longer than the time limit fails: the call stacks of its threads are printed and its processes are
ended. Processes that a file leaves running are named in the log and ended.

A file starts with the default actions of the signals, also if this script was started with a signal ignored, as a
background command of a shell is with SIGINT.

A CI job has a time limit too. The run ends RESERVED_TIME before it: the files that run are ended and fail, and the ones
that did not run are named. Without a CI job the run ends after RUN_TIME. GitHub Actions does not tell a job its time
limit: the run ends after GITHUB_RUN_TIME there, which is less than timeout-minutes of the job in the workflow.

The files that took the longest are named at the end.

Every file is a QUnit test: it passes only if it ends with the exit status 0 and its output has QUnit's summary of a
complete run ("Ran 3 test cases, 2 succeeded, 1 skipped (9 assertions)"), without failed test cases or errors. A file
that ends with 0 without the summary fails, and so does one whose summary is incomplete or has no test case; one whose
test cases are all skipped passes.

The exit status is 0 if every file ran and passed, 1 if a file failed or did not run, and 2 if the files could not be
run.
"""

import argparse
import ctypes
from datetime import datetime
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time


# These fixtures register their own local apps; do not preload the live catalog.  A file belongs here only if it gives
# the same number of cases and assertions without the live catalog, and if none of its cases is about the live apps,
# such as the initialization of every registered app by the first call of a tenant
NO_CATALOGUE = frozenset((
    "test/hubspot-oauth.qtest", "test/shopify-oauth.qtest", "test/log-values.qtest",
    "test/app-connection-options.qtest", "test/ts-app-initialization.qtest", "test/request-options.qtest",
    "test/ts-post-auth-options.qtest", "test/ts-schema-type-build.qtest", "test/ts-schema-sandbox-first.qtest",
    "test/connection-client-rules.qtest", "test/connection-update-option.qtest",
    "test/dynamic-type-functions.qtest", "test/sandboxed-copy-logger.qtest", "test/search-app-error-code.qtest",
    "test/shared-provider-types.qtest", "test/tenant-action-runner.qtest", "test/tenant-call-places.qtest",
    "test/tenant-compressed-responses.qtest", "test/tenant-connection-direct.qtest",
    "test/tenant-converter-access.qtest", "test/tenant-host-scope.qtest",
    "test/tenant-override-options.qtest", "test/tenant-plain-data-args.qtest", "test/tenant-redirects.qtest",
    "test/tenant-request-callers.qtest", "test/tenant-response-limit.qtest", "test/tenant-response-stream.qtest",
    "test/tenant-socket-requests.qtest", "test/ts-event-checkpoint-proxy.qtest",
    "test/ts-proxy-thread-control.qtest", "test/ts-proxy-unanswered.qtest",
    "test/typescript-secret-url-path.qtest", "test/value-list-owner.qtest",
))
CATALOGUE_VARIABLES = ("QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT", "QORE_TYPESCRIPT_ACTION_SCRIPTS",
                       "QORE_TYPESCRIPT_ACTION_TEST_SCRIPTS")
# QUnit's summary of a file, the line that Test::printPlaintextSummary() prints after the last test case; QUnit leaves
# out each count that is 0
SUMMARY = re.compile(rb"Ran (?P<cases>[0-9]+) test cases?(?:, (?P<succeeded>[0-9]+) succeeded)?"
                     rb"(?:, (?P<failed>[0-9]+) failed)?(?:, (?P<errors>[0-9]+) errors?)?"
                     rb"(?:, (?P<skipped>[0-9]+) skipped)?"
                     rb" \([0-9]+ assertions?(?:, [0-9]+ succeeded)?(?:, [0-9]+ skipped)?\)\n")
MARKER = re.compile(rb"^# test-(parallel|memory):(.*)$", re.MULTILINE)
EXCLUSIVE = re.compile(rb" exclusive - \S.*")
MEMORY = re.compile(rb" ([1-9][0-9]*) - \S.*")

# where the limits of the job are read
CGROUP = Path("/sys/fs/cgroup")
MEMINFO = Path("/proc/meminfo")
# the memory limit in the second and in the first version of control groups
MEMORY_LIMITS = ("memory.max", "memory/memory.limit_in_bytes")

DURATIONS = Path(__file__).with_name("test-durations.tsv")
# the duration in seconds of a file that is not in the list
UNKNOWN_DURATION = 60.0

# MiB: what the processes of a file need together if the file does not say it
DEFAULT_MEMORY = 3072
# MiB: what is left for everything else in the job
RESERVED_MEMORY = 1024
# MiB: what a job uses if it has no limit
UNLIMITED_MEMORY = 16384
MAX_JOBS = 5
CPUS_PER_JOB = 2

# seconds
TIME_LIMIT = 1800
# the longest time that a file which reached the time limit gets to print the call stacks of its threads
STACK_TIME = 10
# the longest time that the processes of a file get to end after it
LEFT_TIME = 5
# what is left of the job's time after the run
RESERVED_TIME = 600
# the time of a run outside a CI job
RUN_TIME = 7200
# the time of a run in a job of GitHub Actions; less than timeout-minutes of the job in pull_request.yml
GITHUB_RUN_TIME = 14400
# the number of the longest files that are named at the end of a run
LONGEST_FILES = 10

PR_SET_PDEATHSIG = 1
PR_SET_CHILD_SUBREAPER = 36
# the signals that each file starts with the default action of (see start_file())
DEFAULT_SIGNALS = (signal.SIGHUP, signal.SIGINT, signal.SIGQUIT, signal.SIGTERM, signal.SIGUSR2, signal.SIGTSTP,
                   signal.SIGTTIN, signal.SIGTTOU)


class UsageError(Exception):
    """The files cannot be run as they are."""


class Test:
    """A file and what it says about itself."""

    def __init__(self, path, durations):
        self.path = path
        self.exclusive = False
        self.memory = DEFAULT_MEMORY
        self.duration = durations.get(path, UNKNOWN_DURATION)
        seen = set()
        for kind, value in MARKER.findall(Path(path).read_bytes()):
            match = (EXCLUSIVE if kind == b"parallel" else MEMORY).fullmatch(value)
            if not match or kind in seen:
                raise UsageError(f"{path}: a marker must be one line '# test-parallel: exclusive - <why>' or "
                                 "'# test-memory: <MiB> - <why>'")
            seen.add(kind)
            if kind == b"parallel":
                self.exclusive = True
            else:
                self.memory = int(match[1])


def read_durations(path=DURATIONS):
    """Return the seconds that each file took in a CI job."""
    durations = {}
    for line in path.read_text().splitlines():
        if line and not line.startswith("#"):
            test, _, seconds = line.partition("\t")
            try:
                durations[test] = float(seconds)
            except ValueError:
                raise UsageError(f"{path}: not a file and its seconds: {line!r}") from None
    return durations


def find_tests(durations):
    """Return the files in the order in which they start: alone, with much memory, longest first."""
    paths = sorted(str(path) for path in Path("test").glob("*.qtest"))
    if not paths:
        raise UsageError("no test/*.qtest file in the current directory")
    missing = NO_CATALOGUE.difference(paths)
    if missing:
        raise UsageError(f"files without the live catalog do not exist: {', '.join(sorted(missing))}")
    return sorted((Test(path, durations) for path in paths),
                  key=lambda test: (not test.exclusive, test.memory <= DEFAULT_MEMORY, -test.duration))


def read_words(path):
    try:
        return path.read_text().split()
    except OSError:
        return []


def memory_limit_text(cgroup):
    """Return the memory limit of the job as its control group has it, with the file that it is read from."""
    for name in MEMORY_LIMITS:
        if words := read_words(cgroup / name):
            return f"{cgroup / name}: {' '.join(words)}"
    return f"{cgroup / MEMORY_LIMITS[0]}: cannot be read"


def job_cpus(cgroup, online):
    """Return the CPUs that the job may use, and whether that is a limit of its control group (else all online)."""
    words = read_words(cgroup / "cpu.max")
    if not words:
        words = read_words(cgroup / "cpu/cpu.cfs_quota_us") + read_words(cgroup / "cpu/cpu.cfs_period_us")
    # no limit is "max" or -1
    if len(words) == 2 and words[0].isdigit() and words[1].isdigit() and int(words[1]):
        return min(online, max(1, -(-int(words[0]) // int(words[1])))), True
    return online, False


def job_memory(cgroup, meminfo):
    """Return the MiB that the job may use, and whether that is a limit of its control group.

    It is never more than what the machine has available now.
    """
    available = UNLIMITED_MEMORY
    for line in meminfo.read_text().splitlines():
        if line.startswith("MemAvailable:"):
            available = int(line.split()[1]) // 1024
    words = read_words(cgroup / MEMORY_LIMITS[0]) or read_words(cgroup / MEMORY_LIMITS[1])
    # no limit is "max", or for the first version of control groups a number that no machine has
    if words and words[0].isdigit() and int(words[0]) < 1 << 60:
        return min(int(words[0]) >> 20, available), True
    return min(UNLIMITED_MEMORY, available), False


def job_count(value, cpus):
    return max(1, min(MAX_JOBS, cpus // CPUS_PER_JOB)) if value == "auto" else int(value)


def run_time(environ, now):
    """Return the seconds until the end of the run: before the time limit of the CI job, or the time for a run if the
    job does not tell its limit or there is no job.
    """
    started, limit = environ.get("CI_JOB_STARTED_AT"), environ.get("CI_JOB_TIMEOUT")
    if not started or not limit:
        return GITHUB_RUN_TIME if environ.get("GITHUB_ACTIONS") == "true" else RUN_TIME
    try:
        end = datetime.fromisoformat(started.replace("Z", "+00:00")).timestamp() + int(limit)
    except ValueError as error:
        raise UsageError(f"the start or the time limit of the CI job: {error}") from None
    return max(0, end - RESERVED_TIME - now)


def read_summary(output):
    """Return the counts of QUnit's last summary in the output of a file, or None if there is no complete one."""
    output.seek(0)
    last = None
    for line in output:
        if summary := SUMMARY.fullmatch(line):
            last = summary
    return last and {name: int(count or 0) for name, count in last.groupdict().items()}


def check_summary(summary):
    """Return why a file that ended with the exit status 0 did not pass, or None if it passed."""
    if summary is None:
        return "exit status 0 without QUnit's summary: it did not run to its end"
    if not summary["cases"]:
        return "exit status 0, but it ran no test case"
    if summary["failed"] or summary["errors"]:
        return (f"exit status 0, but its summary has {summary['failed']} failed test cases and "
                f"{summary['errors']} errors")
    return None


class TestRun:
    def __init__(self, runner, jobs, memory, time_limit):
        self.runner = runner
        self.jobs = jobs
        self.memory = memory
        self.time_limit = time_limit
        self.output_lock = threading.Lock()
        # protects the members below; notified when a file has ended
        self.changed = threading.Condition()
        self.waiting = []
        self.running = {}
        self.stopped = False
        self.out_of_time = False
        self.errors = []
        self.failed = []
        self.left = []
        self.skipped = {}
        self.durations = {}

    def say(self, text, output=None):
        """Print a line and, before it, the output of a file: nothing else is printed between them."""
        with self.output_lock:
            if output is not None:
                output.seek(0)
                for block in iter(lambda: output.read(1 << 20), b""):
                    sys.stdout.buffer.write(block)
            sys.stdout.buffer.write(f"-- {text}\n".encode(errors="replace"))
            sys.stdout.buffer.flush()

    def fits(self, test):
        """Return whether a file can start beside the ones that run."""
        if not self.running:
            return True
        return not test.exclusive and not any(other.exclusive for other in self.running) \
            and test.memory + sum(other.memory for other in self.running) <= self.memory

    def next_test(self):
        """Return the first waiting file that can start, when there is one, and None at the end."""
        with self.changed:
            while self.waiting and not self.stopped:
                for test in self.waiting:
                    if self.fits(test):
                        self.waiting.remove(test)
                        # its process is not started yet
                        self.running[test] = None
                        return test
                    if test.exclusive:
                        # the files after it start after it
                        break
                self.changed.wait()
            return None

    def command(self, test):
        command = list(self.runner)
        if test.path in NO_CATALOGUE:
            command += ["env"] + [word for name in CATALOGUE_VARIABLES for word in ("-u", name)]
        return command + ["qore", "--enable-debug", test.path, "-vv"]

    def run(self, test):
        """Run a file through a process of this script that watches it (see supervise())."""
        with tempfile.TemporaryFile() as output, tempfile.TemporaryFile() as report, \
                tempfile.TemporaryDirectory(prefix="v8t-", ignore_cleanup_errors=True) as directory:
            # the runner's prefix can change the user
            os.chmod(directory, 0o1777)
            self.say(f"started: {test.path}")
            begun = time.monotonic()
            command = [sys.executable, "-I", "-B", __file__, "--supervise", str(report.fileno()),
                       str(self.time_limit), *self.command(test)]
            with self.changed:
                # started under the lock: stop() ends every process that was started, and none is started afterwards
                if self.stopped:
                    return
                process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT,
                                           start_new_session=True, pass_fds=(report.fileno(),),
                                           env=dict(os.environ, TMPDIR=directory))
                self.running[test] = process
            # wait without reaping: stop() may only signal a process that still has its ID
            os.waitid(os.P_PID, process.pid, os.WEXITED | os.WNOWAIT)
            with self.changed:
                self.running[test] = None
                status = process.wait()
            seconds = time.monotonic() - begun
            summary = read_summary(output)
            report.seek(0)
            result = json.loads(report.read() or b"null")
            if result is None:
                failure = "ended at the end of the time of the run" if self.out_of_time \
                    else f"its supervisor ended with {describe(status)}"
                left = []
            else:
                failure = f"time limit of {self.time_limit} s" if result["timeout"] \
                    else describe(result["status"]) if result["status"] else check_summary(summary)
                left = result["left"]
            self.say(f"{f'FAILED ({failure})' if failure else 'passed'}: {test.path}, {seconds:.1f} s", output)
            for process in left:
                self.say(f"left running by {test.path}, ended now: {process}")
            with self.changed:
                self.durations[test.path] = seconds
                if summary and summary["skipped"]:
                    self.skipped[test.path] = summary["skipped"]
                if failure:
                    self.failed.append(test.path)
                if left:
                    self.left.append(test.path)

    def work(self):
        """Run files until none is waiting; an error of the runner itself ends the run."""
        try:
            while (test := self.next_test()) is not None:
                try:
                    self.run(test)
                finally:
                    with self.changed:
                        del self.running[test]
                        self.changed.notify_all()
        except BaseException as error:
            with self.changed:
                self.errors.append(error)
            self.stop()

    def run_all(self, tests, seconds):
        """Run the files; end the run after the given time."""
        end = time.monotonic() + seconds
        self.waiting = list(tests)
        threads = [threading.Thread(target=self.work) for _ in range(self.jobs)]
        started = []
        try:
            for thread in threads:
                thread.start()
                started.append(thread)
            for thread in started:
                thread.join(max(0, end - time.monotonic()))
                if thread.is_alive() and not self.out_of_time:
                    self.out_of_time = True
                    self.stop()
                thread.join()
        except BaseException:
            self.stop()
            for thread in started:
                thread.join()
            raise
        if self.errors:
            raise self.errors[0]

    def stop(self):
        """End the files that run and start no other."""
        with self.changed:
            self.stopped = True
            for process in self.running.values():
                if process is not None:
                    # the supervisor ends every process of its file
                    process.terminate()
            self.changed.notify_all()


def describe(status):
    return f"signal {-status}" if status < 0 else f"exit status {status}"


def process_children():
    """Return the IDs of the children of each process."""
    children = {}
    for entry in os.listdir("/proc"):
        if entry.isdigit():
            try:
                stat = Path("/proc", entry, "stat").read_text(errors="replace")
            except OSError:
                # it has ended
                continue
            # the name in parentheses can contain anything; the state and the parent follow it
            state, parent = stat.rpartition(")")[2].split()[:2]
            if state != "Z":
                children.setdefault(int(parent), []).append(int(entry))
    return children


def descendants(children, pid):
    for child in children.get(pid, ()):
        yield child
        yield from descendants(children, child)


def start_file():
    """Set up the process of a file, before its program is started.

    A process inherits which signals are ignored, and a shell starts a background command with SIGINT and SIGQUIT
    ignored; a file gets the default actions however this script was started. subprocess restores that of SIGPIPE.
    """
    for number in DEFAULT_SIGNALS:
        signal.signal(number, signal.SIG_DFL)
    signal.pthread_sigmask(signal.SIG_SETMASK, ())


def process_name(pid):
    try:
        command = Path(f"/proc/{pid}/cmdline").read_bytes().replace(b"\0", b" ").decode(errors="replace").strip()
    except OSError:
        command = ""
    return f"process {pid} ({command[:200] or 'no command line'})"


class Supervisor:
    """Runs one file, and finds and ends every process that the file started.

    A process whose parent has ended becomes a child of this process, also if it leads a session of its own, so no
    process of the file is lost and none of another file is taken for one of this file.
    """

    SIGNALS = frozenset((signal.SIGCHLD, signal.SIGTERM))

    def __init__(self, time_limit, command):
        self.time_limit = time_limit
        self.command = command
        self.pid = None
        self.status = None

    def reap(self):
        """Reap the children that have ended; return whether there are others."""
        while True:
            try:
                pid, status = os.waitpid(-1, os.WNOHANG)
            except ChildProcessError:
                return False
            if not pid:
                return True
            if pid == self.pid:
                self.status = os.waitstatus_to_exitcode(status)

    def wait(self, done, seconds):
        """Wait until the function returns True after a child has ended; return whether it did in the given time."""
        end = time.monotonic() + seconds
        while not done():
            left = end - time.monotonic()
            received = signal.sigtimedwait(self.SIGNALS, left) if left > 0 else None
            if received is None:
                return False
            if received.si_signo == signal.SIGTERM:
                raise SystemExit(128 + signal.SIGTERM)
        return True

    def has_ended(self):
        self.reap()
        return self.status is not None

    def end_all(self):
        """End every process that is left; the children of an ended process become children of this one."""
        while self.reap():
            for child in process_children().get(os.getpid(), ()):
                os.kill(child, signal.SIGKILL)
            # one of them ends now; it is reaped above
            os.waitid(os.P_ALL, 0, os.WEXITED | os.WNOWAIT)

    def run(self):
        """Run the file; return its status, whether it reached the time limit and the processes that it left."""
        libc = ctypes.CDLL(None, use_errno=True)
        # the second one: this process gets SIGTERM if the runner is killed; the thread that started it waits for it
        for option, value in ((PR_SET_CHILD_SUBREAPER, 1), (PR_SET_PDEATHSIG, int(signal.SIGTERM))):
            if libc.prctl(option, value, 0, 0, 0):
                raise OSError(ctypes.get_errno(), f"prctl({option})")
        signal.pthread_sigmask(signal.SIG_BLOCK, self.SIGNALS)
        try:
            # in a session of its own, so that a file that signals its process group does not reach this process
            process = subprocess.Popen(self.command, start_new_session=True, preexec_fn=start_file)
            self.pid = process.pid
            timeout = not self.wait(self.has_ended, self.time_limit)
            if timeout:
                print(f"\n=== the time limit of {self.time_limit} s is over; processes of the file:", flush=True)
                for pid in descendants(process_children(), os.getpid()):
                    print(f"===   {process_name(pid)}", flush=True)
                # QUnit prints the call stacks of all threads for this signal; the file goes on afterwards
                os.kill(self.pid, signal.SIGUSR1)
                self.wait(self.has_ended, STACK_TIME)
                left = []
            else:
                self.wait(lambda: not self.reap(), LEFT_TIME)
                left = [process_name(pid) for pid in descendants(process_children(), os.getpid())]
            self.end_all()
            # reaped here and not by the object
            process.returncode = self.status
            return {"status": self.status, "timeout": timeout, "left": left}
        finally:
            self.end_all()


def supervise(report, time_limit, *command):
    result = Supervisor(int(time_limit), command).run()
    with os.fdopen(int(report), "w") as output:
        json.dump(result, output)
    return 0


def stop_on_signal(number, frame):
    # once: the files are ended now
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    raise SystemExit(128 + number)


def jobs_argument(value):
    if value != "auto" and (not value.isdigit() or not int(value)):
        raise argparse.ArgumentTypeError("must be a number of at least 1 or 'auto'")
    return value


def seconds_argument(value):
    if not value.isdigit() or not int(value):
        raise argparse.ArgumentTypeError("must be a number of at least 1")
    return int(value)


def print_list(title, lines):
    if lines:
        print(title)
        for line in sorted(lines):
            print(f"  {line}")


def longest_files(durations):
    """Return the lines that name the files that took the longest, longest first."""
    order = sorted(durations.items(), key=lambda item: (-item[1], item[0]))
    return [f"  {test}: {taken:.0f} s" for test, taken in order[:LONGEST_FILES]]


def write_durations(path, durations):
    path.write_text("# seconds of each test file in a CI job; written by run-tests.py --write-durations\n"
                    + "".join(f"{test}\t{seconds:.1f}\n" for test, seconds in sorted(durations.items())))


def main():
    parser = argparse.ArgumentParser(description="run every test/*.qtest file")
    parser.add_argument("--jobs", type=jobs_argument, default="auto",
                        help="the files that run at the same time (default: auto, from the CPUs of the job)")
    parser.add_argument("--time-limit", type=seconds_argument, default=TIME_LIMIT, metavar="SECONDS",
                        help=f"the time limit of each file (default: {TIME_LIMIT})")
    parser.add_argument("--write-durations", type=Path, metavar="FILE",
                        help="write the seconds that each passed file took, in the form of test-durations.tsv")
    parser.add_argument("runner", nargs=argparse.REMAINDER, help="the prefix of each command")
    args = parser.parse_args()
    try:
        if args.runner and not shutil.which(args.runner[0]):
            raise UsageError(f"{args.runner[0]}: no such program")
        tests = find_tests(read_durations())
        cpus, cpu_limit = job_cpus(CGROUP, len(os.sched_getaffinity(0)))
        memory, memory_limit = job_memory(CGROUP, MEMINFO)
        seconds = run_time(os.environ, time.time())
    except UsageError as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 2
    signal.signal(signal.SIGTERM, stop_on_signal)
    begun = time.monotonic()
    run = TestRun(args.runner, job_count(args.jobs, cpus), max(0, memory - RESERVED_MEMORY), args.time_limit)
    run.say(f"the memory limit of the job: {memory_limit_text(CGROUP)}")
    run.say(f"{len(tests)} test files, at most {run.jobs} at a time in {run.memory} MiB "
            f"(CPUs: {cpus}, {'the limit of the job' if cpu_limit else 'no limit for the job'}; "
            f"memory: {memory} MiB, {'by the limit of the job' if memory_limit else 'no limit for the job'}), "
            f"for at most {seconds / 60:.0f} minutes")
    run.run_all(tests, seconds)
    peak = read_words(CGROUP / "memory.peak")
    if peak and peak[0].isdigit():
        run.say(f"the job's highest use of memory until now: {int(peak[0]) >> 20} MiB")
    if args.write_durations:
        write_durations(args.write_durations, {test: seconds for test, seconds in run.durations.items()
                                               if test not in run.failed})
    missing = [test.path for test in tests if test.path not in run.durations]
    run.say(f"{len(tests)} test files, {len(run.durations)} ran, {len(run.failed)} failed, "
            f"{time.monotonic() - begun:.0f} s")
    if run.out_of_time:
        print(f"The time of the run is over: {seconds / 60:.0f} minutes")
    if run.durations:
        print("\n".join(["Tests that took the longest:"] + longest_files(run.durations)))
    print_list("Tests with skipped test cases:", [f"{test}: {count}" for test, count in run.skipped.items()])
    print_list("Tests that left processes running:", run.left)
    print_list("Tests that did not run:", missing)
    print_list("Failed tests:", run.failed)
    return 1 if run.failed or missing else 0


if __name__ == "__main__":
    sys.exit(supervise(*sys.argv[2:]) if sys.argv[1:2] == ["--supervise"] else main())
