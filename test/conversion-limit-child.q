#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
# the child of conversion-limit-<n>.qtest: makes one call and prints what it returned as JSON, with the most memory used

%modern
%no-child-restrictions

%requires v8
%requires json
%requires TypeScriptActionInterface

%exec-class ConversionLimitChild

class ConversionLimitChild {
    public {
        const App = "conversion-limit";
        const HangGuard = 5m;
    }

    private {
        Queue polled();
        hash<TsTenantContext> ctx = <TsTenantContext>{"tenant": "t"};
    }

    constructor() {
        # the module's log has the data of errors
        DataProvider::setGlobalLogger(new Logger("test", LoggerLevel::getLevelFatal()));
        string name = shift ARGV;
        # the process server runs, as in a host that uses it for its own calls
        bool server = name =~ /^server:/;
        name =~ s/^server://;
        # the memory limit of the tenants in MiB, if it is not the default
        *string limit = shift ARGV;
        if (limit) {
            TenantActionRunner::setTenantLimits(<TsTenantLimits>{"heap_limit": limit.toInt() * 1024 * 1024});
        }
        string script = get_script_dir() + "/conversion-limit-catalogue.js";
        JavaScriptProgramPool pool("var exports = {};\n" + ReadOnlyFile::readTextFile(script), script,
            sub (JavaScriptProgram pgm) {
                pgm.getGlobal().exports.actionsCatalogue.registerAppActions(TypeScriptActionInterface::getInterface());
            });
        TenantActionRunner::setCatalogue(script, (get_script_dir(),), pool);
        TenantActionRunner::setEgressPolicy(bool sub (string tenant, *string connection, hash<UrlInfo> url,
                list<string> ips) {
            polled.get();
            return False;
        });
        if (server) {
            setenv("PATH", get_script_dir() + "/../bin:" + getenv("PATH"));
            TypeScriptActionInterface::startServer();
        }
        on_exit if (server) {
            TypeScriptActionInterface::shutdownServer();
        }
        int start = getPeak();
        hash<auto> rv;
        try {
            rv = name =~ /^(unbuilt-)?event/ ? events(name) : (name =~ /^poll/ ? poll(name) : call(name));
        } catch (hash<ExceptionInfo> ex) {
            # the size of the description, as it can have the data
            rv = {"err": ex.err, "desc": ex.desc.substr(0, 200), "desc_size": ex.desc.size(),
                "limit": ex.arg.typeCode() == NT_HASH ? ({} + ex.arg).limit : NOTHING};
        }
        printf("%s\n", make_json(rv + {"mb": (getPeak() - start) / 1024,
            "server": TypeScriptActionInterface::checkServer()}));
    }

    private hash<auto> call(string name) {
        auto rv;
        if (name =~ /^(search|create|upsert)-/) {
            (string action, string table) = name.split("-");
            hash<auto> records;
            if (action != "search") {
                records.records = map ("id": $1, "data": "a"), xrange(table == "large" ? 20 : 2);
            }
            hash<auto> req = {"table": table} + records;
            rv = TenantActionRunner::exec(ctx, App, action, req);
        } else {
            rv = TenantActionRunner::exec(ctx, App, name, NOTHING);
        }
        return {"size": JavaScriptProgram::getDataSize(rv)};
    }

    private hash<auto> poll(string name) {
        string id = TenantActionRunner::startPoll(ctx, App, name, NOTHING, NOTHING, <TsTenantPollOptions>{});
        return {"count": TenantActionRunner::waitPoll(ctx, id).events.size()};
    }

    private hash<auto> events(string name) {
        string id = TenantActionRunner::startEvents(ctx, App, name);
        on_exit TenantActionRunner::stopEvents(ctx, id);
        int count = 0;
        if (name == "event-parts") {
            while (count < 12) {
                int part = 0;
                while (part < 4) {
                    part += TenantActionRunner::pollEvents(ctx, id, 1, HangGuard).events.size();
                }
                count += part;
                polled.push(True);
            }
            return {"count": count};
        }
        # the source ends itself: its events stay queued until then
        while (TenantActionRunner::pollEvents(ctx, id, 0, HangGuard).running) {
        }
        while (*list<auto> l = TenantActionRunner::pollEvents(ctx, id, 1).events) {
            count += l.size();
        }
        return {"count": count};
    }

    #! Returns the most resident memory of the process so far in KiB, or 0 where it is not known
    private int getPeak() {
        *string peak = (ReadOnlyFile::readTextFile("/proc/self/status") =~ x/VmHWM:\s+([0-9]+)/)[0];
        return (peak ?? "0").toInt();
    }
}
