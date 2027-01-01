# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT

# The calls of tenants for the tests with a server of qoretechnologies/qore#10232: they use the apps of
# tenant-waiting-calls-catalogue.js.  The test hooks of the runner tell when a call waits and when it has its place

#! A call that keeps its place and its program until it is released
class HeldCall {
    public {
        #! gets a value when the call has its place
        Queue arrived();
        #! holds the call then
        Counter gate(1);
        #! the result
        Queue result();
    }

    release() {
        if (gate.getCount() > 0) {
            gate.dec();
        }
    }
}

#! the call of the thread, if it is one that keeps its place
thread_local *HeldCall _held_call;

class TenantWaitingCallsBase inherits QUnit::Test {
    public {
        #! a deadlock guard only: every wait ends on an event of the test
        const HangGuard = 2m;

        const App = "waiting-app";

        #! no call that waits ends by itself in the test
        const Long = 10m;

        const Limit = "TS-TENANT-LIMIT";

        #! what the action answers
        const Answer = {"req": {"v": 1}};
    }

    private {
        JavaScriptProgramPool catalogue_pool;

        #! gets a value for each call that waits
        Queue waiting();

        #! the calls that keep their places, so that none is left when a check fails
        list<HeldCall> held = ();
    }

    constructor(string name) : QUnit::Test(name, "1.0", \ARGV) {
    }

    globalSetUp() {
        string script = get_script_dir() + "/tenant-waiting-calls-catalogue.js";
        catalogue_pool = new JavaScriptProgramPool("var exports = {};\nasync function runWithTimeout(p, d) { "
            "return await (typeof p === 'function' ? p() : p); }\n" + ReadOnlyFile::readTextFile(script), script,
            sub (V8::JavaScriptProgram pgm) {
                pgm.getGlobal().exports.actionsCatalogue.registerAppActions(TypeScriptActionInterface::getInterface());
            });
        TenantActionRunner::setCatalogue(script, (get_script_dir(),), catalogue_pool);
        TypeScriptActionInterface::initApp(App, True);
        # no request leaves the test
        TenantActionRunner::setEgressPolicy(bool sub (string tenant, *string connection, hash<UrlInfo> url,
                list<string> addresses) {
            return False;
        });
    }

    setUp() {
        waiting = new Queue();
        held = ();
        # the hooks are called in debug mode only
        bool active = False;
        TenantActionRunner::setTestPlaceHook(sub () { active = True; });
        TenantWaitingCallsBase::exec("hook-check");
        TenantActionRunner::setTestPlaceHook();
        if (!active) {
            testSkip("the test hooks of the runner need the module with debugging enabled (--enable-debug)");
        }
        TenantActionRunner::setTestWaitHook(sub () { waiting.push(True); });
        TenantActionRunner::setTestPlaceHook(sub () {
            if (*HeldCall c = _held_call) {
                c.arrived.push(True);
                c.gate.waitForZero();
            }
        });
    }

    tearDown() {
        # whatever a failed check left goes on and ends
        map $1.release(), held;
        TenantActionRunner::shutdown();
        TenantActionRunner::setTestPlaceHook();
        TenantActionRunner::setTestWaitHook();
        TenantActionRunner::setTenantLimits(<TsTenantLimits>{});
    }

    #! Makes a call for a tenant and returns its result or its error
    static hash<auto> exec(string tenant) {
        try {
            return {"result": TenantActionRunner::exec(<TsTenantContext>{"tenant": tenant,
                "conn_opts": {"url": "https://api.example.com"}}, App, "echo", {"v": 1})};
        } catch (hash<ExceptionInfo> ex) {
            return {"err": ex.err, "desc": ex.desc, "arg": ex.arg};
        }
    }

    #! Starts a call on a thread of the test that has its place, and keeps it until release()
    private HeldCall hold(string tenant) {
        HeldCall rv();
        held += rv;
        background sub () {
            _held_call = rv;
            on_exit remove _held_call;
            rv.result.push(TenantWaitingCallsBase::exec(tenant));
        }();
        assertTrue(rv.arrived.get(HangGuard), tenant + ": the call has its place");
        return rv;
    }

    private counts(string tenant, int running, int waiting_calls, *string label) {
        assertEq({"running": running, "waiting": waiting_calls, "sources": 0},
            TenantActionRunner::getCallCounts(tenant), label ?? tenant);
    }
}
