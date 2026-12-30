# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
#
# The test of host-search.qtest, which writes the catalogue and parses this file
%modern
%no-child-restrictions

%requires QUnit
%requires FsUtil
%requires Logger
%requires ConnectionProvider
%requires DataProvider
%requires TypeScriptActionInterface
%exec-class HostSearchTest

#! Calls a function in the thread that logs a message of the module, before the module goes on
class MessageHook inherits LoggerAppenderWithLayout {
    private {
        *string pattern;
        *code func;
    }

    constructor() : LoggerAppenderWithLayout("hook", new LoggerLayoutPattern("%m")) {
    }

    #! Calls the function once, for the first message that matches the pattern
    set(string pattern, code func) {
        self.pattern = pattern;
        self.func = func;
    }

    processEventImpl(int type, auto params) {
        if (type == EVENT_LOG && func && regex(params, pattern)) {
            (remove func)();
        }
    }
}

class HostSearchTest inherits QUnit::Test {
    private {
        MessageHook hook();

        #! the options of a service's program: no process control
        const ServiceOptions = PO_MODERN | PO_REQUIRE_OUR | PO_NO_TOP_LEVEL_STATEMENTS | PO_NO_THREAD_CONTROL
            | PO_NO_PROCESS_CONTROL | PO_NO_INHERIT_USER_FUNC_VARIANTS | PO_NO_INHERIT_GLOBAL_VARS
            | PO_NO_INHERIT_USER_CLASSES | PO_NO_INHERIT_USER_HASHDECLS | PO_ALLOW_WEAK_REFERENCES
            | PO_NO_INHERIT_PROGRAM_DATA;

        const CallerCode = "
hash<auto> sub attempt(code c) {
    try {
        return {'v': c()};
    } catch (hash<ExceptionInfo> ex) {
        return {'err': ex.err, 'desc': ex.desc, 'arg': ex.arg, 'next': ex.next.err};
    }
}
hash<auto> sub call(DataProvider::AbstractDataProvider prov) {
    return attempt(auto sub () { return prov.doRequest({}); });
}
hash<auto> sub search(DataProvider::AbstractDataProvider prov, *hash<auto> where_cond, *hash<auto> options) {
    return attempt(auto sub () { return map $1, prov.searchRecords(where_cond, options); });
}
hash<auto> sub searchFor(DataProvider::AbstractDataProvider prov, hash<DataProvider::DataProviderExpression> exp) {
    return attempt(auto sub () { return map $1, prov.searchRecords(exp); });
}
hash<auto> sub bulk(DataProvider::AbstractDataProvider prov, int size, *hash<auto> options) {
    *hash<auto> none;
    return attempt(auto sub () { return prov.searchRecordsBulk(size, none, options); });
}
hash<auto> sub next(object search) {
    return attempt(auto sub () { return search.getValue(); });
}
hash<auto> sub connect(hash<auto> config) {
    return attempt(auto sub () { return new TypeScriptActionInterface::TypeScriptAppRestConnection(config); });
}
auto sub run(code c) {
    return call_function(c);
}
hash<auto> sub firstUse(string app) {
    return attempt(auto sub () {
        return TypeScriptActionInterface::TypeScriptActionInterface::getAppDataProvider(app).getName();
    });
}
";
        #! for an answer that must come while a search is held
        const Guard = 20s;

        #! where the catalogue's functions meet the test
        string dir = getenv("QORE_V8_TEST_SEARCH_DIR");
        hash<string, Program> callers;
        list<string> fresh;
    }

    constructor() : Test("host-search", "1.0", \ARGV) {
        Logger logger("test", LoggerLevel::getLevelInfo());
        hook.open();
        logger.addAppender(hook);
        DataProvider::setGlobalLogger(logger);
        SandboxManager service();
        service.setNetworkDefaultPolicy(True);
        service.setFilesystemDefaultPolicy(True);
        service.setUncontrolledApiPolicy(True);
        SandboxManager workspace();
        workspace.setNetworkDefaultPolicy(True);
        workspace.setFilesystemDefaultPolicy(True);
        workspace.setIsolationDomain("a");
        callers = {
            "a service": caller(ServiceOptions, service),
            "code without a sandbox": caller(PO_NEW_STYLE | PO_NO_CHILD_PO_RESTRICTIONS),
            "a workspace": caller(ServiceOptions, workspace),
        };
        TenantActionRunner::setTenantContextResolver(*hash<auto> sub (AbstractConnection conn) {
            return conn.name == "limited" ? {"tenant": "a", "connection": conn.name} : NOTHING;
        });
        TenantActionRunner::setTrustedCallSandbox(auto sub (hash<TsTenantContext> ctx, code call) {
            return callers."a workspace".callFunction("run", call);
        });
        map TypeScriptActionInterface::initApp($1, True), ("search-one", "search-two");
        fresh = map $1, TypeScriptActionInterface::getPendingApps(), $1 =~ /^first/i;

        # no server is used yet: the child processes do not know the apps of the index
        map addTestCase("the first use of an app is one of a workspace, then one of " + $1, \firstUseTest(), $1),
            ("a service", "code without a sandbox");
        foreach string way in ("pool", "server") {
            addTestCase(way + ": start", \startTest(), way);
            foreach string who in ("a service", "code without a sandbox") {
                # a program of the in-process pool is free again when the search has started, and a call that gets it
                # waits for the read
                foreach string table in (way == "pool" ? ("held",) : ("held", "held-reading")) {
                    addTestCase(sprintf("%s: nothing waits for a search of %s (%s)", way, who, table), \heldTest(),
                        (way, who, table));
                }
                addTestCase(sprintf("%s: the records of a search of %s", way, who), \recordsTest(), (way, who));
                addTestCase(sprintf("%s: the errors of a search of %s", way, who), \errorsTest(), who);
            }
            addTestCase(way + ": the size of the criteria", \sizeTest(), way);
            addTestCase(way + ": a search that is not read to its end", \abandonedTest(), way);
        }
        addTestCase("server: the child process of a search ends", \endedTest());
        foreach string who in ("a service", "code without a sandbox") {
            addTestCase("server: the server is stopped during a search of " + who, \stoppedTest(), who);
            addTestCase("server: the server is stopped when a search of " + who + " has got its first records",
                \stoppedAtStartTest(), who);
        }
        addTestCase("server: a search of a service whose call is cancelled when the records have arrived",
            \cancelledTest());
        addTestCase("server: a search of a service that a limit of the sandbox ends", \limitTest());
        addTestCase("server: a workspace gets no records from a search of the main system", \workspaceTest());
        addTestCase("server: a search of a service with a workspace's connection", \workspaceConnectionTest());
        set_return_value(main());
    }

    globalTearDown() {
        TypeScriptActionInterface::disableServerOnDemand();
        TypeScriptActionInterface::shutdownServer();
    }

    private Program caller(int options, *SandboxManager sm) {
        Program rv(options);
        rv.loadModule("DataProvider");
        rv.loadModule("TypeScriptActionInterface");
        rv.parse(CallerCode, "caller");
        if (sm) {
            rv.setSandboxManager(sm);
        }
        return rv;
    }

    #! Returns a data provider of a connection; the connection "limited" is the one of workspace "a"
    private AbstractDataProvider provider(string path, string app = "search-one", string name = "host") {
        TypeScriptAppRestConnection conn({"name": name, "url": "tsrest-" + app + "://127.0.0.1",
            "opts": {"token": "made-up"}});
        return conn.getDataProvider().getChildProviderPath(path);
    }

    #! Calls a function of a caller in a thread; its answer is in the queue
    private Queue run(string who, string func, auto arg, *File pipe) {
        Queue q();
        background sub () {
            hash<auto> h;
            try {
                h = callers{who}.callFunction(func, arg);
            } catch (hash<ExceptionInfo> ex) {
                h = {"err": ex.err, "desc": ex.desc};
            }
            if (h.err && pipe) {
                pipe.write("e");
            }
            q.push(h);
        }();
        return q;
    }

    startTest(string way) {
        if (way == "pool") {
            TypeScriptActionInterface::startInProcessServerOnDemand();
        } else {
            TypeScriptActionInterface::disableInProcessServerOnDemand();
            TypeScriptActionInterface::shutdownInProcessServer();
            TypeScriptActionInterface::startServerOnDemand();
        }
        # the first call of a service starts it
        hash<auto> h = callers."a service".callFunction("search", provider("tables/quick"));
        assertEq(5, h.v.size(), h.err + ": " + h.desc);
        assertEq(way == "pool", h.v[0].pid == getpid());
    }

    heldTest(string way, string who, string table) {
        # for writing as well, so that opening it does not wait
        File pipe();
        pipe.open2(dir + "/in", O_RDWR);
        Queue held = run(who, "search", provider("tables/" + table), pipe);
        # the function of the app runs now, and waits
        assertEq("x", pipe.read(1, 1m), "the search has ended early");
        {
            on_exit {
                File f();
                f.open2(dir + "/out", O_WRONLY);
                f.write("x");
                f.close();
            }
            # one after the other: calls at the same time would each start a child process
            code check = sub (string label, Queue q) {
                hash<auto> h = q.get(Guard);
                assertNothing(h.err, label + ": " + h.desc);
                assertTrue(exists h.v, label);
            };
            foreach string other in ("a service", "code without a sandbox") {
                foreach string app in ("search-one", "search-two") {
                    check(sprintf("%s: %s: search", other, app), run(other, "search", provider("tables/quick", app)));
                    check(sprintf("%s: %s: action", other, app), run(other, "call", provider("quick", app)));
                }
                check(other + ": first use of an app", run(other, "firstUse", shift fresh));
            }
            assertEq(0, held.size());
        }
        hash<auto> h = held.get(1m);
        assertEq(5, h.v.size(), h.err + ": " + h.desc);
    }

    recordsTest(string way, string who) {
        Program p = callers{who};
        AbstractDataProvider prov = provider("tables/quick");
        hash<auto> h = p.callFunction("search", prov);
        assertEq((1, 2, 3, 4, 5), (map $1.id, h.v), h.err + ": " + h.desc);
        assertEq(way == "pool", h.v[0].pid == getpid());
        # the criteria of the search are used
        h = p.callFunction("search", prov, {"id": 2});
        assertEq((2,), (map $1.id, h.v), h.err + ": " + h.desc);
        h = p.callFunction("searchFor", prov, <DataProviderExpression>{
            "exp": "==",
            "args": (<DataProviderFieldReference>{"field": "id"}, 3),
        });
        assertEq((3,), (map $1.id, h.v), h.err + ": " + h.desc);
        assertEq(way == "pool", h.v[0].pid == getpid());
        # the app's function gets the connection and the table
        h = p.callFunction("search", provider("tables/context"));
        assertEq("host made-up context", h.v[0].text, h.err + ": " + h.desc);
        # in blocks
        object search = p.callFunction("bulk", prov, 2).v;
        list<auto> blocks = ();
        while (*hash<auto> block = p.callFunction("next", search).v) {
            blocks += list(block.id);
        }
        assertEq(((1, 2), (3, 4), (5,)), blocks);
        assertEq(("id", "pid", "text"), sort(keys search.getRecordType()));
        # the errors of the limits do not end a search
        h = p.callFunction("bulk", prov, 2, {"max_records": 3, "requires_result": True});
        assertNothing(h.err, h.err + ": " + h.desc);
        search = h.v;
        assertEq((1, 2), p.callFunction("next", search).v.id);
        assertEq("MAX-RECORDS-EXCEEDED", p.callFunction("next", search).err);
        # no record is given after the error: DataProvider ends the search with it, or raises it again for the rest
        foreach int i in (xrange(2)) {
            h = p.callFunction("next", search);
            assertNothing(h.v, sprintf("call %d after the error", i + 1));
            assertTrue(!h.err || h.err == "MAX-RECORDS-EXCEEDED", h.err + ": " + h.desc);
        }
        # as many records as allowed, and the last block is full
        search = p.callFunction("bulk", prov, 5, {"max_records": 5, "requires_result": True}).v;
        assertEq(("", ""), (map p.callFunction("next", search).err ?? "", xrange(2)));
        # no records, although one is required
        h = p.callFunction("search", prov, {"id": 99}, {"requires_result": True, "max_records": 5});
        assertEq("NO-DATA", h.err, h.desc);
    }

    errorsTest(string who) {
        foreach string table in ("fails", "fails-reading") {
            hash<auto> h = callers{who}.callFunction("search", provider("tables/" + table));
            assertRegex("made to fail", h.desc ?? "no error", table);
            if (who == "a service") {
                assertFalse(hasCode(h.arg), table);
            }
        }
        # the next search works
        assertEq(5, callers{who}.callFunction("search", provider("tables/quick")).v.size());
    }

    #! A limit that a call has reached is not told to a later caller, who has not reached it
    limitTest() {
        foreach string err in ("SANDBOX-TIMEOUT", "SANDBOX-MEMORY-LIMIT", "STACK-LIMIT-EXCEEDED") {
            object search = callers."a service".callFunction("bulk", provider("tables/quick"), 2).v;
            assertEq((1, 2), callers."a service".callFunction("next", search).v.id);
            hook.set("Search .* continuing", sub () {
                throw err, "made to reach a limit";
            });
            assertEq(err, callers."a service".callFunction("next", search).err);
            hash<auto> h = callers."a service".callFunction("next", search);
            assertEq("SEARCH-ERROR", h.err, sprintf("%s: %y", err, h));
        }
    }

    private bool hasCode(auto v) {
        switch (v.typeCode()) {
            case NT_HASH: return (foldl $1 || $2, (map hasCode($1), v.iterator())) ?? False;
            case NT_LIST: return (foldl $1 || $2, (map hasCode($1), v)) ?? False;
        }
        return v.callp() || v.typeCode() == NT_OBJECT;
    }

    #! The limit of the size of a tenant's call does not apply to the searches of the main system
    sizeTest(string way) {
        Program p = callers."a service";
        # a search for a workspace's connection
        AbstractDataProvider own = provider("tables/quick", "search-one", "limited");
        hash<auto> h = p.callFunction("search", own, {"id": 2, "text": "x"});
        assertEq((2,), (map $1.id, h.v), h.err + ": " + h.desc);

        # no program of a workspace runs with this limit
        hash<TsTenantLimits> limits = TenantActionRunner::getTenantLimits();
        on_exit TenantActionRunner::setTenantLimits(limits);
        TenantActionRunner::setTenantLimits(cast<hash<TsTenantLimits>>(limits + {"heap_limit": 1024 * 1024}));
        # the function of the app uses the ID only
        hash<auto> where_cond = {"id": 2, "text": strmul("x", 1536 * 1024)};
        h = p.callFunction("search", provider("tables/quick"), where_cond);
        assertEq((2,), (map $1.id, h.v), h.err + ": " + h.desc);
        assertEq(way == "pool", h.v[0].pid == getpid());
        # the limit of the workspace, whoever makes the search
        h = p.callFunction("search", own, where_cond);
        assertEq("TS-TENANT-ERROR", h.err, h.desc);
        assertEq("size", h.arg.limit);
    }

    #! The program or the process of a search is free again when the search is deleted
    abandonedTest(string way) {
        if (way == "server") {
            # the next call starts one child process, which each search gets then
            TypeScriptActionInterface::shutdownServer();
        }
        hash<string, bool> pids();
        for (int i = 0; i < 5; ++i) {
            object search = callers."a service".callFunction("bulk", provider("tables/quick"), 2).v;
            hash<auto> h = callers."a service".callFunction("next", search);
            assertEq((1, 2), h.v.id, h.err + ": " + h.desc);
            pids{h.v.pid[0]} = True;
            delete search;
        }
        assertEq(1, pids.size());
    }

    endedTest() {
        object search = callers."a service".callFunction("bulk", provider("tables/ends"), 2).v;
        assertEq((1, 2), callers."a service".callFunction("next", search).v.id);
        hash<auto> h = callers."a service".callFunction("next", search);
        assertTrue(exists h.err);
        assertNeq("INVALID-FUNCTION-ACCESS", h.err, h.desc);
        delete search;
        assertEq(5, callers."a service".callFunction("search", provider("tables/quick")).v.size());
    }

    stoppedTest(string who) {
        object search = callers{who}.callFunction("bulk", provider("tables/quick"), 2).v;
        assertEq((1, 2), callers{who}.callFunction("next", search).v.id);
        TypeScriptActionInterface::shutdownServer();
        # the search does not end as if it had no more records
        hash<auto> h = callers{who}.callFunction("next", search);
        assertEq("SEARCH-ERROR", h.err, sprintf("%y", h));
        # a search of the server before does not disturb the one that is started now
        assertEq(5, callers{who}.callFunction("search", provider("tables/quick")).v.size());
        h = callers{who}.callFunction("next", search);
        assertEq("SEARCH-ERROR", h.err, sprintf("%y", h));
        h = callers{who}.callFunction("attempt", sub () { delete search; });
        assertNothing(h.err, h.desc);
        assertEq(5, callers{who}.callFunction("search", provider("tables/quick")).v.size());
    }

    #! The providers of an app that a workspace's code uses first are those of every caller
    firstUseTest(string who) {
        string app = shift fresh;
        hash<auto> h = callers."a workspace".callFunction("firstUse", app);
        assertEq(app, h.v, h.err + ": " + h.desc);
        h = callers{who}.callFunction("call", provider("quick", app.lwr()));
        assertEq(Type::Int, h.v.pid.type(), h.err + ": " + h.desc);
    }

    #! The search has more records, although its child process is gone when it is created
    stoppedAtStartTest(string who) {
        bool stopped;
        hook.set("Search @search-one: .* started", sub () {
            TypeScriptActionInterface::shutdownServer();
            stopped = True;
        });
        hash<auto> h = callers{who}.callFunction("bulk", provider("tables/quick"), 2);
        assertTrue(stopped, "the server is stopped while the search starts");
        if (!h.err) {
            object search = h.v;
            assertEq((1, 2), callers{who}.callFunction("next", search).v.id);
            h = callers{who}.callFunction("next", search);
        }
        assertEq("SEARCH-ERROR", h.err, sprintf("%y", h));
        assertEq(5, callers{who}.callFunction("search", provider("tables/quick")).v.size());
    }

    #! The app has given the records when the call ends: the next call does not go on with the ones after them
    cancelledTest() {
        object search = callers."a service".callFunction("bulk", provider("tables/quick"), 2).v;
        assertEq((1, 2), callers."a service".callFunction("next", search).v.id);
        bool cancelled;
        hook.set("Search .* continuing", sub () {
            # a thread cannot cancel itself
            int tid = gettid();
            Queue q();
            background sub () {
                cancel_thread(tid);
                q.push(True);
            }();
            # goes on when the other thread is done, or has cancelled the wait
            try {
                cancelled = q.get(1m);
            } catch (hash<ExceptionInfo> ex) {
                cancelled = ex.err == "THREAD-CANCELLED";
            }
        });
        hash<auto> h = run("a service", "next", search).get(1m);
        assertTrue(cancelled, "the thread is cancelled when the records have arrived");
        assertEq("THREAD-CANCELLED", h.err, sprintf("%y", h));
        # other code gets its own error, and changes nothing
        h = callers."a workspace".callFunction("next", search);
        assertTrue(h.err == "TS-TENANT-ERROR" || h.err == "INVALID-FUNCTION-ACCESS", sprintf("%y", h));
        for (int i = 0; i < 2; ++i) {
            h = callers."a service".callFunction("next", search);
            assertEq("SEARCH-ERROR", h.err, sprintf("%y", h));
        }
        assertEq(5, callers."a service".callFunction("search", provider("tables/quick")).v.size());
    }

    #! The process server runs the app for the main system only
    workspaceConnectionTest() {
        hash<auto> h = callers."a workspace".callFunction("connect", {"name": "own",
            "url": "tsrest-search-one://127.0.0.1", "opts": {"token": "made-up"}});
        assertNothing(h.err, h.desc);
        AbstractDataProvider prov = h.v.getDataProvider().getChildProviderPath("tables/quick");
        h = callers."a service".callFunction("search", prov);
        # it is a call of the workspace, to which the main system's resolver gives no context here
        assertEq("TS-TENANT-ERROR", h.err, sprintf("%y", h));
    }

    workspaceTest() {
        object search = callers."a service".callFunction("bulk", provider("tables/quick"), 2).v;
        hash<auto> h = callers."a workspace".callFunction("next", search);
        assertTrue(h.err == "TS-TENANT-ERROR" || h.err == "INVALID-FUNCTION-ACCESS", h.err + ": " + h.desc);
        h = callers."a workspace".callFunction("search", provider("tables/quick"));
        assertTrue(h.err == "TS-TENANT-ERROR" || h.err == "INVALID-FUNCTION-ACCESS", h.err + ": " + h.desc);
        # the search is not even started
        h = callers."a workspace".callFunction("bulk", provider("tables/quick"), 2);
        assertTrue(h.err == "TS-TENANT-ERROR" || h.err == "INVALID-FUNCTION-ACCESS", h.err + ": " + h.desc);
        # still usable by the main system
        assertEq((1, 2), callers."a service".callFunction("next", search).v.id);
    }
}
