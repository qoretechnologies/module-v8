#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
# the child of ts-app-first-use.qtest: uses an app that no code of the process has used; prints the results as JSON

%modern
%no-child-restrictions

%requires v8
%requires ProviderIndexUtil
%requires ConnectionProvider
%requires DataProvider
%requires json

%exec-class AppFirstUseChild

class AppFirstUseChild {
    public {
        #! the code of the callers: each function returns the result, or the error code
        const Source = "%modern
%requires DataProvider
%requires ConnectionProvider
auto sub open(AbstractConnection conn, string action) {
    try {
        return conn.getDataProvider().getChildProviderEx(action).getName();
    } catch (hash<ExceptionInfo> ex) {
        return ex.err;
    }
}
auto sub names(AbstractConnection conn) {
    try {
        return (map 1, conn.getDataProvider().getChildProviderNames(), $1 =~ /^(action|incomplete)/).size();
    } catch (hash<ExceptionInfo> ex) {
        return ex.err;
    }
}
auto sub summary(AbstractConnection conn) {
    try {
        return (map 1, conn.getDataProvider().getChildProviderSummaryInfo(), $1.name =~ /^(action|incomplete)/).size();
    } catch (hash<ExceptionInfo> ex) {
        return ex.err;
    }
}
";
    }

    private {
        Program sandboxed;
        Program trusted;
    }

    constructor() {
        string scenario = shift ARGV;
        # the apps are in the data index before the module is loaded
        list<string> apps = ("FirstUse", "FirstUseIncomplete") + (map "FirstUse" + ($1 + 1), xrange(6));
        map ProviderIndexUtil::addAppToCache({
            "name": $1,
            "scheme": "tsrest-" + $1.lwr(),
            "display_name": $1,
            "short_desc": $1,
            "desc": $1,
        }), apps;
        load_module("TypeScriptActionInterface");

        trusted = new Program(PO_NEW_STYLE | PO_NO_CHILD_PO_RESTRICTIONS);
        trusted.parse(Source, "trusted");
        sandboxed = new Program(PO_NEW_STYLE | PO_NO_CHILD_PO_RESTRICTIONS);
        sandboxed.parse(Source, "sandboxed");
        SandboxManager sm();
        # with a Qore that has isolation domains, the sandbox has its own, as a host gives it
        if (V8::SandboxCapture::hasIsolationDomains()) {
            call_object_method(sm, "setIsolationDomain", "first-use");
        }
        sandboxed.setSandboxManager(sm);

        # assigned member by member: a literal's inferred value type would refuse the later members
        hash<auto> rv = {};
        rv.before = 0;
        map rv.before += registered($1), apps;
        switch (scenario) {
            case "open": {
                AbstractConnection conn = connection("FirstUse");
                rv.first = sandboxed.callFunction("open", conn, "action1");
                rv.second = sandboxed.callFunction("open", conn, "action25");
                rv.trusted = trusted.callFunction("open", conn, "action1");
                break;
            }
            case "names":
            case "summary": {
                AbstractConnection conn = connection("FirstUse");
                rv.first = sandboxed.callFunction(scenario, conn);
                rv.trusted = trusted.callFunction(scenario, conn);
                break;
            }
            case "trusted-open":
            case "trusted-catalogue":
            case "trusted-init":
            case "trusted-init-action":
            case "trusted-check": {
                AbstractConnection conn = connection("FirstUse");
                Class tsai = Class::forName("TypeScriptActionInterface::TypeScriptActionInterface");
                switch (scenario) {
                    case "trusted-catalogue": DataProviderActionCatalog::getAppEx("FirstUse"); break;
                    case "trusted-init": call_static_method_args(tsai.getName(), "initApp", ("FirstUse", True)); break;
                    case "trusted-init-action":
                        call_static_method_args(tsai.getName(), "initAppAction", ("FirstUse", "action7"));
                        break;
                    case "trusted-check": call_static_method_args(tsai.getName(), "checkAppActions", ("FirstUse",));
                        break;
                }
                rv.first = trusted.callFunction("open", conn, "action1");
                rv.sandboxed = sandboxed.callFunction("open", conn, "action1");
                break;
            }
            case "concurrent-mixed": rv.rounds = concurrent(4); break;
            case "concurrent-sandboxed": rv.rounds = concurrent(8); break;
            case "concurrent-trusted": rv.rounds = concurrent(0); break;
            case "failed": rv += failed(); break;
        }
        if (!rv.registered) {
            rv.registered = registered("FirstUse");
        }
        # initializes every app, also the one with the action that the catalogue refuses
        rv.failures = (map 1, DataProviderActionCatalog::getInitializationFailures(),
            $1.app != "FirstUseIncomplete").size();
        printf("%s\n", make_json(rv));
    }

    private AbstractConnection connection(string app) {
        string scheme = "tsrest-" + app.lwr();
        return ConnectionSchemeCache::getSchemeEx(scheme).cls.newObject({
            "name": "first-use",
            "url": scheme + "://app.example.com",
        });
    }

    #! the number of actions of the app in the catalogue; initializes nothing
    private int registered(string app) {
        return (map $1, DataProviderActionCatalog::getActionsNoInit(app), $1.action =~ /^(action|incomplete)/).size();
    }

    #! eight callers, some of them sandboxed, each open an action of an app at the same time; a new app in each round
    private list<auto> concurrent(int sandboxed_count) {
        list<auto> rounds = ();
        for (int round = 1; round <= 6; ++round) {
            string app = "FirstUse" + round;
            AbstractConnection conn = connection(app);
            Counter start(1);
            Counter done(8);
            Mutex lck();
            hash<string, int> calls;
            for (int i = 0; i < 8; ++i) {
                string action = i % 2 ? "action25" : "action1";
                background sub (Program p) {
                    on_exit done.dec();
                    start.waitForZero();
                    auto result = p.callFunction("open", conn, action);
                    AutoLock al(lck);
                    ++calls{result == action ? "found" : result.toString()};
                }(i < sandboxed_count ? sandboxed : trusted);
            }
            start.dec();
            done.waitForZero();
            rounds += {
                "app": app,
                "calls": calls,
                "trusted": trusted.callFunction("open", conn, "action1"),
                "registered": registered(app),
            };
        }
        return rounds;
    }

    #! an app with an action that the catalogue refuses
    private hash<auto> failed() {
        hash<auto> rv = {};
        AbstractConnection conn = connection("FirstUseIncomplete");
        rv.sandboxed_other = sandboxed.callFunction("open", conn, "action1");
        rv.sandboxed_names = sandboxed.callFunction("names", conn);
        rv.sandboxed_failed = sandboxed.callFunction("open", conn, "incomplete");
        rv.trusted_first = trusted.callFunction("open", conn, "action1");
        rv.trusted_second = trusted.callFunction("open", conn, "action1");
        # the complete definition of the action
        try {
            Class pool = Class::forName("JavaScriptProgramPool");
            pool.newObject("exports = {'fix': (api) => api.registerAction({"
                "'app': 'FirstUseIncomplete', 'action': 'incomplete', 'display_name': 'incomplete', "
                "'short_desc': 'incomplete', 'desc': 'incomplete', 'action_code': 2, "
                "'api_function': async () => ({})})};", "fix.js", sub (V8::JavaScriptProgram pgm) {
                    pgm.getGlobal().exports.fix(call_static_method(
                        "TypeScriptActionInterface::TypeScriptActionInterface", "getInterface"));
                });
            rv.corrected = "ok";
        } catch (hash<ExceptionInfo> ex) {
            rv.corrected = ex.err + ": " + ex.desc;
        }
        rv.trusted_corrected = trusted.callFunction("open", conn, "incomplete");
        rv.sandboxed_corrected = sandboxed.callFunction("open", conn, "incomplete");
        rv.registered = registered("FirstUseIncomplete");
        return rv;
    }
}
