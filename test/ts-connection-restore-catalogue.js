// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The apps of ts-connection-restore.qtest: each call of a post-auth function sends a request to the option "report"
const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});
const report = async (ctx, name) => {
    await (await fetch(ctx.conn_opts.report + "/" + name)).text();
    return {"called": name, "pid": String(process.pid)};
};
const app = (name) => ({"name": name, "display_name": name, "short_desc": name, "desc": name, "groups": ["Other"],
    "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
    "rest": {
        "data": "json",
        "url": "https://rest.example.com",
        "oauth2_grant_type": "authorization_code",
        "oauth2_auth_url": "https://auth.example.com/authorize",
        "oauth2_token_url": "https://auth.example.com/token",
    },
    "rest_modifiers": {
        "options": {"report": opt("report"), "called": opt("called"), "pid": opt("pid")},
        "set_options_post_auth": async (ctx) => await report(ctx, name),
    },
});
// a connection without a login, whose function gives a URL that has no scheme
const bare = app("restore-bare");
bare.rest = {"data": "json", "url": "https://rest.example.com"};
bare.rest_modifiers = {"options": {"url": opt("url")},
    "set_options_post_auth": async () => ({"url": "given.example.com"})};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp(app("restore-one"));
        api.registerApp(app("restore-two"));
        api.registerApp(bare);
    },
};
