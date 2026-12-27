// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of tenant-redirects.qtest: its action makes the request that the connection's option "request" describes
// (JSON: via, url and init) and returns the answer
const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});
const viaHttp = (url, init) => new Promise((resolve, reject) => {
    const r = require(url.startsWith("https:") ? "https" : "http").request(url, {"method": init.method, "headers": init.headers}, (res) => {
        let text = "";
        res.on("data", (d) => { text += d; });
        res.on("end", () => resolve({"status": res.statusCode, "text": text}));
    });
    r.on("error", reject);
    r.end(init.body);
});
const viaFetch = async (url, init) => {
    const r = await fetch(url, init);
    return {"status": r.status, "text": await r.text(), "url": r.url, "redirected": r.redirected, "location": r.headers.get("location")};
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "redirect-test", "display_name": "Redirects", "short_desc": "R", "desc": "R", "groups": ["Other"],
            "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-redirect-test://conn.example.com"},
            "rest_modifiers": {"options": {"request": opt("request")}}});
        api.registerAction({"app": "redirect-test", "action": "go", "display_name": "go", "short_desc": "go", "desc": "go",
            "action_code": 2, "api_function": async (obj, opts, ctx) => {
                const r = JSON.parse(ctx.conn_opts.request);
                // an error of the request is the action's error
                if (r.fail) {
                    return await (r.via === "http" ? viaHttp : viaFetch)(r.url, r.init || {});
                }
                try {
                    return await (r.via === "http" ? viaHttp : viaFetch)(r.url, r.init || {});
                } catch (e) {
                    return {"error": String(e.message)};
                }
            }});
    },
};
