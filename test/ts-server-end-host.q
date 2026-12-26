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
#                   connects when <release> is written), and goes on when the child is held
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
#   rc=<n>          sets the exit status of the program
#   exit=<n>        ends the process with exit()
# At its end it prints the number of calls of its handlers, and "end"

%modern
%append-module-path "${SCRIPT_DIR}"
# first: its exit hook runs after the hook of TypeScriptActionInterface, which shuts the server down
%requires TsServerEndHook
%requires TypeScriptActionInterface
%requires DataProvider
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

#! Prints a line for the test; its prefix tells it from the module's log lines, which go to the same output
sub say(string fmt) {
    stdout.vprintf("host: " + fmt + "\n", argv);
    stdout.sync();
}

#! Returns the provider of the app's action, or of its table "t" for "tables/t"
AbstractDataProvider sub provider(string action) {
    TypeScriptAppRestConnection conn({"name": "end", "url": "tsrest-server-end-test://conn.example.com"});
    return conn.getDataProvider().getChildProviderPath(action);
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
        case "start-held": {
            (string ready, string release) = arg.split(",");
            setenv("TS_PROXY_TEST_SIGNAL_SEND_READY", ready);
            setenv("TS_PROXY_TEST_STARTUP_HOLD_RELEASE", release);
            background sub () {
                try {
                    say("started %y", TypeScriptActionInterface::startServer());
                } catch (hash<ExceptionInfo> ex) {
                    say("start: %s: %s", ex.err, ex.desc);
                }
            }();
            # the child is held: the start is under way
            ReadOnlyFile r(ready);
            r.read(1);
            unsetenv("TS_PROXY_TEST_SIGNAL_SEND_READY");
            unsetenv("TS_PROXY_TEST_STARTUP_HOLD_RELEASE");
            say("start held");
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
            TypeScriptActionInterface::shutdownServer();
            say("stopped");
            break;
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
        case "rc":
            rc = arg.toInt();
            break;
        case "exit":
            say("handler calls %d", calls);
            exit(arg.toInt());
        default:
            throw "TEST-ERROR", sprintf("unknown step %y", step);
    }
}
say("handler calls %d", calls);
say("end");
return rc;
