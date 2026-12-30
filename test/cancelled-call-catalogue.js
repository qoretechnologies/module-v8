// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// An app with a time limit far above the ones of the test: "held" and "held-later" wait for the answer of a service,
// "quick" does not

const text = (name) => ({"display_name": name, "short_desc": name, "desc": name});
const opt = (name) => ({"type": "string", ...text(name)});
const App = "cancelled-call";

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({
            "name": App,
            ...text(App),
            "groups": ["Other"],
            // in seconds
            "io_timeout_secs": 600,
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            "rest": {
                "data": "json",
                "url": "tsrest-" + App + "://conn.example.com",
            },
            "rest_modifiers": {
                "options": {"service": opt("service")},
            },
        });
        const action = (name, code) => api.registerAction({"app": App, "action": name, ...text(name), "action_code": 2,
            "api_function": code, "options": {"label": opt("label")}});
        action("held", async (obj, opts, ctx) => (await fetch(ctx.conn_opts.service + "/held")).json());
        // the request is made after an await, so not by the thread of the caller; the host ends a tenant's fetch()
        // after 60 seconds, so this request has a time limit of its own
        action("held-later", async (obj, opts, ctx) => {
            await new Promise((resolve) => setTimeout(resolve, 1));
            return new Promise((resolve, reject) => {
                require("http").get(ctx.conn_opts.service + "/held", {"timeout": 600000}, (res) => {
                    res.resume();
                    res.on("end", () => resolve({"label": "held"}));
                }).on("error", reject);
            });
        });
        action("quick", async (obj) => ({"label": obj.label}));
    },
};
