// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// An app whose requests use a connection again that an earlier call has left open

const http = require("http");
const https = require("https");

const text = (name) => ({"display_name": name, "short_desc": name, "desc": name});
const opt = (name) => ({"type": "string", ...text(name)});
const App = "idle-connections";

const request = (service, onSocket) => new Promise((resolve, reject) => {
    const req = (service.startsWith("https:") ? https : http).request(service, {"method": "POST"}, (res) => {
        res.resume();
        res.on("end", () => resolve({"reused": String(req.reusedSocket)}));
    });
    req.on("socket", (socket) => onSocket && onSocket(socket));
    req.on("error", reject);
    req.end("{}");
});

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
        action("node", async (obj, opts, ctx) => request(ctx.conn_opts.service));
        action("fetch", async (obj, opts, ctx) => {
            const res = await fetch(ctx.conn_opts.service, {"method": "POST", "body": "{}"});
            await res.text();
            return {"status": String(res.status)};
        });
        // the end of the connection, after the call, makes an error that nobody handles; not in the "end" event, as
        // Node.js then does not drop the connection, also without this module
        action("throws-later", async (obj, opts, ctx) => request(ctx.conn_opts.service, (socket) =>
            socket.on("close", () => { throw new Error("left by an earlier call"); })));
    },
};
