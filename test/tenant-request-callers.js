// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of tenant-request-callers.qtest: each of its functions does what the connection's option "request" describes
// (JSON: via, url and init for a request; "then": "throw" lets a callback throw after it) and returns the answer; with
// "in", only the function of the table that it names ("tables" or "type") does it, as the others call these first
const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});

const viaHttp = (...args) => new Promise((resolve, reject) => {
    const r = require("http").request(...args, (res) => {
        let text = "";
        res.on("data", (d) => { text += d; });
        res.on("end", () => resolve({"status": res.statusCode, "text": text}));
    });
    r.on("error", reject);
    r.end();
});

const vias = {
    "fetch": async (url, init) => {
        const r = await fetch(url, init);
        return {"status": r.status, "text": await r.text(), "url": r.url};
    },
    "http": (url, init) => viaHttp(url, {"headers": init.headers}),
    // the URL as the options of http.request()
    "options": (options, init) => viaHttp({...options, "headers": init.headers}),
};

const request = async (ctx) => {
    const r = JSON.parse(ctx.conn_opts.request);
    const answer = r.url ? await vias[r.via || "fetch"](r.url, r.init || {}) : {"text": "no request"};
    if (r.then === "throw") {
        setImmediate(() => { throw new Error("the callback failed"); });
        // the exception ends the call while it waits here
        return await new Promise((resolve) => setTimeout(() => resolve({"text": "nothing was thrown"}), 10000));
    }
    return answer;
};

const requestIn = async (ctx, name) => JSON.parse(ctx.conn_opts.request).in === name ? request(ctx) : undefined;

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "request-callers-test", "display_name": "Callers", "short_desc": "C", "desc": "C",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-request-callers-test://conn.example.com"},
            "rest_modifiers": {"options": {"request": opt("request")}},
            "get_table_list": async (ctx) => {
                const answer = await requestIn(ctx, "tables");
                return ["items", ...(answer ? [answer.text] : [])];
            },
            "get_record_type": async (ctx) => {
                const answer = await requestIn(ctx, "type");
                return {"type": "hash",
                    "fields": {"text": opt("text"), ...(answer && {[answer.text]: opt(answer.text)})}};
            },
            "create_records": async (ctx) => { await request(ctx); },
            "upsert_records": async (ctx, recs) => { await request(ctx); return recs.text.map(() => "inserted"); },
            "search_records": async (ctx) => {
                let answer = await request(ctx);
                return async () => {
                    const rv = answer && {"text": [answer.text]};
                    answer = undefined;
                    return rv;
                };
            }});
        // the action gives the error of its request as a value
        api.registerAction({"app": "request-callers-test", "action": "go", "display_name": "go", "short_desc": "go",
            "desc": "go", "action_code": 2, "api_function": async (obj, opts, ctx) => {
                try {
                    return await request(ctx);
                } catch (e) {
                    return {"error": String(e.message)};
                }
            }});
        api.registerAction({"app": "request-callers-test", "action": "options", "display_name": "options",
            "short_desc": "options", "desc": "options", "action_code": 2,
            "api_function": (obj, opts, ctx) => request(ctx), "options": {
                "list": {...opt("list"), "get_allowed_values": async (ctx) => {
                    const {text} = await request(ctx);
                    return [{"display_name": text, "short_desc": text, "desc": text, "value": text}];
                }},
                "key": {...opt("key"), "get_dependent_options": async (ctx) => (
                    {["dep_" + (await request(ctx)).text]: opt("dep")})},
            }});
        api.registerAction({"app": "request-callers-test", "action": "events", "display_name": "events",
            "short_desc": "events", "desc": "events", "action_code": 1,
            "event_info": {"desc": "events", "type": {"type": "hash", "fields": {"text": opt("text")}}},
            "event_function": async (ctx, emit) => { emit({"text": (await request(ctx)).text}); }});
        api.registerAction({"app": "request-callers-test", "action": "poll", "display_name": "poll",
            "short_desc": "poll", "desc": "poll", "action_code": 1, "single_poll": true,
            "event_info": {"desc": "poll", "type": {"type": "hash", "fields": {"text": opt("text")}}},
            "event_function": async (ctx, emit, isStopped, checkpoint) => {
                emit({"text": (await request(ctx)).text});
                checkpoint.set({"last": 1});
            }});
    },
};
