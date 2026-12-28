#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
#
# A host of the TypeScript action process server for ts-server-end.qtest: runs the steps given as its arguments in
# their order, and tells the test what it does on its standard output, one line at a time, each with the prefix
# "host: "
#   app             loads the test's app
#   fifo=<path>     the FIFO that the children started from now on keep open (TS_PROXY_TEST_LIFETIME_FIFO)
#   handler=<sig>   sets a handler for the signal, which counts its calls
#   start           starts the server
#   start-held=<ready>,<release>
#                   starts the server in a thread, with its child held before it connects (it tells <ready>, and
#                   connects when <release> is written), and goes on when the child is held; prints
#                   "start held, limit <n> s" with the limit that the module has for a start
#   call-held=<ready>,<release>
#                   as start-held, but the server starts on demand, for a call of the app's action "pid" in the thread;
#                   prints "held call: pid <n>" or the error
#   end-held        holds the module's exit hook, once it has released the callers that wait for a start of the server,
#                   until the thread of the start that was under way has shut its server down
#   overtaken=<who> sets the server to start on demand and makes a call that starts it in a thread; the module's thread
#                   of the start is held before it takes the lock of the server, until the module's exit hook has run,
#                   and then the caller is held until the start has ended with its error; prints "start begun" when the
#                   start is held, and "overtaken: <err>: <desc>" with the error of the caller.  The callers:
#                   - start: starts the server with startServer()
#                   - call: calls the app's action "pid"
#                   - sandboxed: sandboxed code of the main system calls the action
#   failed          as overtaken=start, but the start is not held and fails, as no ts-proxy is found; the caller is held
#                   until the module's exit hook has run; prints "start ended" when the start has failed, and
#                   "failed: <err>"
#   ready           prints "ready" and waits for a line on its standard input
#   signal          waits for a signal to the handler and prints it
#   stop            shuts the server down
#   run=<ms>,<fifo> runs the app's action in a thread for <ms> milliseconds, and goes on when it runs in the child
#   event           starts the app's event in a thread, and goes on when its first event has arrived
#   pid             prints the PID of the host
#   on-demand       sets the server to start on demand
#   call            calls the app's action "pid", and prints the PID that it returns
#   late=<kind>     starts a thread that waits until the program has ended and the process server has been shut
#                   down (TsServerEndHook), then calls the app's action "pid" (call), searches its table (search) or
#                   starts its event (event), and prints the PID that it got or the error, as "late <kind>: ..."; or
#                   stops the event that the step "event" started (stop), and prints "late stop: stopped"
#   observer=<what> starts the app's event in a thread with an observer that, once its first event has arrived, waits
#                   until a proxy of the server is being deleted (JavaScriptProgramProxy::setTestClosingHook()), then,
#                   in the thread that gives it the event:
#                   - call: calls the app's action "pid" and prints "observer call: pid <n>" or the error
#                   - start: starts the server and prints "observer start: <result>" or the error
#                   - stop: shuts the server down in another thread, which prints "second stop: returned" when its
#                     call returns, waits until that call waits for the deletion of the server
#                     (TypeScriptActionInterface::setTestServerShutdownWaitHook()), and prints "observer stop: waits"
#                   - hold: tells the step "stop-bg" that the deletion has started, waits until a call of
#                     shutdownServer() waits for it, and prints "observer hold: waits"
#                   - release: tells the step "stop-bg" that the deletion has started, waits until the step
#                     "cancel-bg" releases it, and prints "observer release: released"
#                   the step goes on when the first event has arrived
#   stop-bg         shuts the server down in a thread, which prints "background stop: returned" (or the error) when its
#                   call returns, and goes on when an observer (observer=hold or release) is in the deletion of the
#                   server
#   cancel-bg       cancels the thread of the step "stop-bg", prints "background stop cancelled", releases the observer
#                   (observer=release), and prints the result of the thread's call when the thread has ended: whether
#                   the cancellation was still pending when the call returned, and what the thread's next cancellation
#                   check point (a lock) raised
#   fork-start=<dir>
#                   as fork, but the child starts the server (its own) and prints "fork child started <result>" before
#                   it ends
#   cancel-main     another thread cancels the main thread, which waits for it on a Queue; the main thread then ends
#                   with the cancellation pending, without a further cancellation check point; a write to its output
#                   is one, so its lines go through a thread of their own from then on, also those of the test's exit
#                   hook (see TsServerEndHook): "main cancelled: <err>", "main cancel pending <bool>", "handler calls
#                   <n>", "end", "hook" and "hook: cancellation pending <bool>"
#   fork-start-cancel=<dir>
#                   as fork-start, and then the child's main thread is cancelled as with cancel-main; its lines then
#                   are "fork child cancelled: <err>", "fork child cancel pending <bool>", "fork child end", "hook" and
#                   "hook: cancellation pending <bool>"
#   fork-start-held=<dir>,<ready FIFO>,<release FIFO>
#                   as fork, but a thread of the child starts the server (its own), held as with start-held; the child
#                   prints "fork child start held, limit <n> s" (the module's limit for a start) when the start is
#                   under way, and its main thread then ends while the start is held; the thread prints
#                   "fork child started <result>" when its start returns
#   destructor-error
#                   makes the deletion of the first proxy that is deleted from now on raise an error (debug hook)
#   fork=<dir>      creates a child process with fork(), which prints "fork child <pid>" and ends normally, printing
#                   "fork child end" before its exit hooks run; a FIFO in the directory is open for writing in the
#                   child only, and the host goes on when the child has ended (the FIFO's data has ended), printing
#                   "fork child ended"
#   rc=<n>          sets the exit status of the program
#   exit=<n>        ends the process with exit()
# At its end it prints the number of calls of its handlers, and "end"

%modern
%append-module-path "${SCRIPT_DIR}"
# first: its exit hook runs after the hook of TypeScriptActionInterface, which shuts the server down
%requires TsServerEndHook
%requires TypeScriptActionInterface
%requires DataProvider
%requires ConnectionProvider
%requires v8

const Guard = 2m;
const App = "server-end-test";

class EventObserver inherits Observer {
    public {
        Queue events();
    }

    update(string event_id, hash<auto> data_) {
        events.push(data_);
    }
}

#! An observer that acts in the thread that gives it its first event, once a proxy of the server is being deleted
class ClosingObserver inherits EventObserver {
    public {
        #! "call" or "start"
        string what;
        #! released by the test hook of the proxies' deletion
        static Queue closing();
    }

    private {
        bool done;
    }

    public {
        #! pushed by the test hook of shutdownServer() when a call waits for the deletion of the server
        static Queue waits();
        #! pushed by an observer (hold, release) when it is in the deletion of the server
        static Queue holding();
        #! releases an observer (release)
        static Queue release();
        #! set when the update of the observer (stop) has returned
        static bool returned;
    }

    constructor(string what) {
        self.what = what;
    }

    update(string event_id, hash<auto> data_) {
        events.push(data_);
        if (done) {
            return;
        }
        done = True;
        on_exit if (what == "stop") {
            ClosingObserver::returned = True;
        }
        ClosingObserver::closing.get();
        try {
            switch (what) {
                case "call":
                    say("observer call: pid %d", provider("pid").doRequest());
                    break;
                case "start":
                    say("observer start: %y", TypeScriptActionInterface::startServer());
                    break;
                case "stop":
                    background sub () {
                        try {
                            TypeScriptActionInterface::shutdownServer();
                            # the deletion is complete: the observer's update has returned
                            say("second stop: returned, observer returned %y", ClosingObserver::returned);
                        } catch (hash<ExceptionInfo> ex) {
                            say("second stop: %s: %s", ex.err, ex.desc);
                        }
                    }();
                    ClosingObserver::waits.get();
                    say("observer stop: waits");
                    break;
                case "hold":
                    ClosingObserver::holding.push(True);
                    ClosingObserver::waits.get();
                    say("observer hold: waits");
                    break;
                case "release":
                    ClosingObserver::holding.push(True);
                    ClosingObserver::release.get();
                    say("observer release: released");
                    break;
            }
        } catch (hash<ExceptionInfo> ex) {
            say("observer %s: %s: %s", what, ex.err, ex.desc);
        }
    }
}

#! Prints a line for the test; its prefix tells it from the module's log lines, which go to the same output
sub say(string fmt) {
    stdout.vprintf("host: " + fmt + "\n", argv);
    stdout.sync();
}

# the lines of a main thread with a pending cancellation, printed by a thread of their own (see start_reporter())
Queue report_lines();
bool reporting;

#! Prints a line of the host, through the thread of start_reporter() once it runs
sub out(string fmt) {
    string line = vsprintf(fmt, argv);
    if (reporting) {
        report_lines.push(line);
    } else {
        say("%s", line);
    }
}

#! Starts the thread that prints the lines of the main thread and of the test's exit hook; the hook ends it
sub start_reporter() {
    reporting = True;
    TsServerEndHook::report = report_lines;
    background sub () {
        while (*string line = report_lines.get()) {
            say("%s", line);
        }
    }();
}

#! Has another thread cancel the main thread, which waits for it on a Queue and catches THREAD-CANCELLED
sub cancel_main(string what) {
    start_reporter();
    int main_tid = gettid();
    Queue wait();
    background sub () {
        cancel_thread(main_tid);
    }();
    try {
        wait.get();
    } catch (hash<ExceptionInfo> ex) {
        out("%s cancelled: %s", what, ex.err);
    }
}

#! Returns the provider of the app's action, or of its table "t" for "tables/t"
AbstractDataProvider sub provider(string action) {
    TypeScriptAppRestConnection conn({"name": "end", "url": "tsrest-server-end-test://conn.example.com"});
    return conn.getDataProvider().getChildProviderPath(action);
}

#! Returns a program with sandboxed code of the main system, with the function "call" that makes a request
Program sub sandboxed() {
    # as a host does that runs sandboxed code of its own: the call belongs to no tenant
    TenantActionRunner::setTenantContextResolver(*hash<auto> sub (AbstractConnection conn) { return NOTHING; });
    TenantActionRunner::setTrustedCallSandbox(*SandboxManager sub (AbstractConnection conn, *string tenant) {
        return NOTHING;
    });
    SandboxManager sm();
    sm.setNetworkDefaultPolicy(True);
    sm.setFilesystemDefaultPolicy(True);
    sm.setUncontrolledApiPolicy(True);
    Program rv(PO_MODERN | PO_NO_PROCESS_CONTROL | PO_NO_INHERIT_USER_CLASSES | PO_NO_INHERIT_USER_FUNC_VARIANTS
        | PO_NO_INHERIT_GLOBAL_VARS | PO_NO_INHERIT_PROGRAM_DATA);
    rv.loadModule("DataProvider");
    rv.loadModule("TypeScriptActionInterface");
    rv.parse("auto sub call(DataProvider::AbstractDataProvider prov) { return prov.doRequest(); }", "sandboxed");
    rv.setSandboxManager(sm);
    return rv;
}

Queue signals();
int calls = 0;
# the exit status that the program returns at its end (rc=<n>)
int rc = 0;
code handler = sub (int sig) {
    ++calls;
    signals.push(sig);
};
# the objects that the threads use until the process ends
list<auto> keep;
# the provider of the event that the step "event" started
*AbstractDataProvider event_provider;
# set in the child process of the step "fork"
bool fork_child;
# the thread of the step "stop-bg", and its end with the result of its call ("returned" or the error)
int bg_tid;
Queue bg_done();
# set by the step "cancel-bg"
bool cancelled;
# set by the step "cancel-main"
bool main_cancelled;

foreach string step in (ARGV) {
    (*string name, *string arg) = (step =~ x/^([^=]+)(?:=(.*))?$/);
    switch (name) {
        case "app": {
            string script = get_script_dir() + "/ts-server-end-catalogue.js";
            setenv("QORE_TYPESCRIPT_ACTION_SCRIPTS", script);
            # the module's helper for calls in this process, which the programs of the module's own app loading have
            JavaScriptProgramPool pool("var exports = {};
async function runWithTimeout(promise, delay) {
    let timer;
    const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), delay); });
    return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}
" + ReadOnlyFile::readTextFile(script), script,
                sub (JavaScriptProgram pgm) {});
            pool.getProgram().getGlobal().exports.actionsCatalogue.registerAppActions(
                TypeScriptActionInterface::getInterface());
            TypeScriptActionInterface::initApp(App, True);
            keep += pool;
            break;
        }
        case "fifo":
            setenv("TS_PROXY_TEST_LIFETIME_FIFO", arg);
            break;
        case "handler":
            set_signal_handler(NameToSignal{arg}, handler);
            break;
        case "start":
            say("started %y", TypeScriptActionInterface::startServer());
            break;
        case "start-held":
        case "call-held": {
            *AbstractDataProvider p;
            if (name == "call-held") {
                TypeScriptActionInterface::startServerOnDemand();
                p = provider("pid");
                keep += p;
            }
            (string ready, string release) = arg.split(",");
            setenv("TS_PROXY_TEST_SIGNAL_SEND_READY", ready);
            setenv("TS_PROXY_TEST_STARTUP_HOLD_RELEASE", release);
            background sub () {
                try {
                    if (p) {
                        say("held call: pid %d", p.doRequest());
                    } else {
                        say("started %y", TypeScriptActionInterface::startServer());
                    }
                } catch (hash<ExceptionInfo> ex) {
                    say("%s: %s: %s", p ? "held call" : "start", ex.err, ex.desc);
                }
            }();
            # the child is held: the start is under way
            ReadOnlyFile r(ready);
            r.read(1);
            unsetenv("TS_PROXY_TEST_SIGNAL_SEND_READY");
            unsetenv("TS_PROXY_TEST_STARTUP_HOLD_RELEASE");
            say("start held, limit %d s", JavaScriptProgramProxy::getStartupTimeout().durationSeconds());
            break;
        }
        case "end-held":
            JavaScriptProgramProxy::setTestClosingHook(sub () { ClosingObserver::closing.push(True); });
            TypeScriptActionInterface::setTestServerEndHook(sub () {
                ClosingObserver::closing.get();
                # waits for the end of the deletion
                TypeScriptActionInterface::shutdownServer();
            });
            break;
        case "overtaken": {
            TypeScriptActionInterface::startServerOnDemand();
            *AbstractDataProvider p = arg == "start" ? NOTHING : provider("pid");
            *Program caller = arg == "sandboxed" ? sandboxed() : NOTHING;
            keep += (p, caller);
            Queue begun();
            Queue ended();
            ++TsServerEndHook::waiting;
            TypeScriptActionInterface::setTestServerStartHook(sub (string place) {
                switch (place) {
                    case "begun":
                        begun.push(True);
                        TsServerEndHook::wait();
                        break;
                    case "ended":
                        ended.push(True);
                        break;
                    case "woken":
                        ended.get();
                        break;
                }
            });
            background sub () {
                try {
                    auto rv = p
                        ? (caller ? caller.callFunction("call", p) : p.doRequest())
                        : TypeScriptActionInterface::startServer();
                    say("overtaken: %y", rv);
                } catch (hash<ExceptionInfo> ex) {
                    say("overtaken: %s: %s", ex.err, ex.desc);
                }
            }();
            # the caller holds the lock of the start until it waits, and the module's exit hook takes it: so the caller
            # waits when the program ends
            begun.get();
            say("start begun");
            break;
        }
        case "failed": {
            setenv("PATH", "/nonexistent");
            Queue ended();
            ++TsServerEndHook::waiting;
            TypeScriptActionInterface::setTestServerStartHook(sub (string place) {
                switch (place) {
                    case "ended":
                        ended.push(True);
                        break;
                    case "woken":
                        TsServerEndHook::wait();
                        break;
                }
            });
            background sub () {
                try {
                    say("failed: %y", TypeScriptActionInterface::startServer());
                } catch (hash<ExceptionInfo> ex) {
                    say("failed: %s", ex.err);
                }
            }();
            ended.get();
            say("start ended");
            break;
        }
        case "ready":
            say("ready");
            stdin.readLine();
            break;
        case "signal":
            say("signal %d", signals.get(Guard));
            break;
        case "stop":
            try {
                TypeScriptActionInterface::shutdownServer();
                say("stopped");
            } catch (hash<ExceptionInfo> ex) {
                say("stop: %s: %s", ex.err, ex.desc);
            }
            break;
        case "stop-bg":
            bg_tid = background sub () {
                # the result is printed by the step "cancel-bg" after a cancellation, as this thread can be cancelled
                # in its own output
                string result = "returned";
                on_exit defer_thread_cancel(sub () { bg_done.push(result); });
                try {
                    TypeScriptActionInterface::shutdownServer();
                } catch (hash<ExceptionInfo> ex) {
                    result = sprintf("%s: %s", ex.err, ex.desc);
                }
                if (cancelled && result == "returned") {
                    # the cancellation that came during the shutdown is delivered at the next check point
                    result += sprintf("; cancellation pending: %y", thread_cancelled());
                    try {
                        Mutex m();
                        m.lock();
                        m.unlock();
                        result += "; next check point: no error";
                    } catch (hash<ExceptionInfo> ex) {
                        result += "; next check point: " + ex.err;
                    }
                }
                if (!cancelled) {
                    say("background stop: %s", result);
                }
            }();
            ClosingObserver::holding.get();
            say("background stop: deleting");
            break;
        case "cancel-bg":
            cancelled = True;
            cancel_thread(bg_tid);
            say("background stop cancelled");
            ClosingObserver::release.push(True);
            say("background stop: %s", bg_done.get());
            break;
        case "destructor-error": {
            bool raised;
            JavaScriptProgramProxy::setTestProxyDestructorHook(sub (auto proxy) {
                if (!raised) {
                    raised = True;
                    throw "TEST-DESTRUCTOR-ERROR", "the deletion of a proxy fails (test)";
                }
            });
            say("destructor error");
            break;
        }
        case "run": {
            (string ms, string fifo) = arg.split(",");
            AbstractDataProvider p = provider("run");
            keep += p;
            background sub () {
                try {
                    say("call: %y", p.doRequest({"ms": ms, "fifo": fifo}));
                } catch (hash<ExceptionInfo> ex) {
                    say("call: %s: %s", ex.err, ex.desc);
                }
            }();
            # the call runs in the child
            ReadOnlyFile r(fifo);
            say("%s", trim(r.readLine()));
            break;
        }
        case "event": {
            AbstractDataProvider p = provider("event");
            EventObserver obs();
            keep += (p, obs);
            cast<Observable>(p).registerObserver(obs);
            cast<DelayedObservable>(p).observersReady();
            event_provider = p;
            say("event from %d", obs.events.get(Guard).n);
            break;
        }
        case "pid":
            say("host pid %d", getpid());
            break;
        case "on-demand":
            TypeScriptActionInterface::startServerOnDemand();
            say("on demand");
            break;
        case "call":
            say("call pid %d", provider("pid").doRequest());
            break;
        case "late": {
            string kind = arg;
            AbstractDataProvider p = kind == "stop"
                ? event_provider
                : provider(kind == "search" ? "tables/t" : kind == "event" ? "event" : "pid");
            EventObserver obs();
            keep += (p, obs);
            ++TsServerEndHook::waiting;
            background sub () {
                try {
                    TsServerEndHook::wait();
                    switch (kind) {
                        case "call":
                            say("late call: pid %d", p.doRequest());
                            break;
                        case "search":
                            say("late search: pid %d", p.searchRecordsBulk().getValue().pid[0]);
                            break;
                        case "event":
                            cast<Observable>(p).registerObserver(obs);
                            cast<DelayedObservable>(p).observersReady();
                            say("late event: pid %d", obs.events.get(Guard).n);
                            break;
                        case "stop":
                            cast<TypeScriptActionEventDataProvider>(p).stopEvents();
                            say("late stop: stopped");
                            break;
                    }
                } catch (hash<ExceptionInfo> ex) {
                    say("late %s: %s: %s", kind, ex.err, ex.desc);
                }
            }();
            break;
        }
        case "observer": {
            JavaScriptProgramProxy::setTestClosingHook(sub () { ClosingObserver::closing.push(True); });
            TypeScriptActionInterface::setTestServerShutdownWaitHook(sub () { ClosingObserver::waits.push(True); });
            AbstractDataProvider p = provider("event");
            ClosingObserver obs(arg);
            keep += (p, obs);
            cast<Observable>(p).registerObserver(obs);
            cast<DelayedObservable>(p).observersReady();
            say("observer event from %d", obs.events.get(Guard).n);
            break;
        }
        case "fork":
        case "fork-start":
        case "fork-start-cancel":
        case "fork-start-held": {
            (string fdir, *string ready, *string release) = arg.split(",");
            string path = sprintf("%s/fork-%d.fifo", fdir, getpid());
            if (mkfifo(path)) {
                throw "TEST-ERROR", sprintf("%s: %s", path, strerror());
            }
            # no open waits: the writer can be opened as a reader exists, and then the reader that blocks in its reads,
            # as a writer exists
            File first();
            first.open2(path, O_RDONLY | O_NONBLOCK);
            File writer();
            writer.open2(path, O_WRONLY | O_NONBLOCK);
            File reader();
            reader.open2(path, O_RDONLY);
            first.close();
            if (!fork()) {
                # the child keeps the writer open until it ends
                reader.close();
                keep += writer;
                fork_child = True;
                say("fork child %d", getpid());
                if (name == "fork-start" || name == "fork-start-cancel") {
                    say("fork child started %y", TypeScriptActionInterface::startServer());
                    if (name == "fork-start-cancel") {
                        cancel_main("fork child");
                        main_cancelled = True;
                    }
                } else if (name == "fork-start-held") {
                    setenv("TS_PROXY_TEST_SIGNAL_SEND_READY", ready);
                    setenv("TS_PROXY_TEST_STARTUP_HOLD_RELEASE", release);
                    background sub () {
                        try {
                            say("fork child started %y", TypeScriptActionInterface::startServer());
                        } catch (hash<ExceptionInfo> ex) {
                            say("fork child start: %s: %s", ex.err, ex.desc);
                        }
                    }();
                    # the child of the server is held: the start is under way and holds the server lock
                    ReadOnlyFile r(ready);
                    r.read(1);
                    unsetenv("TS_PROXY_TEST_SIGNAL_SEND_READY");
                    unsetenv("TS_PROXY_TEST_STARTUP_HOLD_RELEASE");
                    say("fork child start held, limit %d s",
                        JavaScriptProgramProxy::getStartupTimeout().durationSeconds());
                }
                break;
            }
            writer.close();
            while (reader.read(4096)) {
            }
            say("fork child ended");
            break;
        }
        case "cancel-main":
            cancel_main("main");
            main_cancelled = True;
            break;
        case "rc":
            rc = arg.toInt();
            break;
        case "exit":
            say("handler calls %d", calls);
            exit(arg.toInt());
        default:
            throw "TEST-ERROR", sprintf("unknown step %y", step);
    }
    # no further iteration, which is a cancellation check point
    if (fork_child || main_cancelled) {
        break;
    }
}
if (fork_child) {
    # ends normally: the exit hooks run, the module's and then the test's ("hook")
    if (main_cancelled) {
        out("fork child cancel pending %y", thread_cancelled());
    }
    out("fork child end");
    return 0;
}
if (main_cancelled) {
    out("main cancel pending %y", thread_cancelled());
}
out("handler calls %d", calls);
out("end");
return rc;
