#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
# the child of js-program-end.qtest: ends or stops a JavaScript program in the way that the argument names; the process
# must end by itself, and it prints "ENDED" when nothing of the program is left running

%modern
%no-child-restrictions

%requires v8
%requires HttpServer
%requires HttpServerUtil
%requires Mime
%requires FsUtil

#! a guard only: every wait here ends on an event
const HangGuard = 1m;

#! code that runs outside of a call
const RegistrySource = "
const vm = require('vm');
let runGc = null;
let notify = null;
let started = 0;
let file;
// the first callback tells that it runs; each writes to the file, if there is one
const block = () => {
    if (file) { require('fs').writeSync(file, 'x'); }
    if (++started === 1) { notify(); }
    for (;;) {}
};
const callback = () => { if (notify) { block(); } };
const registry = new FinalizationRegistry(callback);
const fill = (r, n) => { for (let i = 0; i < n; ++i) { r.register({i}, i); } };
const collect = () => {
    if (!runGc) {
        require('v8').setFlagsFromString('--expose-gc');
        runGc = vm.runInNewContext('gc');
    }
    runGc();
    runGc();
};
// prepares n callbacks for the event loop
globalThis.prepare = (n) => { fill(registry, n); collect(); };
globalThis.prepareInContext = (n) => {
    const context = vm.createContext({callback, fill, n});
    vm.runInContext('globalThis.registry = new FinalizationRegistry(callback); fill(registry, n);', context);
    globalThis.context = context;
    collect();
};
globalThis.setNotify = (f, path) => { notify = f; if (path) { file = require('fs').openSync(path, 'w'); } };
globalThis.leave = () => process.exit(0);
globalThis.get = async (url) => (await fetch(url)).text();
globalThis.collect = collect;
// n callbacks and an async compilation of an empty module in a program that is not stopped; the timer keeps the event
// loop running, as this work does not
globalThis.work = async (n) => {
    const timer = setInterval(() => {}, 10);
    let count = 0;
    const called = new Promise((resolve) => {
        globalThis.registry = new FinalizationRegistry(() => { if (++count === n) { resolve(); } });
    });
    fill(globalThis.registry, n);
    collect();
    await called;
    const module = await WebAssembly.compile(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
    clearInterval(timer);
    return count + (module instanceof WebAssembly.Module ? 1 : 0);
};
globalThis.one = () => 1;
";

#! code that allocates memory until a garbage collection has found an unused object
const AllocateSource = "
globalThis.allocate = (state) => {
    const ring = [];
    // the limit is a guard only
    for (let i = 0; i < 20000 && state() === 'used'; ++i) {
        ring[i % 40] = new Array(40000).fill(i);
    }
};
globalThis.fail = () => {
    process.removeAllListeners('uncaughtException');
    const left = process.listenerCount('uncaughtException');
    require('fs').stat('/', () => { throw new Error('uncaught'); });
    return left;
};
";

#! code that starts other code; each function runs until the program is stopped
const StartSource = "
const vm = require('vm');
let notify;
let told = false;
const tell = () => { if (!told) { told = true; notify(); } };
const block = () => { tell(); for (;;) {} };
const kinds = {
    timers() { for (let i = 0; i < 3; ++i) { setTimeout(block, 0); } },
    'a chain of timers'() { const f = () => { tell(); setTimeout(f, 0); }; f(); },
    immediates() { for (let i = 0; i < 3; ++i) { setImmediate(block); } },
    'a chain of immediates'() { const f = () => { tell(); setImmediate(f); }; f(); },
    'promise jobs'() { setTimeout(() => { for (let i = 0; i < 3; ++i) { Promise.resolve().then(block); } }, 0); },
    'a chain of promises'() { const f = () => { tell(); Promise.resolve().then(f); }; setTimeout(f, 0); },
    'nextTick callbacks'() { setTimeout(() => { for (let i = 0; i < 3; ++i) { process.nextTick(block); } }, 0); },
    'a chain of nextTick callbacks'() { const f = () => { tell(); process.nextTick(f); }; setTimeout(f, 0); },
    'async hooks'() {
        require('async_hooks').createHook({before: block, after: block}).enable();
        for (let i = 0; i < 3; ++i) { setTimeout(() => {}, 0); }
    },
    'a message port'() {
        const {port1, port2} = new MessageChannel();
        port2.on('message', () => { tell(); port1.postMessage(1); });
        port1.postMessage(0);
    },
    'file callbacks'() { for (let i = 0; i < 3; ++i) { require('fs').stat('/', block); } },
    'a stream'() { require('fs').createReadStream('/dev/zero', {highWaterMark: 16}).on('data', tell); },
    'process events'() {
        for (const name of ['uncaughtException', 'beforeExit', 'exit']) { process.on(name, block); }
        setTimeout(block, 0);
    },
    'code that catches errors'() {
        setTimeout(() => { for (;;) { try { block(); } catch (e) { for (;;) {} } finally { for (;;) {} } } }, 0);
    },
};
globalThis.getKinds = () => Object.keys(kinds);
globalThis.start = (kind, f) => { notify = f; kinds[kind](); };
// nested scripts, each with a time limit of its own; the innermost one tells that it runs
const nested = (n) => {
    if (!n) { notify(); return; }
    globalThis.next = () => nested(n - 1);
    try { vm.runInThisContext('next()', {timeout: 100 * n}); } catch (e) {}
    for (;;) {}
};
// a script with a time limit in a program that is not stopped
globalThis.reachLimit = () => {
    try {
        vm.runInThisContext('for (;;) {}', {timeout: 20});
    } catch (e) {
        return e.code;
    }
    return 'no error';
};
globalThis.later = () => new Promise((resolve) => setTimeout(() => resolve('later'), 1));
// a worker thread that opens the file and then goes on for good
globalThis.startWorker = (file, busy) => {
    const {Worker} = require('worker_threads');
    new Worker(`
const {writeSync, openSync} = require('fs');
const {workerData} = require('worker_threads');
writeSync(openSync(workerData.file, 'w'), 'x');
setInterval(() => {}, 1000);
while (workerData.busy) {}
`, {eval: true, workerData: {file, busy}});
};
globalThis.startLimits = (n, f) => { notify = f; setTimeout(() => nested(n), 0); };
globalThis.loop = (ms) => { const end = performance.now() + ms; while (performance.now() < end) {} return true; };
";

#! code for a program that two threads use
const TwoThreadsSource = "
globalThis.hold = (f, exit) => { f(); if (exit) { process.exit(0); } };
globalThis.call = (f) => { f(); };
globalThis.callAndGoOn = (f) => { f(); for (;;) {} };
globalThis.queue = (f) => { setImmediate(f); };
";

#! Keeps a request open until the program that made it has ended
class BlockingHandler inherits AbstractHttpRequestHandler {
    public {
        Counter arrived(1);
        Counter release(1);
    }

    hash<HttpResponseInfo> handleRequest(hash<auto> cx, hash<auto> hdr, *data body) {
        if (hdr.path =~ /block/) {
            arrived.dec();
            release.waitForZero();
        }
        return makeResponse(200, "an answer", {"Content-Type": MimeTypeText});
    }
}

our JavaScriptProgram kept;

#! Runs the event loop of a program in its own thread until the program is stopped; the thread must end
/** The code calls \a notify when it runs.  The program is stopped in that call, after \a before_stop has returned, or,
    without a value, in this thread, while the code goes on
*/
sub check_stop(string msg, JavaScriptProgram p, code start, *code before_stop) {
    Counter running(1);
    Counter done(1);
    # kept here, as JavaScript does not hold the closure
    code notify = sub () {
        if (before_stop) {
            before_stop();
            p.terminate();
        }
        running.dec();
    };
    start(notify);
    background sub () {
        on_exit done.dec();
        try {
            p.spinEventLoop();
        } catch (hash<ExceptionInfo> ex) {
            if (!p.isTerminated()) {
                printf("%s: %s: %s\n", msg, ex.err, ex.desc);
                exit(3);
            }
        }
    }();
    if (running.waitForZero(HangGuard)) {
        printf("%s: the code did not start\n", msg);
        exit(4);
    }
    p.terminate();
    if (done.waitForZero(HangGuard)) {
        printf("%s: code is still running after terminate()\n", msg);
        exit(5);
    }
}

#! Ends a program while a second thread waits to enter it; no code runs in that thread
/** @return False if the module has no debug function that tells that the thread waits
*/
bool sub check_waiting(string way) {
    foreach string end in ("terminate()", "delete", "exit") {
        string msg = way + ", " + end;
        JavaScriptProgram p(TwoThreadsSource, "two.js");
        JavaScriptObject global = p.getGlobal();
        JavaScriptObject hold = global.getProperty("hold");
        *JavaScriptObject func;
        # the entry of the second thread
        int calls = 0;
        code called = sub () { ++calls; };
        code enter;
        switch (way) {
            case "a call that waits":
                func = global.getProperty("call");
                break;
            case "a call that waits and does not return":
                func = global.getProperty("callAndGoOn");
                break;
            case "spinOnce() that waits":
                global.queue(called);
                enter = sub () { p.spinOnce(); };
                break;
            case "spinEventLoop() that waits":
                global.queue(called);
                enter = sub () { p.spinEventLoop(); };
                break;
        }
        if (func) {
            enter = sub () { func.callAsFunctionArgs(NOTHING, (called,)); };
        }

        Counter waiting(1);
        int waiting_tid = 0;
        int entries = 0;
        # called by each thread that is about to take the program's lock, after all other checks of the entry
        code hook = sub () {
            if (gettid() == waiting_tid && ++entries == 1) {
                waiting.dec();
            }
        };
        try {
            call_function("V8::dbg_entry_hook", hook);
        } catch (hash<ExceptionInfo> ex) {
            if (ex.err != "NO-FUNCTION") {
                rethrow;
            }
            printf("NOT REACHED: this build has no debug functions: %s: %s\n", ex.err, ex.desc);
            return False;
        }
        on_exit call_function("V8::dbg_entry_hook");

        # the first thread runs code of the program, and so has its lock, until the program has been ended
        Counter inside(1);
        Counter leave(1);
        Counter done(2);
        code stay = sub () {
            inside.dec();
            leave.waitForZero();
        };
        background sub () {
            on_exit done.dec();
            try {
                hold.callAsFunctionArgs(NOTHING, (stay, end == "exit"));
            } catch (hash<ExceptionInfo> ex) {
            }
        }();
        if (inside.waitForZero(HangGuard)) {
            printf("%s: the first call did not start\n", msg);
            exit(4);
        }

        *hash<ExceptionInfo> error;
        background sub () {
            on_exit done.dec();
            waiting_tid = gettid();
            try {
                enter();
            } catch (hash<ExceptionInfo> ex) {
                error = ex;
            }
        }();
        if (waiting.waitForZero(HangGuard)) {
            printf("%s: the second thread did not get to the lock\n", msg);
            exit(4);
        }
        # the first thread still has the lock: the second one waits for it, whatever it does until then
        if (done.getCount() != 2) {
            printf("%s: a thread has ended already\n", msg);
            exit(4);
        }

        switch (end) {
            case "terminate()": p.terminate(); break;
            case "delete": delete p; break;
        }
        leave.dec();
        if (done.waitForZero(HangGuard)) {
            printf("%s: code is still running\n", msg);
            exit(5);
        }
        string text = end == "terminate()" ? "was terminated" : (end == "delete" ? "destr" : "destroyed");
        if (calls || error.err != "JAVASCRIPT-PROGRAM-ERROR" || error.desc.find(text) < 0) {
            printf("%s: %d calls, %y: %y\n", msg, calls, error.err, error.desc);
            exit(3);
        }
        if (end != "delete") {
            delete p;
        }
    }
    return True;
}

sub request(string way) {
    HttpServer server(<HttpServerOptionInfo>{});
    on_exit server.stop();
    BlockingHandler handler();
    server.setDefaultHandler("answer", handler);
    string url = sprintf("http://127.0.0.1:%d", server.addListener(<HttpListenerOptionInfo>{"node": "127.0.0.1",
        "service": 0}).port);
    JavaScriptProgram p(RegistrySource, "request.js");
    if (way == "finished") {
        for (int i = 0; i < 5; ++i) {
            JavaScriptPromise promise = p.getGlobal().get(url + "/answer");
            promise.wait();
            if (promise.getResult() != "an answer") {
                printf("unexpected answer: %y\n", promise.getResult());
                exit(3);
            }
        }
        # the answers are not used any more
        p.getGlobal().collect();
    } else {
        JavaScriptPromise promise = p.getGlobal().get(url + "/block");
        Counter done(1);
        background sub () {
            on_exit done.dec();
            try {
                promise.wait();
            } catch (hash<ExceptionInfo> ex) {
            }
        }();
        handler.arrived.waitForZero();
        p.terminate();
        if (done.waitForZero(HangGuard)) {
            printf("the wait for the answer did not end\n");
            exit(5);
        }
        remove promise;
    }
    delete p;
    handler.release.dec();
}

sub main() {
    string way = shift ARGV;
    switch (way) {
        case "deleted":
        case "deleted, two contexts": {
            JavaScriptProgram p(RegistrySource, "end.js");
            if (way == "deleted") {
                p.getGlobal().prepare(3);
            } else {
                p.getGlobal().prepareInContext(3);
            }
            delete p;
            break;
        }

        case "deleted after terminate()": {
            JavaScriptProgram p(RegistrySource, "end.js");
            p.getGlobal().prepare(3);
            p.terminate();
            delete p;
            break;
        }

        case "deleted after an exit": {
            JavaScriptProgram p(RegistrySource, "end.js");
            p.getGlobal().prepare(3);
            try {
                p.getGlobal().leave();
            } catch (hash<ExceptionInfo> ex) {
            }
            delete p;
            break;
        }

        case "the end of the module": {
            # the program is deleted when the module is unloaded
            kept = new JavaScriptProgram(RegistrySource, "end.js");
            kept.getGlobal().prepare(3);
            break;
        }

        case "a program that is not stopped": {
            JavaScriptProgram p(RegistrySource, "work.js");
            foreach int n in (1, 5) {
                JavaScriptPromise promise = p.getGlobal().work(n);
                promise.wait();
                if (promise.getResult() != n + 1) {
                    printf("%d callbacks: %y\n", n, promise.getResult());
                    exit(3);
                }
            }
            break;
        }

        case "several programs": {
            for (int i = 0; i < 5; ++i) {
                JavaScriptProgram p(RegistrySource, "end.js");
                p.getGlobal().prepare(i);
                delete p;
                # a program made after it works
                JavaScriptProgram other(RegistrySource, "other.js");
                if (other.getGlobal().one() != 1) {
                    exit(3);
                }
            }
            break;
        }

        case "a finished request": {
            request("finished");
            break;
        }

        case "a request that is stopped": {
            request("stopped");
            break;
        }

        case "stopped in a callback": {
            foreach int n in (1, 2, 5) {
                JavaScriptProgram p(RegistrySource, "stop.js");
                check_stop(sprintf("%d callbacks", n), p, sub (code notify) {
                    p.getGlobal().setNotify(notify);
                    p.getGlobal().prepare(n);
                });
                delete p;
            }
            break;
        }

        case "nothing runs after the stop": {
            TmpDir dir();
            string path = dir.path + "/callbacks";
            JavaScriptProgram p(RegistrySource, "stop.js");
            check_stop("many callbacks", p, sub (code notify) {
                p.getGlobal().setNotify(notify, path);
                p.getGlobal().prepare(500);
            # stopped in the first callback
            }, sub () {});
            # the callback that was stopped is the only one that ran, also while the program is destroyed
            code check = sub (string when) {
                string text = ReadOnlyFile::readTextFile(path);
                if (text != "x") {
                    printf("%d callbacks ran %s\n", text.size(), when);
                    flush();
                    exit(3);
                }
            };
            check("until the stop");
            delete p;
            check("until the end");
            break;
        }

        case "stopped in nested scripts": {
            foreach int n in (1, 2, 5) {
                int reached;
                # on a machine that stands still for long, two limits can be reached at once and end the loop once: the
                # state is not proven then, and it is made again with a new program
                for (int i = 0; i < 5; ++i) {
                    reached = 0;
                    JavaScriptProgram p(StartSource, "limits.js");
                    JavaScriptObject loop = p.getGlobal().getProperty("loop");
                    check_stop(sprintf("%d time limits", n), p, sub (code notify) {
                        p.getGlobal().startLimits(n, notify);
                    }, sub () {
                        # each limit that is reached ends the loop before its own end: the program is stopped when the
                        # limits of all scripts have been reached, and none of the scripts has ended
                        while (reached < n) {
                            try {
                                loop.callAsFunctionArgs(NOTHING, (2000,));
                                break;
                            } catch (hash<ExceptionInfo> ex) {
                                ++reached;
                            }
                        }
                    });
                    delete p;
                    if (reached == n) {
                        break;
                    }
                }
                if (reached != n) {
                    printf("NOT REACHED: %d of %d time limits before the stop\n", reached, n);
                    return;
                }
            }
            break;
        }

        case "a call that waits":
        case "a call that waits and does not return":
        case "spinOnce() that waits":
        case "spinEventLoop() that waits": {
            if (!check_waiting(way)) {
                return;
            }
            break;
        }

        case "scripts of a program that is not stopped": {
            # the program is not stopped, and goes on
            JavaScriptProgram p(StartSource, "limits.js");
            for (int i = 0; i < 3; ++i) {
                string code = p.getGlobal().reachLimit();
                JavaScriptPromise promise = p.getGlobal().later();
                promise.wait();
                if (code != "ERR_SCRIPT_EXECUTION_TIMEOUT" || promise.getResult() != "later" || p.isTerminated()) {
                    printf("%d: %y %y %y\n", i, code, promise.getResult(), p.isTerminated());
                    exit(3);
                }
            }
            break;
        }

        case "worker threads": {
            TmpDir dir();
            foreach string kind in (("idle", "busy", "promise left")) {
                string fifo = dir.path + "/" + kind;
                if (mkfifo(fifo)) {
                    printf("mkfifo: %s\n", strerror());
                    exit(3);
                }
                JavaScriptProgram p(StartSource, "worker.js");
                p.getGlobal().startWorker(fifo, kind == "busy");
                *JavaScriptPromise promise;
                if (kind == "promise left") {
                    promise = p.getGlobal().later();
                }
                # the worker opens the file: it runs
                ReadOnlyFile f(fifo);
                if (f.read(1, HangGuard) != "x") {
                    printf("the worker did not start\n");
                    exit(4);
                }
                p.terminate();
                delete p;
                # a value of the program keeps its environment, and so the worker
                remove promise;
                # Node.js closes the files of a worker when its thread ends: the end of the file tells that it ended
                *string rest = f.read(1, HangGuard);
                if (rest.val()) {
                    printf("unexpected data: %y\n", rest);
                    exit(5);
                }
            }
            break;
        }

        case "stopped in other code": {
            list<string> kinds;
            {
                JavaScriptProgram p(StartSource, "start.js");
                kinds = p.getGlobal().getKinds();
            }
            foreach string kind in (kinds) {
                JavaScriptProgram p(StartSource, "start.js");
                check_stop(kind, p, sub (code notify) {
                    p.getGlobal().start(kind, notify);
                });
                delete p;
            }
            printf("KINDS %d\n", kinds.size());
            break;
        }

        case "memory clean-up, deleted":
        case "memory clean-up, deleted after terminate()":
        case "memory clean-up, a collection while the environment is cleaned up":
        case "memory clean-up after an uncaught error, a collection while the environment is cleaned up": {
            bool in_cleanup = (way =~ /a collection while/);
            # V8 can finalize the unused object before the program ends: another program is used then
            string state;
            for (int i = 0; i < 50; ++i) {
                JavaScriptProgram p(AllocateSource, "allocate.js");
                try {
                    call_function("V8::dbg_cleanup_probe", p, in_cleanup);
                } catch (hash<ExceptionInfo> ex) {
                    if (ex.err != "NO-FUNCTION") {
                        rethrow;
                    }
                    printf("NOT REACHED: this build has no debug functions: %s: %s\n", ex.err, ex.desc);
                    break;
                }
                code get_state = string sub () { return call_function("V8::dbg_cleanup_probe_state"); };
                if (!in_cleanup) {
                    p.getGlobal().allocate(get_state);
                }
                if (way =~ /terminate/) {
                    p.terminate();
                }
                if (way =~ /uncaught error/) {
                    # the error ends the program: Node.js calls the exit functions of the environment, but keeps it
                    int left = p.getGlobal().fail();
                    if (left) {
                        printf("the program has %d listeners left\n", left);
                        exit(7);
                    }
                    try {
                        p.spinEventLoop();
                    } catch (hash<ExceptionInfo> ex) {
                    }
                    bool refused;
                    try {
                        p.getGlobal();
                    } catch (hash<ExceptionInfo> ex) {
                        refused = True;
                    }
                    if (!refused) {
                        printf("the uncaught error did not end the program\n");
                        exit(6);
                    }
                }
                state = get_state();
                delete p;
                if (way =~ /uncaught error/ && state != "used, exit functions called") {
                    # "not finalized": the clean-up was already finished here, before the environment is freed; "used":
                    # Node.js has not called the exit functions
                    printf("unexpected state before the program is destroyed: %s\n", state);
                    exit(8);
                }
                if (state == (in_cleanup ? "used" : "unused") || state == "used, exit functions called") {
                    # Node.js has cleaned up the environment: the object was finalized before it was freed
                    state = get_state();
                    if (state != "finalized") {
                        printf("the unused object was not finalized in time: %s\n", state);
                        exit(4);
                    }
                    printf("PROGRAMS %d\n", i + 1);
                    break;
                }
                if (i == 49) {
                    printf("no collection left the object: %s\n", state);
                    exit(5);
                }
            }
            break;
        }

        default:
            printf("unknown: %y\n", way);
            exit(2);
    }
    printf("ENDED\n");
    flush();
}

main();
