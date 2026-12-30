#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
# the child of ts-app-module-load.qtest: loads the module of the apps in different ways; prints the results as JSON

%modern
%no-child-restrictions
%prepend-module-path "${SCRIPT_DIR}/../qlib"

%requires ConnectionProvider
%requires DataProvider
%requires FsUtil
%requires Logger
%requires ProviderIndexUtil
%requires QUnit
%requires json
%requires reflection

%exec-class AppModuleLoadChild

%include ts-app-stopped-start.qc

#! Loads the module of the apps in a new process, and uses the apps after that
/** Argument: how the module is loaded
    - \c plain: by the host
    - \c cancel: by a thread of the host that is cancelled while the module of the generic API call action is loaded
    - \c limit: the same for a sandbox whose time limit is reached
    - \c earlier: after another load of the module of the action was cancelled
    - \c failed: after the host's load of the module of the action, which fails
    - \c restricted: by the host, for a Program that can neither load modules nor control the process
    - \c governed: by the code of a sandbox that can load modules, but not control the process
*/
class AppModuleLoadChild inherits AppStoppedStartTestBase {
    public {
        #! the time limit of the sandbox in milliseconds; the load of this module without optimization takes a while
        const Limit = 15000;
    }

    private {
        string how;
        hash<auto> report = {};
    }

    constructor() : AppStoppedStartTestBase("child", {"Plain": 2, "Tables": 1}) {
        how = shift ARGV;
        globalSetUp();
        on_exit globalTearDown();
        report.index = exists ENV.QORE_PROVIDER_INDEX_DIR;
        report.generic = exists get_module_hash().RestClientDataProvider;
        report.builder = DataProviderActionCatalog::hasGenericApiCallActionBuilder();
        report.apps = {};
        foreach string app in ("Plain1", "Plain2", "Tables1") {
            report.apps{app} = {
                "workspace": AppStoppedStartTestBase::getAnswer(hash<auto> sub () {
                    return AppStoppedStartTestBase::askWorkspace(app);
                }).list,
                "host": AppStoppedStartTestBase::getAnswer(hash<auto> sub () {
                    string start = "started";
                    try {
                        AppStoppedStartTestBase::start(app);
                    } catch (hash<ExceptionInfo> ex) {
                        start = ex.err + ": " + ex.desc;
                    }
                    return {
                        "start": start,
                        "list": sprintf("%y", sort(map $1.action, DataProviderActionCatalog::getActionsEx(app))),
                    };
                }),
                "failures": map $1.action + ": " + $1.error + ": " + $1.description,
                    DataProviderActionCatalog::getInitializationFailures((app,)),
            };
        }
        # what the code of a sandbox gets for the module of the action
        {
            Program p = AppModuleLoadChild::getRestricted("
public string sub load() {
    try {
        load_module('RestClientDataProvider');
        return 'loaded';
    } catch (hash<ExceptionInfo> ex) {
        return ex.err + ': ' + ex.desc;
    }
}
");
            report.sandboxed = SandboxManager::callGoverned(string sub () { return p.callFunction("load"); }, p);
        }
        report.files = map {$1.key: $1.value.filename}, get_module_hash().pairIterator(), $1.value.filename =~ /^\//;
        print("RESULT " + make_json(report) + "\n");
        flush();
        exit(0);
    }

    private loadInterface() {
        switch (how) {
            case "cancel":
            case "limit":
                loadStopped();
                break;
            case "earlier":
                stopEarlierLoad();
                # whether the module can be used after that depends on the version of Qore
                report.second = AppModuleLoadChild::loadActionModule();
                load_module("TypeScriptActionInterface");
                break;
            case "failed":
                report.first = AppModuleLoadChild::loadActionModule();
                load_module("TypeScriptActionInterface");
                break;
            case "restricted": {
                Program p(PO_NEW_STYLE | PO_NO_MODULES | PO_NO_PROCESS_CONTROL | PO_NO_CHILD_PO_RESTRICTIONS);
                p.setSandboxManager(new SandboxManager());
                try {
                    p.parse("public sub load() { load_module('TypeScriptActionInterface'); }", "restricted");
                    p.callFunction("load");
                } catch (hash<ExceptionInfo> ex) {
                    report.refused = ex.err + ": " + ex.desc;
                }
                report.before = exists get_module_hash().TypeScriptActionInterface;
                # the host loads it into a Program that has fewer rights than the module needs
                AppModuleLoadChild::getRestricted("").loadModule("TypeScriptActionInterface");
                break;
            }
            case "governed": {
                Program p = AppModuleLoadChild::getRestricted("
public string sub load() {
    try {
        load_module('TypeScriptActionInterface');
        return 'loaded';
    } catch (hash<ExceptionInfo> ex) {
        return ex.err + ': ' + ex.desc;
    }
}
");
                report.first = SandboxManager::callGoverned(string sub () { return p.callFunction("load"); }, p);
                report.after = exists get_module_hash().TypeScriptActionInterface;
                break;
            }
            default:
                load_module("TypeScriptActionInterface");
                break;
        }
        # the load that was stopped has not left the module unusable
        try {
            load_module("TypeScriptActionInterface");
            report.interface = "loaded";
        } catch (hash<ExceptionInfo> ex) {
            report.interface = ex.err + ": " + ex.desc;
            print("RESULT " + make_json(report) + "\n");
            flush();
            exit(0);
        }
    }

    #! Loads the module of the generic API call action; returns the error, if there is one
    private static string loadActionModule() {
        try {
            load_module("RestClientDataProvider");
            return "loaded";
        } catch (hash<ExceptionInfo> ex) {
            return ex.err + ": " + ex.desc;
        }
    }

    #! Returns a Program whose code can control neither the process nor threads
    private static Program getRestricted(string code) {
        Program p(PO_NEW_STYLE | PO_NO_PROCESS_CONTROL | PO_NO_THREAD_CONTROL | PO_NO_CHILD_PO_RESTRICTIONS);
        SandboxManager sm();
        sm.setEnforcementLevel(QSEL_TENANT_ISOLATION);
        sm.setFilesystemDefaultPolicy(True);
        sm.setIsolationDomain("module-load");
        p.setSandboxManager(sm);
        p.parse(code, "restricted");
        return p;
    }

    #! Loads the module in a thread that is stopped while the module of the generic API call action is loaded
    private loadStopped() {
        date start = now_us();
        Program p = AppStoppedStartTestBase::getWorkspace();
        SandboxManager sm = p.getSandboxManager();
        sm.setFilesystemDefaultPolicy(True);
        if (how == "limit") {
            sm.setWallTimeLimit(Limit);
        }
        code load = sub () {
            load_module("TypeScriptActionInterface");
            # the stop is raised at the latest here
            Mutex m();
            m.lock();
            m.unlock();
        };
        report.first = runAndStop(auto sub () {
            if (how == "limit") {
                start = now_us();
                SandboxManager::callGoverned(load, p);
            } else {
                load();
            }
        }, "loadGenericActionModule", *date sub () {
            return how == "limit" ? start + milliseconds(Limit + 50) : NOTHING;
        });
    }

    #! The first data provider of a REST connection without a schema loads the module of the action, and is cancelled
    private stopEarlierLoad() {
        AbstractConnection conn = ConnectionSchemeCache::getSchemeEx("rests").cls.newObject({
            "name": "rest",
            "url": "rests://app.example.com",
        });
        report.first = runAndStop(auto sub () { return conn.getDataProvider(); }, "getDataProvider", *date sub () {});
    }

    #! Runs code in a thread and stops it in the load of a module that a function makes
    /** @param todo the code
        @param caller the name of the function
        @param until returns the time when a limit is reached; the thread is cancelled if there is none
    */
    private hash<auto> runAndStop(code todo, string caller, code<*date()> until) {
        PlaceMutex m();
        StaticMember lock = Class::forName("DataProvider::DataProviderActionCatalog").getStaticMember("lck");
        lock.setValue(m);
        bool reached = False;
        # the thread cannot cancel itself
        Queue ids();
        Queue done();
        background sub () {
            while (*int tid = ids.get()) {
                cancel_thread(tid, "the load was stopped");
                done.push(True);
            }
        }();
        on_exit ids.push(NOTHING);
        StopPlace stop(NOTHING, sub (int tid) {
            reached = True;
            defer_thread_cancel(sub () {
                if (*date end = until()) {
                    date left = end - now_us();
                    if (left > 0s) {
                        usleep(left);
                    }
                } else {
                    ids.push(tid);
                    done.get();
                }
            });
        }, bool sub () {
            try {
                throw "PLACE";
            } catch (hash<ExceptionInfo> ex) {
                list<string> calls = map $1."function", ex.callstack;
                return (select calls, $1 =~ /\b(load_module|::init)/).size() > 0
                    && (select calls, $1.find(caller) >= 0).size() > 0;
            }
        });
        m.place = stop;
        on_exit m.place = NOTHING;
        Queue result();
        background sub () {
            stop.tid = gettid();
            try {
                todo();
                result.push("no error");
            } catch (hash<ExceptionInfo> ex) {
                result.push(ex.err);
            }
        }();
        return {"result": result.get(), "reached": reached};
    }
}
