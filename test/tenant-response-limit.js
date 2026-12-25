// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of tenant-response-limit.qtest: its action makes the request that the connection's option "request" describes
// (JSON: url and method) and returns the status and the size of the body, or the error
const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "limit-test", "display_name": "Limit", "short_desc": "L", "desc": "L",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-limit-test://conn.example.com"},
            "rest_modifiers": {"options": {"request": opt("request")}}});
        api.registerAction({"app": "limit-test", "action": "go", "display_name": "go", "short_desc": "go",
            "desc": "go", "action_code": 2, "api_function": async (obj, opts, ctx) => {
                const {url, method} = JSON.parse(ctx.conn_opts.request);
                try {
                    const r = await fetch(url, {method});
                    return {"status": r.status, "size": (await r.arrayBuffer()).byteLength};
                } catch (e) {
                    return {"error": String(e.message)};
                }
            }});
    },
};
