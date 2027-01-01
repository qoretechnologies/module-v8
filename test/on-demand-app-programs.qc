# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
#
# The test of on-demand-app-programs.qtest, which writes the catalogue and parses this file
%no-child-restrictions

%requires QUnit
%requires FsUtil
%requires ConnectionProvider
%requires DataProvider
%requires Logger
%requires v8
%requires TypeScriptActionInterface
%exec-class OnDemandAppProgramsTest

#! Keeps the events of a provider
class EventObserver inherits DataProvider::Observer {
    public {
        Queue q();
    }

    update(string event_id, hash<auto> data_) {
        q.push(data_);
    }

    #! Returns the next event
    hash<auto> next() {
        return q.get(1m);
    }
}

#! The events of an event provider of an app
#! Keeps the messages of the log, and writes them to the standard output as well: the module keeps the last global
#! logger
class CaptureAppender inherits LoggerAppenderWithLayout {
    public {
        Queue lines();
    }

    constructor() : LoggerAppenderWithLayout("capture", new LoggerLayoutPattern("%m")) {
    }

    processEventImpl(int type, auto params) {
        if (type == EVENT_LOG) {
            string line = sprintf("%s", params);
            lines.push(line);
            stdout.printf("%s\n", line);
        }
    }
}

class Events {
    private {
        AbstractDataProvider events;
        EventObserver observer();
    }

    constructor(string app) {
        TypeScriptAppRestConnection conn({"name": app.lwr(), "url": "tsrest-" + app.lwr() + "://app.example"});
        events = conn.getDataProvider().getChildProviderEx("events");
        events.registerObserver(observer);
        events.observersReady();
    }

    hash<auto> next() {
        return observer.next();
    }

    stop() {
        events.stopEvents();
    }
}

class OnDemandAppProgramsTest inherits QUnit::Test {
    private {
        const First = "OnDemandFirst";
        const Second = "OnDemandSecond";
        const Loads = "OnDemandLoads";
        #! the app that the test loads in the catalogue's program without its load path
        const Late = "OnDemandLate";

        #! the program of the master catalogue
        string master;
    }

    constructor() : Test("on-demand-app-programs", "1.0", \ARGV) {
        addTestCase("the apps are loaded in the catalogue's program", \directTest());
        addTestCase("the in-process pool: an action of an app loaded on demand", \poolActionTest());
        addTestCase("the in-process pool: the event function of an app loaded on demand", \poolEventTest());
        addTestCase("the in-process pool: two apps in one program", \poolTwoAppsTest());
        addTestCase("the in-process pool: an app whose load fails", \poolLoadFailsTest());
        addTestCase("direct mode: the event function runs in a program of its own", \directEventTest());
        addTestCase("direct mode: a call and a second event function while one runs, stopped in its order",
            \directEventsTest(), True);
        addTestCase("direct mode: a call and a second event function while one runs, stopped in the other order",
            \directEventsTest(), False);
        addTestCase("direct mode: an event function that the pool's programs do not have", \directSharedEventTest());
        addTestCase("direct mode: an event function that ends with an error", \directFailingEventTest());
        addTestCase("direct mode: the load path of an app that ran in the catalogue's program is recorded",
            \directLoadPathTest());
        set_return_value(main());
    }

    globalSetUp() {
        map TypeScriptActionInterface::initApp($1, True), (First, Second, Loads);
        # the catalogue's own program, before any pool is set
        master = locate(First).program;
    }

    globalTearDown() {
        TypeScriptActionInterface::shutdownInProcessServer();
        TypeScriptActionDataProviderBase::setTestEventProgramHook();
    }

    setUp() {
        TypeScriptActionInterface::shutdownInProcessServer();
    }

    directTest() {
        hash<auto> rv = locate(First);
        assertEq({"program": master, "loads": 1}, rv);
        assertEq(master, locate(Second).program);
        assertEq(master, locate(Loads).program);
    }

    poolActionTest() {
        startPool();
        hash<auto> rv = locate(First);
        # a program of the pool, which loaded the app once
        assertNeq(master, rv.program);
        assertEq(1, rv.loads);
        # the next call is made in the same program, without a new load
        assertEq(rv, locate(First));
    }

    poolEventTest() {
        startPool();
        AbstractDataProvider events = provider(First, "events");
        EventObserver observer();
        events.registerObserver(observer);
        events.observersReady();
        on_exit events.stopEvents();
        string program = observer.next().program;
        assertNeq(master, program);
        events.stopEvents();
        # the pool's program is free again, and the app is loaded in it already
        assertEq({"program": program, "loads": 1}, locate(First));
    }

    poolTwoAppsTest() {
        startPool();
        hash<auto> first = locate(First);
        hash<auto> second = locate(Second);
        # the only program of the pool has both apps, each loaded once
        assertNeq(master, first.program);
        assertEq(first.program, second.program);
        assertEq(1, second.loads);
        assertEq(first, locate(First));
        assertEq(second, locate(Second));
    }

    poolLoadFailsTest() {
        startPool();
        string marker = getenv("QORE_V8_TEST_APP_DIR") + "/loads/fail";
        File f();
        f.open2(marker, O_CREAT | O_WRONLY | O_TRUNC, 0600);
        on_exit unlink(marker);
        # the app's own error
        assertThrows("JAVASCRIPT-EXCEPTION", "the load of " + Loads + " failed", \locate(), (Loads,));
        # the program goes on with its other apps
        hash<auto> first = locate(First);
        assertNeq(master, first.program);
        assertEq(1, first.loads);
        # a call after the error tries again
        unlink(marker);
        hash<auto> rv = locate(Loads);
        assertEq({"program": first.program, "loads": 1}, rv);
    }

    directEventTest() {
        Events events(First);
        on_exit events.stop();
        string program = events.next().program;
        assertNeq(master, program);
        if (program == master) {
            # the call below would wait for the event function (qoretechnologies/qore#10082)
            return;
        }
        # the catalogue's own program answers while the event function runs
        assertEq(master, locate(First).program);
    }

    directEventsTest(bool in_order) {
        # the hook is the module's: a module without debugging has none
        if (!JavaScriptProgramProxy::testHooksActive()) {
            testSkip("the test hooks need the module with debugging enabled (--enable-debug)");
        }
        Queue programs();
        TypeScriptActionDataProviderBase::setTestEventProgramHook(sub (V8::JavaScriptProgram pgm) {
            programs.push(pgm);
        });
        on_exit TypeScriptActionDataProviderBase::setTestEventProgramHook();

        Events first(First);
        on_exit first.stop();
        string first_id = first.next().program;
        assertNeq(master, first_id);
        if (first_id == master) {
            # the call below would wait for the event function (qoretechnologies/qore#10082)
            return;
        }
        V8::JavaScriptProgram first_pgm = programs.get(1m);
        # a call of the same catalogue, and a second event function of the same app
        assertEq({"program": master, "loads": 1}, locate(First));
        Events second(First);
        on_exit second.stop();
        string second_id = second.next().program;
        V8::JavaScriptProgram second_pgm = programs.get(1m);
        assertEq(0, programs.size());
        assertEq(3, (map {$1: True}, (master, first_id, second_id)).size(), "three programs");

        list<auto> order = in_order ? ((first, first_pgm), (second, second_pgm))
            : ((second, second_pgm), (first, first_pgm));
        foreach list<auto> stopped in (order) {
            assertFalse(stopped[1].isTerminated());
            stopped[0].stop();
            # the program of an event function that stopped is ended and no pool's
            assertTrue(stopped[1].isTerminated());
            assertThrows("ACTION-ERROR", \JavaScriptProgramPool::getPool(), (stopped[1], \in_order));
            # the other one goes on
            if ($# == 0) {
                assertFalse(order[1][1].isTerminated());
                assertEq(master, locate(First).program);
            }
        }
        assertEq(0, programs.size());
    }

    directSharedEventTest() {
        if (!JavaScriptProgramProxy::testHooksActive()) {
            testSkip("the test hooks need the module with debugging enabled (--enable-debug)");
        }
        # the pool's initialization registers nothing: the app is registered in the pool's program afterwards
        string script = "var exports = {};
globalThis.program = String(Math.random());
// as a catalogue's
globalThis.runWithTimeout = (p, ms) => p;
// calls a function of the caller while the caller's thread is in the program
globalThis.run = (f) => f();
const fs = require('fs');
const text = (n) => ({display_name: n, short_desc: n, desc: n});
exports.actionsCatalogue = {registerAppActions: (api) => {
    api.registerApp({name: 'SharedEvents', ...text('SharedEvents'), groups: ['Other'], logo: 'PHN2Zy8+',
        logo_file_name: 'test.svg', logo_mime_type: 'image/svg+xml',
        rest: {data: 'json', url: 'tsrest-sharedevents://app.example', oauth2_grant_type: 'none'}});
    api.registerAction({app: 'SharedEvents', action: 'events', ...text('events'), action_code: 1,
        event_function: async (ctx, update, should_stop) => {
            update({program});
            while (!should_stop()) {
                await new Promise((resolve) => setTimeout(resolve, 10));
            }
        },
        event_info: {desc: 'events', type: {type: 'hash', fields: {program: {type: 'string',
            display_name: 'p', short_desc: 'p', desc: 'p'}}}}});
    api.registerAction({app: 'SharedEvents', action: 'where', ...text('where'), action_code: 2,
        api_function: async () => ({program})});
    // tells the test through a pipe when the thread that waits for its result has the program, and returns when the
    // test writes to another one
    api.registerAction({app: 'SharedEvents', action: 'hold', ...text('hold'), action_code: 2,
        api_function: async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
            await fs.promises.writeFile('FIFO_DIR/holding', 'x');
            await fs.promises.readFile('FIFO_DIR/release');
            return {program};
        }});
}};
";
        string fifo_dir = getenv("QORE_V8_TEST_APP_DIR") + "/fifo";
        script = replace(script, "FIFO_DIR", fifo_dir);
        JavaScriptProgramPool pool(script, getenv("QORE_V8_TEST_APP_DIR") + "/shared-events.js",
            sub (V8::JavaScriptProgram pgm) {});
        pool.getProgram().getGlobal().exports.actionsCatalogue.registerAppActions(
            TypeScriptActionInterface::getInterface());
        TypeScriptActionInterface::initApp("SharedEvents", True);
        string shared = pool.getProgram().getGlobal().program;

        Queue programs();
        TypeScriptActionDataProviderBase::setTestEventProgramHook(sub (V8::JavaScriptProgram pgm) {
            programs.push(pgm);
        });
        on_exit TypeScriptActionDataProviderBase::setTestEventProgramHook();
        CaptureAppender capture();
        capture.open();
        Logger logger("on-demand-app-programs", LoggerLevel::LevelAll);
        logger.addAppender(capture);
        TypeScriptActionInterface::registerLogger(logger);
        # the event function runs in the catalogue's program, as without this module's programs, also the second time
        foreach int i in (xrange(2)) {
            Events events("SharedEvents");
            on_exit events.stop();
            assertEq(shared, events.next().program, sprintf("start %d", i + 1));
            # each start warns that the catalogue's program is held
            list<string> warned = ();
            while (capture.lines.size()) {
                string line = capture.lines.get();
                if (line =~ /so it runs in the catalogue's program, which is held while the event function runs/) {
                    warned += line;
                }
            }
            assertEq(1, warned.size(), sprintf("start %d: %y", i + 1, warned));
            assertRegex("app \"SharedEvents\"", warned[0] ?? "", sprintf("start %d", i + 1));
            if (i) {
                continue;
            }
            # a call of the catalogue waits for its program, which the event function holds, until the call's time
            # limit (qoretechnologies/qore#10082)
            date limit = TypeScriptActionInterface::getCallTimeout();
            TypeScriptActionInterface::setCallTimeout(1s);
            on_exit TypeScriptActionInterface::setCallTimeout(limit);
            date start = now_us();
            assertThrows("JAVASCRIPT-PROGRAM-BUSY", sub () { provider("SharedEvents", "where").doRequest({}); });
            assertTrue(now_us() - start >= 1s, "not before the limit");
            # a call that waits for the program ends when its thread is cancelled, at its first wait
            if (existsFunction("V8::dbg_gate_wait_hook")) {
                Queue waiting();
                call_function("V8::dbg_gate_wait_hook", sub () { waiting.push(gettid()); });
                on_exit call_function("V8::dbg_gate_wait_hook");
                TypeScriptActionInterface::setCallTimeout(1h);
                Queue result();
                int tid = background sub () {
                    try {
                        result.push(provider("SharedEvents", "where").doRequest({}));
                    } catch (hash<ExceptionInfo> ex) {
                        result.push(ex.err);
                    }
                }();
                assertEq(tid, waiting.get(1m));
                assertTrue(cancel_thread(tid, "test"));
                assertEq("THREAD-CANCELLED", result.get(1m));
                assertEq(0, waiting.size(), "no second wait");
            }
        }
        assertEq(0, programs.size());
        # the catalogue's program answers when no event function holds it
        assertEq({"program": shared}, provider("SharedEvents", "where").doRequest({}));

        # a call that has its result does not wait for the thread that gets the program next, such as one of an event
        # function: its values are converted while its waiting thread has the program, and the pass of the loop after
        # the call is skipped
        if (!existsFunction("V8::dbg_gate_wait_hook")) {
            return;
        }
        mkdir(fifo_dir);
        foreach string fifo in (("holding", "release")) {
            assertEq(0, mkfifo(fifo_dir + "/" + fifo));
        }
        V8::JavaScriptObject global = pool.getProgram().getGlobal();
        Queue waiting();
        call_function("V8::dbg_gate_wait_hook", sub () { waiting.push(gettid()); });
        on_exit call_function("V8::dbg_gate_wait_hook");
        Queue result();
        background sub () {
            try {
                result.push(provider("SharedEvents", "hold").doRequest({}));
            } catch (hash<ExceptionInfo> ex) {
                result.push(ex.err);
            }
        }();
        # the thread that waits for the call's result has the program
        {
            # read in another thread, so that the test waits for the writer at most a minute
            string holding = fifo_dir + "/holding";
            Queue hq();
            background sub () {
                try {
                    ReadOnlyFile f(holding);
                    hq.push(f.read(-1));
                } catch (hash<ExceptionInfo> ex) {
                    hq.push(ex.err);
                }
            }();
            *string got;
            try {
                got = hq.get(1m);
            } catch (hash<ExceptionInfo> ex) {
                # the reader is let go: it gets an end of the file
                File w();
                w.open2(holding, O_WRONLY | O_NONBLOCK);
            }
            assertEq("x", got);
        }
        # another thread waits for the program, and gets it next
        Counter held(1);
        Counter release(1);
        on_exit if (release.getCount()) {
            release.dec();
        }
        int tid = background sub () {
            global.run(sub () {
                held.dec();
                release.waitForZero();
            });
        }();
        assertEq(tid, waiting.get(1m));
        {
            File f();
            f.open2(fifo_dir + "/release", O_WRONLY);
            f.write("x");
        }
        assertEq(0, held.waitForZero(1m));
        # the call returns while the other thread has the program
        assertEq({"program": shared}, result.get(1m));
        release.dec();
    }

    directFailingEventTest() {
        if (!JavaScriptProgramProxy::testHooksActive()) {
            testSkip("the test hooks need the module with debugging enabled (--enable-debug)");
        }
        Queue programs();
        TypeScriptActionDataProviderBase::setTestEventProgramHook(sub (V8::JavaScriptProgram pgm) {
            programs.push(pgm);
        });
        on_exit TypeScriptActionDataProviderBase::setTestEventProgramHook();

        AbstractDataProvider events = provider(First, "failing-events");
        EventObserver observer();
        events.registerObserver(observer);
        events.observersReady();
        on_exit events.stopEvents();
        string program = observer.next().program;
        assertNeq(master, program);
        if (program == master) {
            return;
        }
        V8::JavaScriptProgram pgm = programs.get(1m);
        # the function has ended with its error: the stop only waits for the thread of the events, which ended the
        # program on its way out
        events.stopEvents();
        # the program of the function is ended and no pool's, as after an ordinary stop
        assertTrue(pgm.isTerminated());
        bool first;
        assertThrows("ACTION-ERROR", \JavaScriptProgramPool::getPool(), (pgm, \first));
        assertEq(0, programs.size());
        # the catalogue's program goes on
        assertEq(master, locate(First).program);
    }

    directLoadPathTest() {
        if (!JavaScriptProgramProxy::testHooksActive()) {
            testSkip("the test hooks need the module with debugging enabled (--enable-debug)");
        }
        # the app is in the catalogue's program, but has no load path: no other program can load it
        string path = getenv("QORE_V8_TEST_APP_DIR") + "/late";
        assertEq(NOTHING, TypeScriptActionInterface::getAppLoadPath(Late));
        TypeScriptActionInterface::getAppPool(First).getProgram().getGlobal().exports.actionsCatalogue
            .loadAppFromPath(TypeScriptActionInterface::getInterface(), path);
        TypeScriptActionInterface::initApp(Late, True);

        Queue programs();
        TypeScriptActionDataProviderBase::setTestEventProgramHook(sub (V8::JavaScriptProgram pgm) {
            programs.push(pgm);
        });
        on_exit TypeScriptActionDataProviderBase::setTestEventProgramHook();
        {
            Events events(Late);
            on_exit events.stop();
            assertEq(master, events.next().program, "without a load path");
        }
        assertEq(0, programs.size());

        # with the load path, the next start has a program of its own
        TypeScriptActionInterface::recordAppLoadPath(Late, path);
        Events events(Late);
        on_exit events.stop();
        string program = events.next().program;
        assertNeq(master, program, "with the load path");
        if (program == master) {
            return;
        }
        V8::JavaScriptProgram pgm = programs.get(1m);
        assertFalse(pgm.isTerminated());
        events.stop();
        assertTrue(pgm.isTerminated());
    }

    private startPool() {
        TypeScriptActionInterface::setInProcessServer(new JavaScriptInProcessPool(
            TypeScriptActionInterface::getAppPool(First), 1));
    }

    private static AbstractDataProvider provider(string app, string action) {
        TypeScriptAppRestConnection conn({"name": app.lwr(), "url": "tsrest-" + app.lwr() + "://app.example"});
        return conn.getDataProvider().getChildProviderEx(action);
    }

    private static hash<auto> locate(string app) {
        return OnDemandAppProgramsTest::provider(app, "where").doRequest({});
    }
}
