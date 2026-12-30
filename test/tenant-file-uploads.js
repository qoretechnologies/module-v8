// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of tenant-file-uploads.qtest: its action gives its option "file" to an action of a shipped app; the
// connection's option "request" describes it (JSON: app, call, args and url).  The test replaces DIST by the directory
// of the built catalogue
const opt = (name, type) => ({"type": type, "display_name": name, "short_desc": name, "desc": name});

// the test's server takes the place of the services
let service;
const sendFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
    const url = new URL(input);
    return sendFetch(service + "/" + url.host + url.pathname + url.search, init);
};

const apps = {};
for (const name of ["firebase", "slack"]) {
    apps[name] = require("DIST/apps/" + name).default("en");
}

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "upload-test", "display_name": "Upload", "short_desc": "U", "desc": "U",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-upload-test://conn.example.com"},
            "rest_modifiers": {"options": {"request": opt("request", "string")}}});
        api.registerAction({"app": "upload-test", "action": "go", "display_name": "go", "short_desc": "go",
            "desc": "go", "action_code": 2, "options": {"file": {...opt("file", "file"), "required": true}},
            "api_function": async (obj, opts, ctx) => {
                const r = JSON.parse(ctx.conn_opts.request);
                service = r.url;
                const args = {...r.args, "file": obj.file};
                try {
                    const action = apps[r.app].actions.find((item) => item.action === r.call);
                    const result = await action.api_function(args, {},
                        {"conn_opts": {"token": "made-up"}, "opts": args});
                    return {"result": JSON.stringify(result)};
                } catch (e) {
                    return {"error": String(e.message)};
                }
            }});
    },
};
