// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of call-limit-program.qtest: a call that waits for an answer when its time limit is reached, and calls that
// make requests one after another, while which the code of an earlier call could go on
const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});
const get = async (conn_opts, path) => {
    const r = await fetch(conn_opts.addr + path, {"headers": {"X-Name": conn_opts.token}});
    return await r.text();
};
// waits for an answer that comes after the time limit, and makes a second request then
const wait = async (conn_opts) => {
    await get(conn_opts, "/hold");
    await get(conn_opts, "/second");
};
let calls = 0;

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        const base = (name) => ({"app": "call-limit-test", "action": name, "display_name": name, "short_desc": name,
            "desc": name, "action_code": 2});
        api.registerApp({"name": "call-limit-test", "display_name": "Limit", "short_desc": "Limit", "desc": "Limit",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-call-limit-test://conn.example.com"},
            "rest_modifiers": {"options": {"addr": opt("addr")}},
            "get_table_list": async () => ["items"],
            "get_record_type": async () => ({"type": "hash", "fields": {"id": {...opt("id"), "type": "number",
                "example_value": 1, "required": true}}}),
            // the first block needs no request; the second one waits
            "search_records": async (ctx) => {
                let block = 0;
                return async () => {
                    if (++block > 1) {
                        await wait(ctx.conn_opts);
                    }
                    return {"id": [block]};
                };
            }});
        api.registerAction({...base("slow"), "io_timeout_secs": 2,
            "api_function": async (obj, opts, ctx) => { ++calls; await wait(ctx.conn_opts); }});
        // gives a function of the program to the caller, which can use the program in another thread with it
        api.registerAction({...base("give"),
            "api_function": async (take) => { ++calls; take((f) => f()); return calls; }});
        // the same, when the module first uses the promise: its then() is called while the time limit is set up
        api.registerAction({...base("give_later"),
            "api_function": (take) => {
                const rv = Promise.resolve(++calls);
                rv.then = (...args) => {
                    delete rv.then;
                    take((f) => f());
                    return rv.then(...args);
                };
                return rv;
            }});
        // the same, for a result without a promise
        api.registerAction({...base("give_value"),
            "api_function": (take) => { ++calls; take((f) => f()); return {calls}; }});
        api.registerAction({...base("call"), "options": {"what": opt("what")},
            "api_function": async (obj, opts, ctx) => {
                ++calls;
                if (obj.what === "error") {
                    // an error of the app with the text of the time limit
                    throw new Error("Request timed out after 2000 ms (the call time limit)");
                }
                if (obj.what === "timer") {
                    // a timer that is due after the one of the time limit of an earlier "slow" call
                    await new Promise((resolve) => setTimeout(resolve, 2100));
                    return {"pid": process.pid, "calls": calls};
                }
                // "some": some requests; "all": requests until the server got the second request of the slow call
                for (let i = 0; obj.what === "all" || i < 50; ++i) {
                    if (await get(ctx.conn_opts, "/ping") === "second" && obj.what === "all") {
                        break;
                    }
                }
                return {"pid": process.pid, "calls": calls};
            }});
    },
};
