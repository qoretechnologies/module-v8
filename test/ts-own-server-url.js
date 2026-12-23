// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The apps of ts-own-server-url.qtest: "own-server" has a "url" option for the user, "own-server-set" sets it itself in
// its post-auth function, "own-server-code" in the one for its login, and "own-server-none" has no such option
const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});
const apps = {
    "own-server": {"url": opt("url")},
    "own-server-set": {"url": {"type": "string"}, "server": opt("server")},
    "own-server-code": {"url": {"type": "string"}},
    "own-server-none": {"other": opt("other")},
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        for (const [name, options] of Object.entries(apps)) {
            api.registerApp({"name": name, "display_name": name, "short_desc": name, "desc": name,
                "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg",
                "logo_mime_type": "image/svg+xml",
                "rest": {"data": "json", "url": "https://default.invalid", "oauth2_grant_type": "none",
                    "ping_method": "GET", "ping_path": "/api/ping"},
                "rest_modifiers": {"options": options, ...(name == "own-server-set"
                    ? {"set_options_post_auth": (ctx) => ({"url": ctx.conn_opts.server})} : {}),
                    ...(name == "own-server-code" ? {"set_options_post_auth_code": (ctx) => ({})} : {})}});
            // returns the URL that the action gets, and makes a request there if obj.request is set
            api.registerAction({"app": name, "action": "go", "display_name": "go", "short_desc": "go", "desc": "go",
                "action_code": 2, "options": {"request": {"type": "bool", "display_name": "request",
                    "short_desc": "request", "desc": "request"}},
                "api_function": async (obj, opts, ctx) => {
                    const url = ctx.conn_opts.url;
                    return {"url": url, "status": obj?.request
                        ? (await fetch(url.replace(/\/+$/, "") + "/api/items",
                            {"headers": {"Authorization": "Bearer " + ctx.conn_opts.token}})).status : 0};
                }});
        }
    },
};
