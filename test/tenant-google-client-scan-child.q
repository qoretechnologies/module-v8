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

map TypeScriptActionInterface::initApp($1, True), ARGV;
hash<string, hash<auto>> r = TenantActionRunner::probeApps(ARGV);
hash<auto> rv = {};
foreach string app in (ARGV) {
    rv{app} = r{app}.error ? {"error": True} : !r{app}.available ? r{app}{"builtin", "package"}
        : (r{app}.unavailable_actions ?? {}).firstValue() ?? "available";
}
printf("%s\n", make_json(rv));
