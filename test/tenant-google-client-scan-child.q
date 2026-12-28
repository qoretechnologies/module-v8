#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
# the child of tenant-google-client-scan.qtest: scans the apps that are given and prints the results as JSON

%modern
%no-child-restrictions

%requires v8
%requires TypeScriptActionInterface
%requires json

#! an import() that runs when its file is loaded makes no app unavailable, but the scan reports it
*hash<auto> sub reported(*hash<auto> findings) {
    list<hash<auto>> all = findings.shared ?? ();
    map all += $1, (findings.actions ?? {}).iterator();
    return (map ("reported": $1.builtin, "package": $1.package), all, $1.builtin == "import()" && !$1.lazy)[0];
}

map TypeScriptActionInterface::initApp($1, True), ARGV;
hash<string, hash<auto>> r = TenantActionRunner::probeApps(ARGV);
hash<auto> rv = {};
foreach string app in (ARGV) {
    rv{app} = r{app}.error ? {"error": r{app}.error} : !r{app}.available ? r{app}{"builtin", "package"}
        : (r{app}.unavailable_actions ?? {}).firstValue() ?? reported(r{app}.builtin_sources) ?? "available";
}
printf("%s\n", make_json(rv));
