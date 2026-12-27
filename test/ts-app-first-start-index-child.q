#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
# Child of ts-app-first-start-index.qtest: a new process that knows the apps only from the data index prints what the
# host and a workspace get of each app

%modern
%no-child-restrictions
%requires ConnectionProvider
%requires DataProvider
%requires json

const Interface = "TypeScriptActionInterface";

#! the code of a workspace
const Source = "
public string sub get_actions(string app, bool type) {
    try {
        return sprintf('%y', sort(map $1.action, type
            ? DataProviderActionCatalog::getActionsForScheme('tsrest-' + app.lwr())
            : DataProviderActionCatalog::getActionsEx(app)));
    } catch (hash<ExceptionInfo> ex) {
        return ex.err + ': ' + ex.desc;
    }
}
";

list<string> apps = cast<list<string>>(ARGV);
Program p(PO_NEW_STYLE | PO_NO_CHILD_PO_RESTRICTIONS);
SandboxManager sm();
sm.setFilesystemDefaultPolicy(False);
sm.setIsolationDomain("first-start-index");
p.setSandboxManager(sm);
map p.loadModule($1), ("ConnectionProvider", "DataProvider");
p.parse(Source, "workspace");

string sub ask(string app, bool type = False) {
    return SandboxManager::callGoverned(string sub () { return p.callFunction("get_actions", app, type); }, p);
}

string sub host(string app, bool type = False) {
    try {
        return sprintf("%y", sort(map $1.action, type
            ? DataProviderActionCatalog::getActionsForScheme("tsrest-" + app.lwr())
            : DataProviderActionCatalog::getActionsEx(app)));
    } catch (hash<ExceptionInfo> ex) {
        return ex.err + ": " + ex.desc;
    }
}

hash<auto!> answers = {"apps": map {$1: {"workspace, from the index": ask($1)}}, apps};
answers.loaded_first = exists get_module_hash(){Interface};
load_module(Interface);
answers.pending = call_static_method("TypeScriptActionInterface::TypeScriptActionInterface", "getPendingApps");
foreach string app in (apps) {
    answers.apps{app} += {"workspace": ask(app)};
    try {
        call_static_method("TypeScriptActionInterface::TypeScriptActionInterface", "initApp", app, True);
    } catch (hash<ExceptionInfo> ex) {
        answers.apps{app}."forced start" = ex.err + ": " + ex.desc;
    }
    answers.apps{app} += {
        "host": host(app),
        "host, connection type": host(app, True),
        "workspace, connection type": ask(app, True),
    };
}
printf("ANSWERS %s\n", make_json(answers));
