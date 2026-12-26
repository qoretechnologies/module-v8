#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# the child of tenant-script-apps.qtest: started with QORE_TYPESCRIPT_ACTION_SCRIPTS; prints the results as JSON

%modern
%no-child-restrictions

%requires v8
%requires TypeScriptActionInterface
%requires json

const TenantSource = "%modern
%requires TypeScriptActionInterface
hash<auto> sub run(string app, string action, auto req) {
    try {
        return {\"result\": TypeScriptActionInterface::TenantActionRunner::exec(<TypeScriptActionInterface::TsTenantContext>{\"tenant\": \"s\", \"conn_opts\": {\"url\": \"https://script.example.com\"}}, app, action, req)};
    } catch (hash<ExceptionInfo> ex) {
        return {\"err\": ex.err, \"desc\": ex.desc, \"arg\": ex.arg};
    }
}
hash<auto> sub pollRefusal(string app, string action) {
    try {
        return {\"id\": TypeScriptActionInterface::TenantActionRunner::startPoll(<TypeScriptActionInterface::TsTenantContext>{\"tenant\": \"s\"}, app, action, NOTHING, NOTHING, <TypeScriptActionInterface::TsTenantPollOptions>{})};
    } catch (hash<ExceptionInfo> ex) {
        return {\"err\": ex.err, \"arg\": ex.arg, \"desc\": ex.desc};
    }
}
hash<auto> sub eventRefusal(string app, string action = \"events\") {
    try {
        return {\"id\": TypeScriptActionInterface::TenantActionRunner::startEvents(<TypeScriptActionInterface::TsTenantContext>{\"tenant\": \"s\"}, app, action)};
    } catch (hash<ExceptionInfo> ex) {
        return {\"err\": ex.err, \"arg\": ex.arg, \"desc\": ex.desc};
    }
}
";

Program p(PO_NEW_STYLE | PO_NO_CHILD_PO_RESTRICTIONS);
p.parse(TenantSource, "tenant");
# the tenant's sandbox has its isolation domain, as a host gives it (with a Qore that has isolation domains)
SandboxManager sm();
if (V8::SandboxCapture::hasIsolationDomains()) {
    call_object_method(sm, "setIsolationDomain", "s");
}
p.setSandboxManager(sm);
# assigned member by member: a literal's inferred value type would refuse the later members
hash<auto> rv = {};
rv.echo = p.callFunction("run", "tenant-test", "echo", {"x": 1});
rv.create = p.callFunction("run", "tenant-records", "create", {"table": "items", "records": {"id": 1, "name": "a"}});
rv.search = p.callFunction("run", "tenant-records", "search", {"table": "items"});
# the build of the program for a call, before any probe: an app that needs a refused builtin while it loads is refused,
# and recorded for all callers; the calling Program is one that must not control the process
Program p2(PO_NEW_STYLE | PO_NO_CHILD_PO_RESTRICTIONS | PO_NO_PROCESS_CONTROL);
p2.parse(TenantSource, "tenant");
p2.setSandboxManager(sm);
rv.vm_call = p2.callFunction("run", "tenant-vm-call-app", "run", NOTHING);
rv.vm_info_before = TypeScriptActionInterface::TenantActionRunner::getActionInfo(<TsTenantContext>{"tenant": "s"}, "tenant-vm-call-app", "run"){"tenant_available", "tenant_unsupported_builtin"};
# the host probes the apps when it builds its catalogue
# the plain action of tenant-graph runs before the probe, which then refuses the lazy one
rv.graph_plain_before = p.callFunction("run", "tenant-graph", "plain", NOTHING);
rv.trigger_supported_before = TenantActionRunner::supportsPoll("tenant-graph", "trigger");
# Registration has completed. Simulate a catalogue that fails the host's next build.
{
    File f();
    f.open2(ENV.QORE_TEST_BUILD_ERROR_CATALOGUE, O_WRONLY | O_TRUNC);
    f.write("throw new Error('planned load failure');");
}
rv.probe = TenantActionRunner::probeApps(("tenant-test", "tenant-vm-app", "tenant-scan-error", "tenant-build-error", "tenant-graph"));
# a name that is probed before a catalogue registers an app with it
rv.late_probe = TenantActionRunner::probeApps("tenant-late")."tenant-late";
{
    # an absolute path: a pool takes a relative one as that of a file in the current directory
    string script = realpath(get_script_dir()) + "/tenant-late-catalogue.js";
    JavaScriptProgramPool pool("var exports = {};\nasync function runWithTimeout(p, d) { "
        "return await (typeof p === 'function' ? p() : p); }\n" + ReadOnlyFile::readTextFile(script), script,
        sub (V8::JavaScriptProgram pgm) {
            pgm.getGlobal().exports.actionsCatalogue.registerAppActions(TypeScriptActionInterface::getInterface());
        });
    rv.late_info = TenantActionRunner::getActionInfo(<TsTenantContext>{"tenant": "s"}, "tenant-late", "run").tenant_available;
    rv.late_run = p.callFunction("run", "tenant-late", "run", NOTHING);
}
foreach string app in ("tenant-scan-error", "tenant-build-error") {
    rv.info_available{app} = TenantActionRunner::getActionInfo(<TsTenantContext>{"tenant": "s"}, app, "run").tenant_available;
    rv.refusal{app} = p.callFunction("run", app, "run", NOTHING);
    rv.event_refusal{app} = p.callFunction("eventRefusal", app);
}
rv.graph_plain = p.callFunction("run", "tenant-graph", "plain", NOTHING);
rv.graph_lazy = p.callFunction("run", "tenant-graph", "lazy", NOTHING);
rv.trigger_supported = TenantActionRunner::supportsPoll("tenant-graph", "trigger");
rv.trigger_poll = p.callFunction("pollRefusal", "tenant-graph", "trigger");
rv.trigger_events = p.callFunction("eventRefusal", "tenant-graph", "trigger");
rv.graph_lazy_info = TypeScriptActionInterface::TenantActionRunner::getActionInfo(<TsTenantContext>{"tenant": "s"}, "tenant-graph", "lazy"){"tenant_available", "tenant_unsupported_builtin", "tenant_unsupported_package"};
rv.graph_plain_info = {"tenant_available": TypeScriptActionInterface::TenantActionRunner::getActionInfo(<TsTenantContext>{"tenant": "s"}, "tenant-graph", "plain").tenant_available};
rv.vm_info = TypeScriptActionInterface::TenantActionRunner::getActionInfo(<TsTenantContext>{"tenant": "s"}, "tenant-vm-app", "run"){"tenant_available", "tenant_unsupported_builtin"};
printf("%s\n", make_json(rv));
