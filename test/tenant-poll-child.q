#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# the child of tenant-poll.qtest: starts polls that never end by themselves, and ends normally; the module's unload
# stops them

%modern
%no-child-restrictions

%requires v8
%requires TypeScriptActionInterface

string script = get_script_dir() + "/tenant-poll-catalogue.js";
JavaScriptProgramPool pool("var exports = {};\n" + ReadOnlyFile::readTextFile(script), script,
    sub (V8::JavaScriptProgram pgm) {
        pgm.getGlobal().exports.actionsCatalogue.registerAppActions(TypeScriptActionInterface::getInterface());
    });
TenantActionRunner::setCatalogue(script, (get_script_dir(),), pool);
hash<TsTenantContext> ctx = <TsTenantContext>{"tenant": "u"};
list<string> ids = map TenantActionRunner::startPoll(ctx, "poll-test", "steps", {"steps": (($1,),)}, NOTHING,
    <TsTenantPollOptions>{}), ("spin", "forever");
# one that waits for a result as well
background sub () {
    try {
        TenantActionRunner::waitPoll(ctx, ids[0]);
    } catch (hash<ExceptionInfo> ex) {
    }
}();
usleep(500ms);
printf("started %d\n", ids.size());
