// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The apps of connection-redirects.qtest: a connection has its server in its option "url" or "server"
const opt = (type, name) => ({"type": type, "display_name": name, "short_desc": name, "desc": name});

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        const app = (name, rest, modifiers) => api.registerApp({name, "display_name": name, "short_desc": "T",
            "desc": "T", "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml", "rest": {"data": "json", "url": "https://{{server}}", ...rest},
            "rest_modifiers": {"url_template_options": ["server"], "options": {
                "server": {...opt("string", "server"), "required": true}}, ...modifiers}});
        const ping = {"ping_method": "GET", "ping_path": "/ping"};
        // the login is in a header of the app, whose name does not show it
        app("redirect-key", {...ping, "url": "https://app.example", "oauth2_grant_type": "none",
            "token_api_key_header": "X-Entry"},
            {"url_template_options": undefined, "options": {"url": opt("string", "url")}});
        // the definition has headers, and a function returns one with the login
        app("redirect-auth", {...ping, "oauth2_grant_type": "none",
            "ping_headers": {"X-Format": "format-7", "Accept": "application/json"}},
            {"set_options_post_auth": async (ctx) => ({"headers": {...ctx.conn_opts.headers,
                "X-Pass": "pass-" + ctx.conn_opts.token}})});
        // the connection of an Amazon app has a client of another class
        app("redirect-aws", ping, {"aws_service": "s3"});
    },
};
