// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of tenant-redirects-shipped.qtest: its action runs an action of a shipped app; the connection's option
// "request" describes it (JSON: app, call, args, url and raise).  RedirectShippedEnv.qm replaces DIST by the directory
// of the built catalogue
const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});

// the test's server takes the place of the services, whichever client a library uses.  The address of a test's server
// stays as it is: it is the one that a redirect leads to
let service;
const aim = (url) => url.hostname === "127.0.0.1" ? url.href : service + url.pathname + url.search;
const http = require("http");
const https = require("https");
const send = http.request;
const request = (first, second, third) => {
    const named = typeof first === "string" || first instanceof URL;
    const options = named ? (typeof second === "object" ? second : {}) : first;
    const url = named ? new URL(first) : new URL((options.protocol || "https:") + "//"
        + (options.hostname || options.host) + (options.port ? ":" + options.port : "") + options.path);
    const headers = Object.fromEntries(Object.entries(options.headers || {})
        .filter(([name]) => !/^(host|expect)$/i.test(name)));
    return send(aim(url), {"method": options.method, headers},
        [first, second, third].find((value) => typeof value === "function"));
};
http.request = https.request = request;
const sendFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
    const named = typeof input === "string" || input instanceof URL;
    const url = new URL(named ? input : input.url);
    const {agent, dispatcher, signal, ...options} = init || {};
    if (!named) {
        options.method = options.method || input.method;
        options.headers = options.headers || input.headers;
        options.body = options.body
            || (typeof input.text === "function" && input.body ? await input.text() : input.body);
    }
    const answer = await sendFetch(aim(url), options);
    // Microsoft's library compares it with the address of a redirect
    Object.defineProperty(answer, "url", {"value": url.href});
    return answer;
};

const apps = {};
const missing = {};
for (const name of ["teams", "contentful", "claude", "patreon", "google-chat"]) {
    try {
        apps[name] = require("DIST/apps/" + name).default("en");
    } catch (e) {
        missing[name] = String(e.message);
    }
}

const run = async ({app, call, args}) => {
    if (missing[app]) {
        return {"missing": missing[app]};
    }
    const conn_opts = {"token": "made-up"};
    const action = apps[app].actions.find((item) => item.action === call);
    const result = action && action.api_function
        ? await action.api_function(args, {}, {conn_opts, "opts": args})
        : await action.webhook_register({conn_opts, "opts": args, "data": args}, "https://hook.example.com/x");
    return {"result": JSON.stringify(result) || "nothing"};
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "redirects-shipped-test", "display_name": "Redirects", "short_desc": "R", "desc": "R",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-redirects-shipped-test://conn.example.com"},
            "rest_modifiers": {"options": {"request": opt("request")}}});
        api.registerAction({"app": "redirects-shipped-test", "action": "go", "display_name": "go", "short_desc": "go",
            "desc": "go", "action_code": 2, "api_function": async (obj, opts, ctx) => {
                const r = JSON.parse(ctx.conn_opts.request);
                service = r.url;
                try {
                    return await run(r);
                } catch (e) {
                    if (r.raise) {
                        throw e;
                    }
                    return {"error": String(e.message)};
                }
            }});
    },
};
