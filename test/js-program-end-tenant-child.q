#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
# the child of js-program-end.qtest for the programs of a tenant's calls: each call must end, other calls and programs
# of the host must work after it, and the process must end by itself

%modern
%no-child-restrictions

%requires v8
%requires TypeScriptActionInterface
%requires FsUtil

#! a guard only: every wait here ends on an event
const HangGuard = 1m;

#! the time limit of a call in milliseconds
const FirstLimit = 500;
#! the greatest number of calls until a callback runs (see check_time_limit())
const MaxCalls = 7;

const App = "program-end-test";

const TenantSource = "%modern
%requires TypeScriptActionInterface
hash<auto> sub call(hash<auto> ctx, string action, auto arg) {
    try {
        return {\"result\": TypeScriptActionInterface::TenantActionRunner::exec(
            cast<hash<TypeScriptActionInterface::TsTenantContext>>(ctx), \"program-end-test\", action, arg)};
    } catch (hash<ExceptionInfo> ex) {
        return {\"err\": ex.err, \"desc\": ex.desc};
    }
}
";

#! gets an item for each request that a tenant's program makes
our Queue requests();
#! the thread that a request cancels: the one that makes the call; the request can be made in another one
our *int cancel_tid;

sub fail(string msg) {
    printf("%s\n", msg);
    exit(3);
}

#! Cancels the thread of the call from another thread, as a thread cannot cancel itself
sub cancel_call() {
    int tid = remove cancel_tid;
    Counter done(1);
    background sub () {
        on_exit done.dec();
        cancel_thread(tid);
    }();
    try {
        done.waitForZero();
    } catch (hash<ExceptionInfo> ex) {
        # the cancellation arrived while this thread waited for it
        if (ex.err != "THREAD-CANCELLED") {
            rethrow;
        }
    }
}

#! Makes a call as a tenant's code in a thread of its own, which must end; its first request can cancel the call
hash<auto> sub call(string tenant, string action, auto arg, *timeout to, *bool cancel) {
    Program p(PO_NEW_STYLE | PO_NO_CHILD_PO_RESTRICTIONS);
    p.parse(TenantSource, "tenant");
    SandboxManager sm();
    sm.setNetworkDefaultPolicy(True);
    if (V8::SandboxCapture::hasIsolationDomains()) {
        call_object_method(sm, "setIsolationDomain", tenant);
    }
    p.setSandboxManager(sm);
    hash<TsTenantContext> ctx = <TsTenantContext>{"tenant": tenant, "conn_opts": {"url": "https://api.example.com"},
        "timeout": to};
    Queue result();
    background sub () {
        hash<auto> rv = {};
        if (cancel) {
            cancel_tid = gettid();
        }
        try {
            rv = p.callFunction("call", ctx, action, arg);
        } catch (hash<ExceptionInfo> ex) {
            rv = {"err": ex.err, "desc": ex.desc};
        }
        remove cancel_tid;
        clear_thread_cancel();
        result.push(rv);
    }();
    return result.get(HangGuard);
}

#! Checks that the host and other calls work
sub check_working(string msg) {
    foreach string tenant in (("a", "b")) {
        hash<auto> rv = call(tenant, "echo", {"x": 1});
        if (rv.result.req.x != 1) {
            fail(sprintf("%s: a call of tenant %y: %y", msg, tenant, rv));
        }
    }
    JavaScriptProgram p("globalThis.one = () => 1;", "host.js");
    if (p.getGlobal().one() != 1) {
        fail(msg + ": the host's program");
    }
}

sub check_error(string msg, string err, hash<auto> rv) {
    if (rv.err != err) {
        fail(sprintf("%s: expected %y: %y", msg, err, rv));
    }
    check_working(msg);
}

/** Checks that a call ends at its time limit; a callback of the call makes a request

    On a slow machine, a call can reach its limit before the callback runs.  Only then, the call is made again with a
    longer limit: at most MaxCalls (7) calls, with limits of up to 32 seconds (FirstLimit, doubled for each further
    call).  Every call must end with the error of the time limit, whether its callback ran or not.

    @param n the number of callbacks
    @param url the URL of the request
    @param hold if True, no callback runs in the first call, and the call must be made again

    @return the number of calls made
*/
int sub check_time_limit(int n, string url, bool hold = False) {
    int limit = FirstLimit;
    for (int i = 1; i <= MaxCalls; ++i) {
        check_error(sprintf("%d callbacks, call %d with %d ms", n, i, limit), "TS-TENANT-TIMEOUT",
            call("a", "block-in-callback", {"n": n, "url": url, "hold": hold && i == 1}, limit));
        if (requests.size()) {
            requests.clear();
            printf("%d callbacks: %d calls\n", n, i);
            return i;
        }
        limit *= 2;
    }
    fail(sprintf("MACHINE TOO SLOW: the callback did not run in any of %d calls, so the end of a call was not tested",
        MaxCalls));
    return MaxCalls;
}

sub main() {
    # the programs made after this have the function gc()
    {
        JavaScriptProgram p("require('v8').setFlagsFromString('--expose-gc');", "flags.js");
    }
    string script = get_script_dir() + "/js-program-end-tenant.js";
    JavaScriptProgramPool pool("var exports = {};\n" + ReadOnlyFile::readTextFile(script), script,
        sub (V8::JavaScriptProgram pgm) {
            pgm.getGlobal().exports.actionsCatalogue.registerAppActions(TypeScriptActionInterface::getInterface());
        });
    TenantActionRunner::setCatalogue(script, (get_script_dir(),), pool);
    TenantActionRunner::setEgressPolicy(bool sub (string tenant, *string connection, hash<UrlInfo> ui,
            list<string> ips) {
        requests.push(True);
        if (cancel_tid) {
            cancel_call();
        }
        return False;
    });
    string url = "http://127.0.0.1:1/";

    string way = shift ARGV;
    switch (way) {
        case "a tenant's call that returns":
            foreach int n in (1, 3) {
                hash<auto> rv = call("a", "prepare-callbacks", {"n": n});
                if (rv.result.left != n) {
                    fail(sprintf("%d callbacks: %y", n, rv));
                }
                check_working(sprintf("%d callbacks", n));
            }
            break;

        case "a tenant's call that reaches its time limit":
            check_working("before");
            foreach int n in (1, 2, 5) {
                check_time_limit(n, url);
            }
            check_error("promises", "TS-TENANT-TIMEOUT", call("a", "promise-chain", {"url": url}, FirstLimit));
            break;

        case "a tenant's call that reaches its time limit when it is made again":
            check_working("before");
            foreach int n in (1, 5) {
                # the first call ends at its limit, and its callback cannot run
                if (check_time_limit(n, url, True) < 2) {
                    fail("a callback ran in the first call");
                }
            }
            break;

        case "a tenant's call that is cancelled":
            check_working("before");
            foreach int n in (1, 2, 5) {
                check_error(sprintf("%d callbacks", n), "THREAD-CANCELLED",
                    call("a", "request-after-callbacks", {"n": n, "url": url}, NOTHING, True));
                if (!requests.size()) {
                    fail("the call made no request");
                }
                requests.clear();
            }
            break;

        case "modules that a tenant's program does not have": {
            hash<auto> rv = call("a", "reach-modules", {});
            printf("%y\n", rv);
            # each way is refused, or the function for it does not exist
            if (rv.result.size() != 13 || (select rv.result.iterator(), $1 != "QORE_TENANT_DENIED_BUILTIN"
                    && $1 != "undefined")) {
                fail("a module was not refused");
            }
            break;
        }

        default:
            fail(sprintf("unknown: %y", way));
    }
    printf("ENDED\n");
    flush();
}

main();
