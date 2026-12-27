#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
# the child of ts-app-first-load.qtest: stops the first start of an app in a process; prints the results as JSON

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

%exec-class AppFirstLoadChild

%include ts-app-stopped-start.qc

#! Stops the first start of an app in the process, and asks others for this app and for apps that were not used before
/** Arguments: the kind of the app, who uses it (workspace or host), how the start is stopped (cancel or limit), and the
    place: a number, or \c load for the first place in the load of a module
*/
class AppFirstLoadChild inherits AppStoppedStartTestBase {
    public {
        #! the time limit of the workspace in milliseconds
        const Limit = 3000;
    }

    constructor() : AppStoppedStartTestBase("child", {"Plain": 2, "Tables": 2}) {
        (string kind, string who, string how, string at) = cast<list<string>>(ARGV);
        globalSetUp();
        on_exit globalTearDown();
        string app = nextApp(kind);
        Program p = AppStoppedStartTestBase::getWorkspace();
        if (how == "limit") {
            p.getSandboxManager().setWallTimeLimit(Limit);
        }
        hash<string, bool> modules = map {$1: True}, keys get_module_hash();
        date start;
        *int place = at == "load" ? NOTHING : at.toInt();
        StopPlace stop(place, sub (int tid) {
            if (how == "cancel") {
                cancel(tid);
                return;
            }
            # the limit does not end a wait of the module's own code: the thread stays here until the time is over
            try {
                date left = start + milliseconds(Limit + 50) - now_us();
                if (left > 0s) {
                    usleep(left);
                }
            } catch (hash<ExceptionInfo> ex) {
                # the limit was reached
            }
        }, exists place ? NOTHING : \AppFirstLoadChild::isInModuleLoad());
        hash<auto> rv = runStopped(stop, auto sub () {
            start = now_us();
            return who == "host" ? AppStoppedStartTestBase::start(app) : AppStoppedStartTestBase::lookup(p, app);
        });
        hash<auto> report = {
            "app": app,
            "reached": stop.reached,
            "result": sprintf("%y", rv.result),
            "modules": (select keys get_module_hash(), !modules{$1}) ?? (),
            "answers": {},
        };
        foreach string name in (app, nextApp("Plain"), nextApp("Tables")) {
            hash<auto> expected = AppStoppedStartTestBase::getExpected(name);
            foreach hash<auto> i in ({
                "another workspace": hash<auto> sub () { return AppStoppedStartTestBase::askWorkspace(name); },
                "the host": hash<auto> sub () { return askHost(name); },
                "a workspace after the host": hash<auto> sub () { return AppStoppedStartTestBase::askWorkspace(name); },
            }.pairIterator()) {
                hash<auto> answer = AppStoppedStartTestBase::getAnswer(i.value);
                ++report.asked;
                if (answer != expected) {
                    report.answers{name + ", " + i.key} = sprintf("%y", answer);
                }
            }
        }
        print("RESULT " + make_json(report) + "\n");
        flush();
        # a start that never ends must not keep the process
        exit(0);
    }

    #! Returns @ref True if the thread loads a module
    private static bool isInModuleLoad() {
        try {
            throw "PLACE";
        } catch (hash<ExceptionInfo> ex) {
            return inlist("load_module", (map $1."function", ex.callstack));
        }
    }
}
