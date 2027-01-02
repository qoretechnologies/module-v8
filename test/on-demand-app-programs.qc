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

#! Starts another event provider when it gets its first event, in the thread that runs the app's code
class StartingObserver inherits EventObserver {
    public {
        #! gets "started", or the error of the start
        Queue starts();

        #! the thread that runs the app's code
        *int tid;
    }

    private {
        AbstractDataProvider other;
        #! called after the start
        *code after;
        bool called = False;
    }

    constructor(AbstractDataProvider other, *code after) {
        self.other = other;
        self.after = after;
    }

    update(string event_id, hash<auto> data_) {
        if (!called) {
            called = True;
            tid = gettid();
            starts.push(OnDemandAppProgramsTest::start(other));
            if (after) {
                after();
            }
        }
        q.push(data_);
    }
}

#! Tells when the thread that has the object ends
class ThreadEnd {
    private {
        Queue q;
    }

    constructor(Queue q) {
        self.q = q;
    }

    destructor() {
        q.push("thread");
    }
}

thread_local *ThreadEnd thread_end;

#! Gives the TID of the thread that runs the event function, and tells when this thread ends
class TidObserver inherits DataProvider::Observer {
    private {
        Queue tids;
        Queue ends;
    }

    constructor(Queue tids, Queue ends) {
        self.tids = tids;
        self.ends = ends;
    }

    update(string event_id, hash<auto> data_) {
        thread_end = new ThreadEnd(ends);
        tids.push(gettid());
    }
}

#! Tells when the thread of an event function ends, and keeps the errors
class RunEndAppender inherits LoggerAppenderWithLayout {
    public {
        Queue ended();
        list<string> errors = ();
    }

    constructor() : LoggerAppenderWithLayout("run-end", new LoggerLayoutPattern("%p %m")) {
        open();
    }

    processEventImpl(int type, auto params) {
        if (type == EVENT_LOG) {
            if (params =~ /^ERROR /) {
                errors += sprintf("%s", params);
            } else if (params =~ /Terminated JavaScript I\/O event thread/) {
                ended.push("run");
            }
        }
    }
}

#! A logger that fails from a given time on
class FailingLogger inherits Logger {
    public {
        bool fail = False;
    }

    constructor() : Logger("failing", LoggerLevel::getLevelAll()) {
    }

    logArgs(LoggerLevel level, string msg, *softlist<auto> args) {
        if (fail) {
            throw "TEST-LOGGER-ERROR", "the logger fails";
        }
    }
}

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

#! The events of an event provider of an app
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
        #! a made-up token, which no message of an error may have
        const Token = "made-up-token-4711";

        #! the program of the master catalogue
        string master;
    }

    constructor() : Test("on-demand-app-programs", "1.0", \ARGV) {
        addTestCase("the apps are loaded in the catalogue's program", \directTest());
        addTestCase("the in-process pool: an action of an app loaded on demand", \poolActionTest());
        addTestCase("the in-process pool: the event function of an app loaded on demand", \poolEventTest());
        addTestCase("the in-process pool: two apps in one program", \poolTwoAppsTest());
        addTestCase("the in-process pool: an app whose load fails", \poolLoadFailsTest());
        addTestCase("the in-process pool: code that an event function calls starts a provider while the pool is full",
            \nestedStartTest(), True);
        addTestCase("the in-process pool: a start while the pool is full", \fullPoolStartTest());
        addTestCase("the in-process pool: a late error whose provider's logger fails", \loggerTest(), True);
        addTestCase("the in-process pool: a late error of a provider without a logger", \loggerTest(), False);
        addTestCase("direct mode: a cancelled event function that was not stopped", \cancelledEventTest(), False);
        addTestCase("direct mode: a cancelled event function that is being stopped", \cancelledEventTest(), True);
        addTestCase("the in-process pool: a stop ends the wait of an event function for a program", \stopWaitTest());
        addTestCase("the in-process pool: a stop while a program becomes free", \stopFreePlaceTest());
        addTestCase("the in-process pool: a stop ends only the wait of its own event function", \stopOtherTest());
        addTestCase("direct mode: the event function runs in a program of its own", \directEventTest());
        addTestCase("direct mode: a call and a second event function while one runs, stopped in its order",
            \directEventsTest(), True);
        addTestCase("direct mode: a call and a second event function while one runs, stopped in the other order",
            \directEventsTest(), False);
        addTestCase("direct mode: an event function that the pool's programs do not have", \directSharedEventTest());
        addTestCase("direct mode: code that an event function in the catalogue's program calls starts a provider there",
            \nestedStartTest(), False);
        addTestCase("direct mode: an error at once in the catalogue's program is late", \sharedErrorTest());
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

    #! Starts a provider; returns "started", or the error
    static string start(AbstractDataProvider events) {
        try {
            events.observersReady();
            return "started";
        } catch (hash<ExceptionInfo> ex) {
            return sprintf("%s: %s", ex.err, ex.desc);
        }
    }

    #! Returns the error of a start in a thread of its own, or "started"
    private static string startInThread(AbstractDataProvider events) {
        Queue q();
        background sub () { q.push(OnDemandAppProgramsTest::start(events)); }();
        return q.get(1m);
    }

    #! Code that an event function calls starts another event provider, whose event function needs the same program
    /** The start returns while this code has the program, and both event functions run

        @param pool True for a pool with one program, False for the catalogue's program
    */
    nestedStartTest(bool pool) {
        string app = pool ? First : "SharedEvents";
        if (pool) {
            startPool();
        }
        AbstractDataProvider second = provider(app, "events");
        EventObserver second_observer();
        second.registerObserver(second_observer);
        AbstractDataProvider first = provider(app, "events");
        # how many events the second one has when its start has returned: no other thread can be in the program then
        Queue sizes();
        StartingObserver observer(second, sub () { sizes.push(second_observer.q.size()); });
        first.registerObserver(observer);
        on_exit {
            # in this order: in the pool, the second one gets the program when the first one has ended
            first.stopEvents();
            second.stopEvents();
        }
        # ends a start that waits for its own caller, so that the stops above return
        on_error if (observer.tid) {
            cancel_thread(observer.tid);
        }
        assertEq("started", startInThread(first));
        assertEq("started", observer.starts.get(1m), "the start by code that has the program");
        assertEq(0, sizes.get(1m), "the start has returned before the event function was called");
        string program = observer.next().program;
        assertTrue(first.isActive());
        assertTrue(second.isActive());
        if (pool) {
            # the first event function keeps the program until it ends
            assertTrue(second_observer.q.empty());
            first.stopEvents();
            assertEq(program, second_observer.next().program);
        } else {
            # the first one gives the catalogue's program free while it waits for its timer: both run
            assertEq(program, second_observer.next().program);
            assertTrue(first.isActive());
        }
        assertTrue(second.isActive());
    }

    #! Checks that an error of an event function was logged once, with what names the provider, and without the login
    private checkLogged(list<string> lines, string app, string action, string error) {
        list<string> found = select lines, $1.find("have ended with an error") >= 0;
        assertEq(1, found.size(), sprintf("%y", lines));
        assertRegex(sprintf("data provider \"%s\" for connection \"%s\" \\(app \"%s\", action \"%s\"\\) have ended "
            "with an error: [A-Z-]+: .*%s", action, app.lwr(), app, action, error), found[0]);
        assertNRegex(Token, found[0]);
        assertNRegex("\n", found[0]);
    }

    #! The logger of the provider fails, or there is none: the module's has the error, and the thread ends normally
    loggerTest(bool fails) {
        startPool();
        CaptureAppender capture();
        capture.open();
        Logger module_logger("on-demand-app-programs", LoggerLevel::LevelAll);
        module_logger.addAppender(capture);
        TypeScriptActionInterface::registerLogger(module_logger);
        AbstractDataProvider first = provider(First, "events");
        EventObserver observer();
        first.registerObserver(observer);
        AbstractDataProvider second = provider(First, "failing-at-once");
        FailingLogger logger();
        second.setLogger(fails ? logger : NOTHING);
        on_exit {
            first.stopEvents();
            second.stopEvents();
        }
        assertEq("started", startInThread(first));
        string program = observer.next().program;
        # waits for the program
        assertEq("started", startInThread(second));
        logger.fail = True;
        first.stopEvents();
        # the call gets the program after the event function: its thread has given it back
        assertEq(program, locate(First).program);
        # waits for the end of the thread
        second.stopEvents();
        assertFalse(second.isActive());
        list<string> lines = ();
        while (capture.lines.size()) {
            lines += capture.lines.get();
        }
        checkLogged(lines, First, "failing-at-once", "the events failed at once for <masked>");
    }

    #! A cancellation is logged as an error if the provider was not stopped
    cancelledEventTest(bool stopped) {
        # "endless" does not see the stop
        AbstractDataProvider events = provider(First, "endless");
        Queue tids();
        RunEndAppender log();
        events.registerObserver(new TidObserver(tids, log.ended));
        Logger logger("run-end", LoggerLevel::LevelAll);
        logger.addAppender(log);
        events.setLogger(logger);
        assertEq("started", startInThread(events));
        int tid = tids.get(1m);
        Queue stops();
        if (stopped) {
            background sub () { stops.push(OnDemandAppProgramsTest::stopInThread(events)); }();
            # nothing tells that the run has been told to stop: the state is read until then
            date end = now_us() + 1m;
            while (!events.isStopping()) {
                if (now_us() > end) {
                    throw "TEST-ERROR", "the stop does not reach the run";
                }
                usleep(1ms);
            }
        }
        assertTrue(cancel_thread(tid, "test"));
        # the run ends before its thread does
        string first = log.ended.get(1m);
        if (first != "run") {
            # every stop would wait for ever for the end of the run, also that of the destructor: nothing after this can
            # end the test
            printf("FAILURE: the thread of the event function has ended, and its run has not\n");
            exit(1);
        }
        if (stopped) {
            assertEq("stopped", stops.get(1m));
            assertEq((), (select log.errors, $1.find("have ended with an error") >= 0));
        } else {
            checkLogged(log.errors, First, "endless", "cancelled");
            events.stopEvents();
        }
        assertFalse(events.isActive());
    }

    #! A start returns when the only program of the pool is in use; an error of the event function is late then
    fullPoolStartTest() {
        startPool();
        foreach string action in (("events", "failing-at-once")) {
            AbstractDataProvider first = provider(First, "events");
            EventObserver observer();
            first.registerObserver(observer);
            AbstractDataProvider second = provider(First, action);
            EventObserver second_observer();
            second.registerObserver(second_observer);
            RunEndAppender log();
            Logger logger("run-end", LoggerLevel::LevelAll);
            logger.addAppender(log);
            second.setLogger(logger);
            on_exit {
                first.stopEvents();
                second.stopEvents();
            }
            assertEq("started", startInThread(first));
            string program = observer.next().program;
            assertEq("started", startInThread(second), action);
            assertTrue(second.isActive(), action);
            first.stopEvents();
            if (action == "events") {
                assertEq(program, second_observer.next().program);
                assertTrue(second.isActive());
            } else {
                assertEq("run", log.ended.get(1m));
                assertFalse(second.isActive());
                checkLogged(log.errors, First, action, "the events failed at once");
            }
        }
        # with a free program, the start raises the error
        assertRegex("^EVENT-THREAD-ERROR: .*the events failed at once",
            startInThread(provider(First, "failing-at-once")));
    }

    #! Returns a provider of events with its observer
    private static hash<auto> events(*EventObserver observer) {
        hash<auto> rv = {"prov": provider(First, "events"), "observer": observer ?? new EventObserver()};
        rv.prov.registerObserver(rv.observer);
        return rv;
    }

    #! Stops a provider in a thread of its own; returns "stopped", or the error
    private static string stopInThread(AbstractDataProvider events) {
        Queue q();
        background sub () {
            try {
                events.stopEvents();
                q.push("stopped");
            } catch (hash<ExceptionInfo> ex) {
                q.push(sprintf("%s: %s", ex.err, ex.desc));
            }
        }();
        return q.get(1m);
    }

    #! Sets a pool with one program; the queue gets an entry when a thread waits for a program
    private Queue startWatchedPool() {
        JavaScriptInProcessPool pool(TypeScriptActionInterface::getAppPool(First), 1);
        Queue waits();
        # when the next thread has the lock of the pool, this one waits
        pool.setWaitObserver(sub (int count) { waits.push(count); });
        TypeScriptActionInterface::setInProcessServer(pool);
        return waits;
    }

    #! The code that stops the waiting event function has the program that it waits for
    stopWaitTest() {
        Queue waits = startWatchedPool();
        hash<auto> second = OnDemandAppProgramsTest::events();
        Queue stops();
        hash<auto> first = OnDemandAppProgramsTest::events(new StartingObserver(second.prov, sub () {
            waits.get(1m);
            stops.push(OnDemandAppProgramsTest::stopInThread(second.prov));
        }));
        on_exit first.prov.stopEvents();
        assertEq("started", startInThread(first.prov));
        assertEq("started", first.observer.starts.get(1m));
        # the event function that has the program still runs
        assertEq("stopped", stops.get(1m));
        assertTrue(first.prov.isActive());
        assertFalse(second.prov.isActive());
        string program = first.observer.next().program;
        first.prov.stopEvents();
        # the stopped one was never called, and the program is free
        assertEq(program, locate(First).program);
        assertTrue(second.observer.q.empty());
        # it can be started again
        assertEq("started", startInThread(second.prov));
        assertEq(program, second.observer.next().program);
        second.prov.stopEvents();
    }

    #! A stop and the release of the only program at the same time: the program is not lost, whoever comes first
    stopFreePlaceTest() {
        Queue waits = startWatchedPool();
        foreach int i in (xrange(20)) {
            hash<auto> first = OnDemandAppProgramsTest::events();
            hash<auto> second = OnDemandAppProgramsTest::events();
            # also if an assertion fails: an event function would keep the only program
            on_exit {
                second.prov.stopEvents();
                first.prov.stopEvents();
            }
            assertEq("started", startInThread(first.prov));
            string program = first.observer.next().program;
            assertEq("started", startInThread(second.prov));
            waits.get(1m);
            # a third thread waits for the program as well: it gets it in each case
            Queue third();
            background sub () {
                try {
                    third.push(OnDemandAppProgramsTest::locate(First).program);
                } catch (hash<ExceptionInfo> ex) {
                    third.push(ex.err);
                }
            }();
            waits.get(1m);
            Counter go(1);
            Queue stops();
            foreach AbstractDataProvider prov in ((first.prov, second.prov)) {
                AbstractDataProvider stopped = prov;
                background sub () {
                    go.waitForZero();
                    stops.push(OnDemandAppProgramsTest::stopInThread(stopped));
                }();
            }
            go.dec();
            assertEq(("stopped", "stopped"), (stops.get(1m), stops.get(1m)), sprintf("round %d", i));
            assertEq(program, third.get(1m), sprintf("round %d", i));
            assertFalse(first.prov.isActive() || second.prov.isActive(), sprintf("round %d", i));
        }
    }

    #! Another event function that waits for the same program goes on waiting, and gets it
    stopOtherTest() {
        Queue waits = startWatchedPool();
        hash<auto> first = OnDemandAppProgramsTest::events();
        hash<auto> second = OnDemandAppProgramsTest::events();
        hash<auto> third = OnDemandAppProgramsTest::events();
        on_exit {
            first.prov.stopEvents();
            third.prov.stopEvents();
        }
        assertEq("started", startInThread(first.prov));
        string program = first.observer.next().program;
        foreach hash<auto> h in ((second, third)) {
            assertEq("started", startInThread(h.prov));
            waits.get(1m);
        }
        assertEq("stopped", stopInThread(second.prov));
        assertFalse(second.prov.isActive());
        assertTrue(third.prov.isActive());
        assertTrue(third.observer.q.empty());
        first.prov.stopEvents();
        assertEq(program, third.observer.next().program);
        assertTrue(second.observer.q.empty());
    }

    #! The start of an event function in the catalogue's program does not wait for it: an error is late
    sharedErrorTest() {
        AbstractDataProvider events = provider("SharedEvents", "failing-at-once");
        RunEndAppender log();
        Logger logger("run-end", LoggerLevel::LevelAll);
        logger.addAppender(log);
        events.setLogger(logger);
        assertEq("started", startInThread(events));
        assertEq("run", log.ended.get(1m));
        assertFalse(events.isActive());
        checkLogged(log.errors, "SharedEvents", "failing-at-once", "the events failed at once");
        # in a program of its own, the start raises the error
        assertRegex("^EVENT-THREAD-ERROR: .*the events failed at once",
            startInThread(provider(First, "failing-at-once")));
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
    api.registerAction({app: 'SharedEvents', action: 'failing-at-once', ...text('failing-at-once'), action_code: 1,
        event_function: async (ctx) => {
            throw new Error('the events failed at once for ' + (ctx.conn_opts?.token ?? 'no token'));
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
        RunEndAppender log();
        Logger logger("run-end", LoggerLevel::LevelAll);
        logger.addAppender(log);
        events.setLogger(logger);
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
        assertEq("run", log.ended.get(1m));
        checkLogged(log.errors, First, "failing-events", "the events failed");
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
        TypeScriptAppRestConnection conn({"name": app.lwr(), "url": "tsrest-" + app.lwr() + "://app.example",
            "opts": {"token": Token}});
        return conn.getDataProvider().getChildProviderEx(action);
    }

    private static hash<auto> locate(string app) {
        return OnDemandAppProgramsTest::provider(app, "where").doRequest({});
    }
}
