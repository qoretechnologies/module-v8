// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of ts-proxy-unanswered.qtest: every answer has the name given with the call
const opt = (name, more) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name, ...more});
const get = async (ctx, path) => {
    const r = await fetch(ctx.conn_opts.addr + path, {"headers": {"X-Name": ctx.conn_opts.token}});
    return await r.text();
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        const base = (name) => ({"app": "answer-test", "action": name, "display_name": name, "short_desc": name, "desc": name});
        api.registerApp({"name": "answer-test", "display_name": "Answer", "short_desc": "Answer", "desc": "Answer",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-answer-test://conn.example.com"},
            "rest_modifiers": {"options": {"addr": opt("addr")}}});
        // the request to "/" + path is answered when the test wants it
        api.registerAction({...base("call"), "action_code": 2, "options": {"path": opt("path")},
            "api_function": async (obj, opts, ctx) => {
                if (obj.path === "error") { throw new Error("error for " + ctx.conn_opts.token); }
                // an error of the app that looks like a closed socket; a call that is sent again and again is ended
                if (obj.path === "epipe") {
                    if (Number(await get(ctx, "/count")) > 5) { return "sent again"; }
                    throw new Error("write EPIPE");
                }
                return await get(ctx, "/" + obj.path);
            }});
        // the options and the type depend on the path, and have a field with the name of the connection
        api.registerAction({...base("typed"), "action_code": 2,
            "options": {"path": opt("path", {"get_dependent_options": async (ctx) => {
                let path = ctx.opts.path;
                // a child that is slow before it makes the request of the path: "/slow" is answered when the test
                // wants it
                if (path.startsWith("slow-")) {
                    await get(ctx, "/slow");
                    path = path.slice(5);
                }
                const name = (await get(ctx, "/" + path)).replace(/[^A-Za-z0-9]/g, "_");
                return {[name]: opt(name)};
            }})},
            "api_function": async (obj, opts, ctx) => await get(ctx, "/quick")});
        api.registerAction({...base("event"), "action_code": 1, "options": {},
            "event_info": {"desc": "e", "type": {"type": "hash", "fields": {"n": {"type": "int", "display_name": "n", "short_desc": "n", "desc": "n"}}}},
            "event_function": async (ctx, raise, should_stop) => {
                // the process in which the function runs
                raise({"n": process.pid});
                while (!should_stop()) { await new Promise((r) => setTimeout(r, 10)); }
            }});
    },
};
