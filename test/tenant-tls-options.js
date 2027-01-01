// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of tenant-tls-options.qtest: its action makes the request that its request describes (via, url and init) and
// returns the answer; its event source emits the answer of the request that its options describe
const opt = (type, name) => ({"type": type, "display_name": name, "short_desc": name, "desc": name});
const viaHttp = (url, init) => new Promise((resolve, reject) => {
    const r = require(url.startsWith("https:") ? "https" : "http").request(url, init, (res) => {
        let text = "";
        res.on("data", (d) => { text += d; });
        res.on("end", () => resolve({"status": res.statusCode, "text": text, "location": res.headers.location}));
    });
    r.on("error", reject);
    r.end(init.body);
});
const viaFetch = async (url, init) => {
    const r = await fetch(url, init);
    return {"status": r.status, "text": await r.text()};
};
const go = async (r, ctx) => {
    if (r.set) {
        // what the app's code does with its own copy of the connection's options
        Object.assign(ctx.conn_opts, r.set);
    }
    const stringify = JSON.stringify;
    let changed;
    if (r.keys) {
        // the program's text for the host is not made with the function that the app can replace
        JSON.stringify = (v, ...args) => stringify(v && v.url ? {...v, ...r.keys} : v, ...args);
        // what the replaced function gives for the address
        changed = {"changed": JSON.parse(JSON.stringify({"url": r.url}))};
    }
    try {
        const rv = await (r.via === "http" ? viaHttp : viaFetch)(r.url, r.init || {});
        // http.request() gives a redirect as its answer, as in Node.js: the app follows it with a request of its own
        if (r.follow && rv.location) {
            return {...await viaHttp(new URL(rv.location, r.url).href, {}), ...changed};
        }
        return {...rv, ...changed};
    } catch (e) {
        return {"error": String(e.message), ...changed};
    } finally {
        JSON.stringify = stringify;
    }
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "tls-test", "display_name": "TLS", "short_desc": "T", "desc": "T", "groups": ["Other"],
            "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "https://{{server}}"},
            "rest_modifiers": {"url_template_options": ["server"], "options": {"server": {...opt("string", "server"), "required": true}}}});
        api.registerAction({"app": "tls-test", "action": "go", "display_name": "go", "short_desc": "go", "desc": "go",
            "action_code": 2,
            "options": {"url": {...opt("string", "url"), "required": true}, "via": opt("string", "via")},
            "api_function": async (obj, opts, ctx) => await go({"url": ctx.opts.url, "via": ctx.opts.via}, ctx)});
        api.registerAction({"app": "tls-test", "action": "raw", "display_name": "raw", "short_desc": "raw", "desc": "raw",
            "action_code": 2, "api_function": async (obj, opts, ctx) => await go(obj, ctx)});
        api.registerAction({"app": "tls-test", "action": "events", "display_name": "events", "short_desc": "events",
            "desc": "events", "action_code": 1,
            "event_info": {"desc": "e", "type": {"type": "hash", "fields": {"text": opt("string", "text")}}},
            "event_function": async (ctx, emit) => { emit(await go({"url": ctx.opts.url}, ctx)); }});
        // a trigger for single polls: a request for each URL, one after the other, each after an event of the loop
        api.registerAction({"app": "tls-test", "action": "single", "display_name": "single", "short_desc": "single",
            "desc": "single", "action_code": 1, "single_poll": true,
            "event_info": {"desc": "e", "type": {"type": "hash", "fields": {"text": opt("string", "text")}}},
            "event_function": async (ctx, emit, isStopped, checkpoint) => {
                for (const url of ctx.opts.urls) {
                    emit(await go({url}, ctx));
                    await new Promise((resolve) => setTimeout(resolve, 1));
                }
                checkpoint.set({"done": true});
            }});
        api.registerAction({"app": "tls-test", "action": "update", "display_name": "update", "short_desc": "update",
            "desc": "update", "action_code": 2, "api_function": async (obj) => ({"connection_update": obj.update})});
        // apps whose post-auth functions return the options in the connection's option "returned"
        const postAuth = async (ctx) => JSON.parse(ctx.conn_opts.returned || "{}");
        const functions = {
            "tls-auth-test": {"set_options_post_auth": postAuth, "set_options_post_auth_code": postAuth},
            "tls-auth-one": {"set_options_post_auth": postAuth},
            "tls-auth-code": {"set_options_post_auth_code": postAuth},
        };
        for (const [app, f] of Object.entries(functions)) {
            api.registerApp({"name": app, "display_name": app, "short_desc": "T", "desc": "T", "groups": ["Other"],
                "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
                "rest": {"data": "json", "url": "https://{{server}}"},
                "rest_modifiers": {"url_template_options": ["server"], ...f, "options": {
                    "server": {...opt("string", "server"), "required": true}, "returned": opt("string", "returned")}}});
            api.registerAction({app, "action": "raw", "display_name": "raw", "short_desc": "raw", "desc": "raw",
                "action_code": 2, "api_function": async (obj, opts, ctx) => await go(obj, ctx)});
        }
        // an app whose connection has a client of another class
        api.registerApp({"name": "tls-aws-test", "display_name": "AWS", "short_desc": "T", "desc": "T", "groups": ["Other"],
            "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "https://{{server}}"},
            "rest_modifiers": {"aws_service": "s3", "url_template_options": ["server"],
                "options": {"server": {...opt("string", "server"), "required": true}}}});
    },
};
