// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of tenant-unconfirmed-requests.qtest: its action runs an action of a shipped app; the
// connection's option "request" describes it (JSON: app, call, args and url).  The test replaces DIST by the directory
// of the built catalogue
const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});

// the test's server takes the place of the services, whichever client a library uses
let service;
const http = require("http");
const https = require("https");
const send = http.request;
const request = (first, second, third) => {
    const named = typeof first === "string" || first instanceof URL;
    const url = named ? new URL(first) : undefined;
    const options = named ? (typeof second === "object" ? second : {}) : first;
    const headers = Object.fromEntries(Object.entries(options.headers || {})
        .filter(([name]) => !/^(host|expect)$/i.test(name)));
    return send(service + (url ? url.pathname + url.search : options.path), {method: options.method, headers},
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
    const answer = await sendFetch(service + url.pathname + url.search, options);
    // Microsoft's library compares it with the address of a redirect
    Object.defineProperty(answer, "url", {value: url.href});
    return answer;
};

const apps = {};
const missing = {};
for (const name of ["teams", "webflow", "amazon-ses", "contentful", "claude", "patreon"]) {
    try {
        apps[name] = require("DIST/apps/" + name).default("en");
    } catch (e) {
        missing[name] = String(e.message);
    }
}

// a class that the library of an app uses for each request, and that not every restricted program has
const needs = {"claude": "FormData"};

const run = async ({app, call, args}) => {
    if (needs[app] && !globalThis[needs[app]]) {
        return {"lacks": needs[app]};
    }
    if (missing[app]) {
        return {"missing": missing[app]};
    }
    const conn_opts = {"token": "made-up", "region": "eu-west-1", "access_key_id": "made-up",
        "secret_access_key": "made-up", "accessKeyId": "made-up", "secretAccessKey": "made-up"};
    const action = apps[app].actions.find((item) => item.action === call);
    const result = action && action.api_function
        ? await action.api_function(args, {}, {conn_opts, "opts": args})
        : await action.webhook_register({conn_opts, "opts": args, "data": args}, "https://hook.example.com/x");
    return {"result": JSON.stringify(result) || "nothing"};
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "unconfirmed-test", "display_name": "Unconfirmed", "short_desc": "U", "desc": "U",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-unconfirmed-test://conn.example.com"},
            "rest_modifiers": {"options": {"request": opt("request")}}});
        api.registerAction({"app": "unconfirmed-test", "action": "go", "display_name": "go", "short_desc": "go",
            "desc": "go", "action_code": 2, "api_function": async (obj, opts, ctx) => {
                const r = JSON.parse(ctx.conn_opts.request);
                service = r.url;
                try {
                    return await run(r);
                } catch (e) {
                    return {"error": String(e.message)};
                }
            }});
    },
};
