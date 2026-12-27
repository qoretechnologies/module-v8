// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of tenant-connection-direct.qtest: each kind of function returns the runtime that it runs in

// a restricted program refuses child_process, the full runtime of the catalogue does not
const runtime = () => {
    try {
        require('child_process');
        return 'full';
    } catch (e) {
        return 'restricted';
    }
};

const opt = (name, extra) => Object.assign({"type": "string", "display_name": name, "short_desc": name, "desc": name}, extra);

// an option whose dependent option is named after the runtime that gives it
const key = () => opt("key", {
    "allowed_values": [{"display_name": "A", "short_desc": "A", "desc": "A", "value": "A"}],
    "get_dependent_options": async () => ({["dep_" + runtime()]: opt("dep", {})}),
});

// options whose dependent option is named after the account and another option that the function reads
const account = (extra) => async (ctx) => {
    if (ctx.conn_opts.option_fetch) {
        await (await fetch(ctx.conn_opts.option_fetch)).text();
    }
    return {["dep_" + ctx.conn_opts.token + "_" + ctx.opts.sheet]: opt("dep", extra)};
};
const accounts = () => ({
    "narrow": opt("narrow", {"get_dependent_options": account({})}),
    "wide": opt("wide", {"get_dependent_options": account({"required": false})}),
    // a dependent option with a function of its own
    "func": opt("func", {"get_dependent_options": async (ctx) => ({"dep_func": opt("dep_func", {
        "get_allowed_values": async (c) => [{"display_name": "x", "short_desc": "x", "desc": "x",
            "value": c.conn_opts.token}],
    })})}),
    "sheet": opt("sheet", {}),
});

const base = (name, display_name, rest_modifiers) => ({
    "name": name,
    "display_name": display_name,
    "short_desc": display_name,
    "desc": display_name,
    "groups": ["Other"],
    "logo": "PHN2Zy8+",
    "logo_file_name": "test.svg",
    "logo_mime_type": "image/svg+xml",
    "rest": {
        "data": "json",
        "url": "tsrest-" + name + "://conn.example.com",
    },
    "rest_modifiers": rest_modifiers,
});

const records = {
    "get_table_list": async () => ["items"],
    "get_record_type": async () => ({
        "type": "hash",
        "fields": {"runtime": opt("runtime", {"example_value": "full", "required": true})},
    }),
    "search_records": async (ctx) => {
        if (ctx.conn_opts.search_fetch) {
            await (await fetch(ctx.conn_opts.search_fetch)).text();
        }
        let left = 2;
        return async () => left-- > 0 ? {"runtime": [runtime()]} : undefined;
    },
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({
            ...base("tenant-direct", "Tenant Direct", {
                "options": {
                    "marker": opt("marker", {}),
                    "code_marker": opt("code_marker", {}),
                    "seen": opt("seen", {}),
                    "fetch": opt("fetch", {}),
                    "search_fetch": opt("search_fetch", {}),
                    "option_fetch": opt("option_fetch", {}),
                    // named as the host's keys of a connection's configuration
                    "sandboxed": opt("sandboxed", {}),
                    "group_namespace": opt("group_namespace", {}),
                },
                "set_options_post_auth": async (ctx) => {
                    if (!ctx.conn_opts.fetch) {
                        return {"marker": runtime(), "seen": ctx.conn_opts.token};
                    }
                    // code that a timer resumes, on another thread than the call's
                    await new Promise((r) => setTimeout(r, 10));
                    try {
                        await fetch(ctx.conn_opts.fetch);
                        return {"seen": "sent"};
                    } catch (e) {
                        return {"seen": String(e.err) + " " + String(e.message)};
                    }
                },
                "set_options_post_auth_code": async () => ({"code_marker": runtime()}),
            }),
            ...records,
        });
        // an app whose function names a required option that is missing
        api.registerApp(base("tenant-direct-required", "Tenant Required", {
            "options": {"site": opt("site", {})},
            "required_options": "site",
            "set_options_post_auth": async (ctx) => {
                if (!ctx.conn_opts.site) {
                    const e = new Error('enter your site');
                    e.err = 'CONNECTION-OPTION-ERROR';
                    throw e;
                }
                return {};
            },
        }));
        // an OAuth2 app, whose function runs after a login and a token refresh; the test replaces its URLs
        const oauth = base("tenant-direct-oauth", "Tenant OAuth", {
            "options": {"code_marker": opt("code_marker", {})},
            "set_options_post_auth_code": async () => ({"code_marker": runtime()}),
        });
        Object.assign(oauth.rest, {
            "url": "https://rest.example.com",
            "oauth2_grant_type": "authorization_code",
            "oauth2_auth_url": "https://auth.example.com/authorize",
            "oauth2_token_url": "https://auth.example.com/token",
        });
        api.registerApp(oauth);
        api.registerAction({
            "app": "tenant-direct-oauth",
            "action": "run",
            "display_name": "run",
            "short_desc": "run",
            "desc": "run",
            "action_code": 2,
            "api_function": async () => ({"runtime": runtime()}),
        });
        // an app whose connections are created without a call
        api.registerApp({...base("tenant-direct-plain", "Tenant Plain", {
            "options": {"search_fetch": opt("search_fetch", {})},
        }), ...records});
        api.registerAction({
            "app": "tenant-direct-plain",
            "action": "run",
            "display_name": "run",
            "short_desc": "run",
            "desc": "run",
            "action_code": 2,
            "api_function": async () => ({"runtime": runtime()}),
        });
        for (const app of ["tenant-direct", "tenant-direct-plain"]) {
            api.registerAction({
                "app": app,
                "action": "types",
                "display_name": "types",
                "short_desc": "types",
                "desc": "types",
                "action_code": 2,
                "api_function": async () => ({"runtime": runtime()}),
                "options": {"key": key(), ...accounts(), "where": opt("where", {
                    "get_allowed_values": async () => [{"display_name": "w", "short_desc": "w", "desc": "w",
                        "value": runtime()}],
                })},
            });
            api.registerAction({
                "app": app,
                "action": "events",
                "display_name": "events",
                "short_desc": "events",
                "desc": "events",
                "action_code": 1,
                "options": {"key": key(), ...accounts()},
                "event_function": async (ctx, emit, isStopped) => {
                    while (!isStopped()) {
                        emit({"runtime": runtime()});
                        await new Promise((r) => setTimeout(r, 10));
                    }
                },
                "event_info": {"desc": "events", "type": {"type": "hash", "fields": {"runtime": opt("runtime", {})}}},
            });
        }
    },
};
