#!/usr/bin/env qore
# Copyright 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
# Child of ts-pending-app-catalogue-dir.qtest: initializes an app registered pending from the data index from a
# working directory that is not its catalogue directory
%modern
%requires ProviderIndexUtil

const AppName = "PendingDirApp";

ProviderIndexUtil::addAppToCache({
    "name": AppName,
    "scheme": "tsrest-pendingdirapp",
    "display_name": AppName,
    "short_desc": "pending",
    "desc": "pending",
});

Program p();
p.parse("%modern
%requires TypeScriptActionInterface
chdir('/');
printf('pending=%y\\n', TypeScriptActionInterface::getPendingApps());
TypeScriptActionInterface::initApp('PendingDirApp');
printf('initialized\\n');
", "child");
p.run();
