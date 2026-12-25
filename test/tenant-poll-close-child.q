#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# a child of tenant-poll.qtest: closes the runner, as the module's unload and the exit of the process do, and then
# starts a poll and an event source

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
TenantActionRunner::close();
foreach hash<auto> i in ({
    "poll": string sub () {
        return TenantActionRunner::startPoll(ctx, "poll-test", "steps", {"steps": (("forever",),)}, NOTHING,
            <TsTenantPollOptions>{});
    },
    "events": string sub () {
        return TenantActionRunner::startEvents(ctx, "poll-test", "unlisted", {"steps": (("forever",),)});
    },
}.pairIterator()) {
    try {
        i.value();
        printf("%s: started\n", i.key);
    } catch (hash<ExceptionInfo> ex) {
        printf("%s: %s\n", i.key, ex.err);
    }
}
