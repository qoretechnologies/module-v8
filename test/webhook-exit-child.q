# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
#
# A process that ends while a webhook trigger is started (see webhook-registration.qtest)

%modern
%prepend-module-path "${SCRIPT_DIR}/../qlib"

%requires DataProvider

%include webhook-address-log-cases.q

#! Keeps the trigger until the process ends
class Keeper {
    public {
        static auto prov;
    }
}

const Address = "https://127.0.0.1:1/webhooks/invented-secret-93ac1f";

setUpApp(get_script_dir() + "/webhook-address-catalogue.js",
    hash<auto> sub (hash<auto> h) { return {"url": Address}; }, sub (hash<auto> info) {});
Keeper::prov = getProvider("hook");
Keeper::prov.registerObserver(new NoObserver());
Keeper::prov.observersReady();
printf("started\n");
