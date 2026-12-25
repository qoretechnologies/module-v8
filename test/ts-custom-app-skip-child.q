#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# started by ts-custom-app-skip.qtest: loads the module in a thread, while a custom app of its catalogue reads the named
# pipe of the first argument; with "cancel" as the second argument, the thread is cancelled before the app goes on.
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
        int tid = background CustomAppStopChild::load(result);
        File pipe();
        # returns when the app has opened the pipe
        pipe.open2(ARGV[0], O_WRONLY);
        if (ARGV[1] == "cancel") {
            cancel_thread(tid);
        }
        pipe.write("go on");
        pipe.close();
        printf("LOAD-RESULT: %s\n", result.get());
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
