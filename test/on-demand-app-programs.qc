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

class OnDemandAppProgramsTest inherits QUnit::Test {
    private {
        const First = "OnDemandFirst";
        const Second = "OnDemandSecond";
        const Loads = "OnDemandLoads";

        #! the program of the master catalogue
        string master;
    }

    constructor() : Test("on-demand-app-programs", "1.0", \ARGV) {
        addTestCase("the apps are loaded in the catalogue's program", \directTest());
        addTestCase("the in-process pool: an action of an app loaded on demand", \poolActionTest());
        addTestCase("the in-process pool: the event function of an app loaded on demand", \poolEventTest());
        addTestCase("the in-process pool: two apps in one program", \poolTwoAppsTest());
        addTestCase("the in-process pool: an app whose load fails", \poolLoadFailsTest());
        set_return_value(main());
    }

    globalSetUp() {
        map TypeScriptActionInterface::initApp($1, True), (First, Second, Loads);
    }

    globalTearDown() {
        TypeScriptActionInterface::shutdownInProcessServer();
    }

    setUp() {
        TypeScriptActionInterface::shutdownInProcessServer();
    }

    directTest() {
        hash<auto> rv = locate(First);
        assertEq(1, rv.loads);
        master = rv.program;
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
