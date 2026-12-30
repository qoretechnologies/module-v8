#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# started by ts-custom-app-skip.qtest: loads the module in a thread, while a custom app of its catalogue reads the named
# pipe of the first argument; with "cancel" as the second argument, the thread is cancelled before the app goes on;
# with "limit", the module is loaded in a call with a wall-time limit of the caller that is reached before the app goes
# on, and then again without a limit.
# With "apps" as the only argument, it loads the module and prints the apps that are registered

%modern

%requires DataProvider

%exec-class CustomAppStopChild

class CustomAppStopChild {
    constructor() {
        Queue result();
        if (ARGV[0] == "apps") {
            CustomAppStopChild::load(result);
            printf("LOAD-RESULT: %s\n", foldl $1 + " " + $2, ((result.get(),)
                + sort(map $1.name, DataProviderActionCatalog::getAllApps(), $1.name =~ /^(custom|catalogue)-/)));
            return;
        }
        int tid = background (ARGV[1] == "limit"
            ? CustomAppStopChild::loadLimited(result)
            : CustomAppStopChild::load(result));
        File pipe();
        # returns when the app has opened the pipe
        pipe.open2(ARGV[0], O_WRONLY);
        if (ARGV[1] == "cancel") {
            cancel_thread(tid);
        } else if (ARGV[1] == "limit") {
            # the call with the limit began before the app opened the pipe: the limit is reached in the registration
            usleep(milliseconds(Limit + 100));
        }
        pipe.write("go on");
        pipe.close();
        printf("LOAD-RESULT: %s\n", result.get());
    }

    #! the wall-time limit of the caller in "limit" mode, in milliseconds
    const Limit = 300;

    #! the modules that TypeScriptActionInterface requires: loaded before the call with the limit, so that the call
    #! does not reach its limit while one of them is loaded
    const Dependencies = ("DataProvider", "TypeScriptProxy", "ConnectionProvider", "ProviderIndexUtil", "RestClient",
        "RestClientIo", "Swagger", "OpenApi3", "RestSchemaDataProvider", "FileLocationHandler", "FsUtil", "Util",
        "Logger", "AsyncSocketIo", "GoogleDataProvider", "json", "process", "v8", "yaml", "uuid");

    #! Loads the module in a call with a caller's wall-time limit, and then again without one
    /** The result has both results and the custom apps that are registered
    */
    static loadLimited(Queue result) {
        map load_module($1), Dependencies;
        Program p(PO_NEW_STYLE);
        SandboxManager sm();
        sm.setWallTimeLimit(Limit);
        p.setSandboxManager(sm);
        string first;
        try {
            SandboxManager::callGoverned(sub () {
                load_module("TypeScriptActionInterface");
                # the stop is raised at the latest here
                Mutex m();
                m.lock();
                m.unlock();
            }, p);
            first = "loaded";
        } catch (hash<ExceptionInfo> ex) {
            first = ex.err + ": " + ex.desc;
        }
        string second;
        try {
            load_module("TypeScriptActionInterface");
            second = "loaded";
        } catch (hash<ExceptionInfo> ex) {
            second = ex.err + ": " + ex.desc;
        }
        result.push(sprintf("first: %s; second: %s; apps: %y", first, second,
            sort(map $1.name, DataProviderActionCatalog::getAllApps(), $1.name =~ /^(custom|catalogue)-/)));
    }

    static load(Queue result) {
        try {
            load_module("TypeScriptActionInterface");
            result.push(thread_cancelled() ? "loaded, and the thread is cancelled" : "loaded");
        } catch (hash<ExceptionInfo> ex) {
            result.push(ex.err + ": " + ex.desc);
        }
    }
}
