#!/usr/bin/env qore
# Copyright 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
# Child of ts-pending-app-catalogue-dir.qtest: initializes an app registered pending from the data index from a
# working directory that is not its catalogue directory
%modern
%requires ProviderIndexUtil

const AppName = "PendingDirApp";

bool stale_index = ENV.QORE_V8_TEST_STALE_INDEX == "1";
if (stale_index) {
    ProviderIndexUtil::addAppToCache({
        "name": "Legacy_App",
        "scheme": "tsrest-legacy_app",
        "display_name": "Legacy",
        "short_desc": "legacy",
        "desc": "legacy",
    });
}
ProviderIndexUtil::addAppToCache({
    "name": AppName,
    "scheme": stale_index ? "tsrest-stalependingdirapp" : "tsrest-pendingdirapp",
    "display_name": AppName,
    "short_desc": "pending",
    "desc": "pending",
});

Program p();
p.parse("%modern
%requires TypeScriptActionInterface
%requires ConnectionProvider
if (ENV.QORE_V8_TEST_STALE_INDEX == '1') {
    list<string> schemes = ConnectionSchemeCache::listAllSchemeNames();
    printf('canonical=%d stale=%d\\n', inlist('tsrest-pendingdirapp', schemes),
        inlist('tsrest-stalependingdirapp', schemes));
}
chdir('/');
printf('pending=%y\\n', TypeScriptActionInterface::getPendingApps());
TypeScriptActionInterface::initApp('PendingDirApp');
printf('initialized\\n');
", "child");
p.run();
