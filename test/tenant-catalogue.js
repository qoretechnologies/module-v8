// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// A catalogue of a test app for TenantActionRunner (qoretechnologies/qore#6845): each action checks one rule of the
// restricted programs that tenants' calls run in

let axios = null;
try {
    // required while the program loads, as apps do; optional for the test
    axios = require('axios');
} catch (e) {
}

// where a function runs: a restricted program refuses child_process, the full runtime of the catalogue does not
const where = () => {
    try {
        require('child_process');
        return 'full';
    } catch (e) {
        return 'restricted';
    }
};

const action = (name, fn) => ({
    "app": "tenant-test",
    "action": name,
    "display_name": name,
    "short_desc": name,
    "desc": name,
    "action_code": 2,
    "api_function": fn,
});

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({
            "name": "tenant-test",
            "display_name": "Tenant Test",
            "short_desc": "Tenant test",
            "desc": "Tenant test",
            "groups": ["Other"],
            "logo": "PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iVVRGLTgiIHN0YW5kYWxvbmU9Im5vIj8+CjwhRE9DVFlQRSBzdmcgUFVCTElDICItLy9XM0MvL0RURCBTVkcgMS4xLy9FTiIgImh0dHA6Ly93d3cudzMub3JnL0dyYXBoaWNzL1NWRy8xLjEvRFREL3N2ZzExLmR0ZCI+Cjxzdmcgd2lkdGg9IjEwMCUiIGhlaWdodD0iMTAwJSIgdmlld0JveD0iMCAwIDUyIDYzIiB2ZXJzaW9uPSIxLjEiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIgeG1sbnM6eGxpbms9Imh0dHA6Ly93d3cudzMub3JnLzE5OTkveGxpbmsiIHhtbDpzcGFjZT0icHJlc2VydmUiIHhtbG5zOnNlcmlmPSJodHRwOi8vd3d3LnNlcmlmLmNvbS8iIHN0eWxlPSJmaWxsLXJ1bGU6ZXZlbm9kZDtjbGlwLXJ1bGU6ZXZlbm9kZDtzdHJva2UtbGluZWpvaW46cm91bmQ7c3Ryb2tlLW1pdGVybGltaXQ6MjsiPgogICAgPGcgdHJhbnNmb3JtPSJtYXRyaXgoMSwwLDAsMSwtMTYuNjUsLTIzLjAxNzIpIj4KICAgICAgICA8cGF0aCBkPSJNNjguMzYzLDYzLjk3M0w2OC4zNjMsNDAuMTA5QzY4LjM2Myw0MC4xMDkgNjguMzYzLDM3LjExMyA2NS43NjgsMzUuNjE1TDQ1LjEwMiwyMy42ODNDNDUuMTAyLDIzLjY4MyA0Mi41MDcsMjIuMTg1IDM5LjkxMiwyMy42ODNMMTkuMjQ1LDM1LjYxNUMxOS4yNDUsMzUuNjE1IDE2LjY1LDM3LjExMyAxNi42NSw0MC4xMDlMMTYuNjUsNjMuOTczQzE2LjY1LDYzLjk3MyAxNi42NSw2Ni45NjkgMTkuMjQ1LDY4LjQ2N0w0Ny44MzksODQuODIyQzQ3LjgzOSw4NC44MjIgNTAuNDM0LDg2LjM2OCA1My4wMjksODQuODdMNjQuNjUyLDc4LjExMkw0Mi41Miw2NS41MDNMNDIuNTA3LDY1LjUxMUwzMC44NDMsNTguNzc2TDMwLjg0Myw0NS4zMDdMNDIuNTA3LDM4LjU3M0w1NC4xNzEsNDUuMzA3TDU0LjE3MSw1OC43NzZMNDUuMjEzLDYzLjk0OEw1OS41NjUsNzIuMDVMNjUuNzY4LDY4LjQ2OUM2NS43NjksNjguNDY4IDY4LjM2Myw2Ni45NyA2OC4zNjMsNjMuOTczIiBzdHlsZT0iZmlsbDpyZ2IoNjQsNjQsNjQpO2ZpbGwtcnVsZTpub256ZXJvOyIvPgogICAgPC9nPgo8L3N2Zz4K",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
        });
        // echoes the request and the url of the connection
        api.registerAction(action("echo", async (obj, opts, ctx) => ({"req": obj, "url": ctx && ctx.conn_opts ? ctx.conn_opts.url : null})));
        // a global of the program: another tenant's program does not have it
        api.registerAction(action("set-global", async (obj) => { globalThis.__tenantValue = obj.v; return {"v": globalThis.__tenantValue}; }));
        api.registerAction(action("get-global", async () => ({"v": globalThis.__tenantValue === undefined ? null : globalThis.__tenantValue})));
        // network requests through the bridge
        api.registerAction(action("fetch-url", async (obj) => { const r = await fetch(obj.url); return {"status": r.status, "body": await r.text()}; }));
        // the URLs one after the other: each request after the first is made by code that an await resumed
        api.registerAction(action("fetch-urls", async (obj) => { const rv = []; for (const url of obj.urls) { const r = await fetch(url); rv.push(r.status); } return {"statuses": rv}; }));
        // leaves a timer that requests obj.url in obj.ms milliseconds (0: in the call itself, whose event loop runs it)
        api.registerAction(action("late-fetch", async (obj) => { setTimeout(() => { fetch(obj.url).catch(() => {}); }, obj.ms ?? 0); return {"left": true}; }));
        // leaves work that requests obj.url as soon as the file obj.flag exists; with obj.wait, the call waits for the
        // answer.  A file is all that a program sees of what its host does after the call, without a request of its own
        api.registerAction(action("flag-fetch", async (obj) => {
            const done = new Promise((resolve) => {
                const timer = setInterval(() => {
                    try {
                        require.resolve(obj.flag);
                    } catch (e) {
                        return;
                    }
                    clearInterval(timer);
                    fetch(obj.url).then((r) => resolve(r.status), () => resolve(0));
                }, 1);
            });
            return obj.wait ? {"status": await done} : {"left": true};
        }));
        // requests obj.url after a timer of obj.ms milliseconds (default 1), then returns its status
        api.registerAction(action("timer-fetch", async (obj) => { await new Promise((r) => setTimeout(r, obj.ms ?? 1)); const r = await fetch(obj.url); return {"status": r.status}; }));
        // requests obj.url with the http module (its shim sends from setImmediate(), with no await of the action)
        api.registerAction(action("http-url", (obj) => new Promise((resolve, reject) => { const req = require(obj.url.startsWith('https:') ? 'https' : 'http').get(obj.url, (res) => { res.resume(); res.on('end', () => resolve({"status": res.statusCode})); }); req.on('error', reject); })));
        api.registerAction(action("post-url", async (obj) => { const r = await fetch(obj.url, {"method": "POST", "body": obj.body}); return {"status": r.status, "body": await r.text()}; }));
        // the URLs one after the other with obj.client: "fetch", "axios", "http.get", "http.request", "https.get" or
        // "https.request", each request after the end of the one before it, and the first one after a timer if obj.timer
        // is set; returns the status or the error of each request.  With obj.insecure, each request asks Node.js not to
        // check the server's certificate, as an app's own code can; the host checks it anyway
        api.registerAction(action("requests", async (obj) => {
            const [name, method] = obj.client.split('.');
            const tls = obj.insecure ? {"rejectUnauthorized": false} : {};
            const send = (url) => new Promise((resolve, reject) => {
                const done = (res) => {
                    res.on('error', reject);
                    // a redirect is an answer, which the client follows as a library does
                    res.on('end', () => resolve(res.headers.location ? send(new URL(res.headers.location, url).href)
                        : res.statusCode));
                    res.resume();
                };
                const lib = require(name);
                const req = method == 'get' ? lib.get(url, tls, done) : lib.request(url, {"method": "POST", ...tls}, done);
                req.on('error', reject);
                if (method == 'request') {
                    req.end('12345');
                }
            });
            if (obj.timer) {
                await new Promise((r) => setTimeout(r, 1));
            }
            const rv = [];
            for (const url of obj.urls) {
                try {
                    if (name == 'fetch') {
                        rv.push(String((await fetch(url, obj.insecure ? {"dispatcher": {"rejectUnauthorized": false}} : {})).status));
                    } else if (name == 'axios') {
                        rv.push(String((await axios.get(url, {"responseType": "text", ...(obj.insecure ? {"httpsAgent": new (require('https').Agent)(tls)} : {})})).status));
                    } else {
                        rv.push(String(await send(url)));
                    }
                } catch (e) {
                    rv.push(String(e.message));
                }
            }
            return {"requests": rv};
        }));
        // the URLs one after the other with axios
        api.registerAction(action("axios-urls", async (obj) => { if (!axios) { return {"skip": true}; } const rv = []; for (const url of obj.urls) { const r = await axios.get(url, {"responseType": "text"}); rv.push(r.status); } return {"statuses": rv}; }));
        api.registerAction(action("axios-url", async (obj) => { if (!axios) { return {"skip": true}; } const r = await axios.get(obj.url, {"responseType": "text"}); return {"status": r.status, "body": r.data}; }));
        // a builtin that tenants do not get
        api.registerAction(action("need-vm", async () => { require('vm'); return {}; }));
        // a builtin of the load phase, refused once the program is sealed
        api.registerAction(action("need-fs", async () => { require('fs').readFileSync('/etc/hostname'); return {}; }));
        // as "need-fs", after an await; a file outside of the program's directories, named by the call; a dynamic import;
        // the end of the process
        api.registerAction(action("need-fs-await", async () => { await new Promise((r) => setTimeout(r, 1)); require('fs').readFileSync('/etc/hostname'); return {}; }));
        api.registerAction(action("need-file", async (obj) => { require(obj.file); return {}; }));
        api.registerAction(action("need-import", async () => { await import('fs'); return {}; }));
        api.registerAction(action("need-exit", async () => { process.exit(0); return {}; }));
        // an error with a text of the call's arguments, or of a server's answer
        api.registerAction(action("throw-text", async (obj) => { throw new Error('Unknown table: "' + (obj.url ? await (await fetch(obj.url)).text() : obj.text) + '"'); }));
        // runs forever
        api.registerAction(action("spin", async () => { for (;;) {} }));
        // as "spin", in a callback that has queued a job that does not end either
        const spinQueued = () => { Promise.resolve().then(() => { for (;;) {} }); for (;;) {} };
        api.registerAction(action("spin-tick", async () => new Promise(() => { process.nextTick(spinQueued); })));
        api.registerAction(action("spin-timer", async () => new Promise(() => { setTimeout(spinQueued, 1); })));
        // an error whose stack must not reach the caller
        api.registerAction(action("throw", async (obj, opts, ctx) => { throw new Error('boom'); }));
        // exceptions that nothing catches, in callbacks of the event loop
        const never = () => new Promise(() => {});
        const uncaught = () => { throw new Error('uncaught boom'); };
        api.registerAction(action("throw-timer", () => { setTimeout(uncaught, 1); return never(); }));
        api.registerAction(action("throw-immediate", () => { setImmediate(uncaught); return never(); }));
        api.registerAction(action("throw-timer-immediate", () => { setTimeout(() => setImmediate(uncaught), 1); return never(); }));
        api.registerAction(action("late-throw-immediate", async (obj) => { setTimeout(() => setImmediate(uncaught), obj.ms); return {"left": true}; }));
        api.registerAction(action("timer-wait", async (obj) => { await new Promise((r) => setTimeout(r, obj.ms)); return {}; }));
        api.registerAction(action("emit-error-immediate", () => { setImmediate(() => new (require('events'))().emit('error', new Error('uncaught boom'))); return never(); }));

        // a record-based app: the table "items" is kept in the program's globals, starting with two records: each
        // call runs in a new program of its tenant, so each call starts with them
        const items = () => (globalThis.__items = globalThis.__items || [{"id": 1, "name": "a"}, {"id": 2, "name": "b"}]);
        const checkTable = (opts) => { if (opts.table !== 'items') { throw new Error('unknown table ' + opts.table); } };
        // the search expressions of the app: "&&" and "=="
        const argValue = (a, r) => (a && a.field !== undefined) ? r[a.field] : (a ? a.value : undefined);
        const matches = (exp, r) => {
            if (!exp) { return true; }
            if (exp.exp === '&&') { return exp.args.every((e) => matches(e, r)); }
            if (exp.exp === '==') { return argValue(exp.args[0], r) == argValue(exp.args[1], r); }
            throw new Error('unknown expression ' + exp.exp);
        };
        const opDef = (name, args, varargs) => ({
            "type": "operator", "subtype": "logic-operator", "name": name, "display_name": name, "short_desc": name,
            "desc": name, "symbol": name, "roles": ["search"], "args": args, "varargs": varargs, "return_type": "bool",
        });
        const recordFns = {
            "get_table_list": async (ctx) => ["items"],
            "get_record_type": async (ctx, table) => ({
                "type": "hash",
                "fields": {
                    "id": {"type": "int", "display_name": "ID", "short_desc": "ID", "desc": "ID", "example_value": 1, "required": true},
                    "name": {"type": "string", "display_name": "Name", "short_desc": "Name", "desc": "Name", "example_value": "a", "required": true},
                    "url": {"type": "*string", "display_name": "URL", "short_desc": "URL", "desc": "the connection URL of the tenant", "example_value": "x", "required": false},
                },
            }),
            "expressions": {
                "&&": opDef("&&", [{"type_code": "any", "type": "bool"}], true),
                "==": opDef("==", [{"type_code": "any", "type": "any"}, {"type_code": "any", "type": "any"}], false),
            },
            "search_records": async (ctx, where, opts) => {
                checkTable(opts);
                const probe = ctx?.conn_opts?.probe;
                const failed = () => Promise.reject(Object.assign(new Error(probe), {
                    connection_update: {region: "invented-search"}
                }));
                if (probe === "update-search") { return failed(); }
                let done = false;
                const found = items().filter((r) => matches(where, r));
                return (ctx2, block_size) => {
                    if (done && probe === "update-block") { return failed(); }
                    if (done || !found.length) { return; }
                    done = true;
                    return {
                        "id": found.map((r) => r.id),
                        "name": found.map((r) => r.name),
                        "url": found.map((r) => ctx && ctx.conn_opts ? ctx.conn_opts.url : null),
                    };
                };
            },
            "create_records": async (ctx, recs, opts) => {
                checkTable(opts);
                for (let i = 0; i < recs.id.length; ++i) { items().push({"id": recs.id[i], "name": recs.name[i]}); }
            },
            "update_records": async (ctx, set, where, opts) => {
                checkTable(opts);
                items().forEach((r) => Object.assign(r, set));
                return items().length;
            },
            "upsert_records": async (ctx, recs, opts) => {
                checkTable(opts);
                const rv = [];
                for (let i = 0; i < recs.id.length; ++i) {
                    const r = items().find((x) => x.id === recs.id[i]);
                    if (r) { r.name = recs.name[i]; rv.push('updated'); } else { items().push({"id": recs.id[i], "name": recs.name[i]}); rv.push('inserted'); }
                }
                return rv;
            },
            "delete_records": async (ctx, where, opts) => {
                checkTable(opts);
                const n = items().length;
                globalThis.__items = [];
                return n;
            },
        };
        api.registerApp({
            "name": "tenant-records",
            "display_name": "Tenant Records",
            "short_desc": "Tenant records",
            "desc": "Tenant records",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            ...recordFns,
        });

        // a record-based app whose create function requests the name of each record as a URL, one after the other
        api.registerApp({
            "name": "tenant-net-records",
            "display_name": "Tenant Net Records",
            "short_desc": "Tenant net records",
            "desc": "Tenant net records",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            ...recordFns,
            "create_records": async (ctx, recs, opts) => {
                checkTable(opts);
                for (let i = 0; i < recs.name.length; ++i) { await fetch(recs.name[i]); items().push({"id": recs.id[i], "name": recs.name[i]}); }
            },
        });

        // an app with a connection: each kind of call that a data provider or a connection makes for its caller
        const opt = (name, extra) => Object.assign({"type": "string", "display_name": name, "short_desc": name, "desc": name}, extra);
        api.registerApp({
            "name": "tenant-conn",
            "display_name": "Tenant Connection",
            "short_desc": "Tenant connection",
            "desc": "Tenant connection",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            "rest": {
                "data": "json",
                "url": "tsrest-tenant-conn://conn.example.com",
            },
            "rest_modifiers": {
                "options": {
                    "marker": opt("marker", {}),
                    // the URLs that the nested functions of "dynamic-net-fields" request, separated by spaces
                    "probe": opt("probe", {}),
                },
                // the OAuth hook; it refuses the marker "refuse" as the TypeScript ConnectionOptionError does
                "set_options_post_auth": async (ctx) => {
                    if (ctx && ctx.conn_opts && ctx.conn_opts.marker === 'refuse') {
                        const e = new Error('connection option "marker" has the value "refuse", which is refused');
                        e.err = 'CONNECTION-OPTION-ERROR';
                        e.option = 'marker';
                        throw e;
                    }
                    return {"marker": where()};
                },
            },
            ...recordFns,
        });
        api.registerAction({
            "app": "tenant-conn",
            "action": "info",
            "display_name": "info",
            "short_desc": "info",
            "desc": "info",
            "action_code": 2,
            "api_function": async (obj, opts, ctx) => ({"where": where(), "url": ctx && ctx.conn_opts ? ctx.conn_opts.url : null}),
            "options": {
                // an allowed value
                "choice": opt("choice", {"get_allowed_values": async (ctx) => [{"display_name": "w", "short_desc": "w", "desc": "w", "value": where()}]}),
                // a dependent option
                "key": opt("key", {
                    "allowed_values": [{"display_name": "A", "short_desc": "A", "desc": "A", "value": "A"}],
                    "get_dependent_options": async (ctx) => ({["dep_" + where()]: opt("dep", {})}),
                }),
                // a dynamic type
                "dyn": {"type": "hash", "display_name": "dyn", "short_desc": "dyn", "desc": "dyn",
                    "get_dynamic_type": async (ctx) => ({"type": "hash", "fields": {["f_" + where()]: opt("f", {})}})},
            },
        });
        // an app with a REST schema, whose action changes and adds options with "override_options" (issue #396); the
        // schema is read when the app is initialized, only by the tests that use it.  The apps with a schema
        // are not registered where its path is not known: sandboxed code gets no app of the module while one of them
        // cannot be initialized
        const schemaDir = typeof __dirname === 'string' ? __dirname : undefined;
        const oapi = schemaDir ? api : {"registerApp": () => {}, "registerAction": () => {}};
        oapi.registerApp({
            "name": "tenant-oapi",
            "display_name": "Tenant OpenAPI",
            "short_desc": "Tenant OpenAPI",
            "desc": "Tenant OpenAPI",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-tenant-oapi://oapi.example.com"},
            "openapi": schemaDir + "/tenant-overrides.openapi3.yaml",
        });
        const values = (...l) => l.map((v) => ({"display_name": v, "short_desc": v, "desc": v, "value": v}));
        const dynType = async () => ({"type": "hash", "fields": {["f_" + where()]: opt("f", {})}});
        oapi.registerAction({
            "app": "tenant-oapi",
            "action": "transfer",
            "display_name": "transfer",
            "short_desc": "transfer",
            "desc": "transfer",
            "action_code": 2,
            "openapi_path": "/transfers/POST",
            "override_options": {
                // options of the schema: each kind of function
                "currency": opt("currency", {"get_allowed_values": async () => values(where())}),
                "labels": {"get_element_allowed_values": async () => values("label-" + where())},
                "note": opt("note", {"get_default_value": async () => "note-" + where()}),
                "payload": {"type": "hash", "get_dynamic_type": dynType},
                // what the caller's own connection and options are, and every connection that the program has seen
                "account": opt("account", {"get_allowed_values": async (ctx) => {
                    const seen = (globalThis.__accounts = globalThis.__accounts || new Set());
                    seen.add(ctx.conn_opts.token);
                    await new Promise((r) => setTimeout(r, 5));
                    return values(ctx.conn_opts.token + "/" + ctx.opts.currency, "seen:" + [...seen].join(","));
                }}),
                // options that the schema does not have
                "channel": opt("channel", {
                    "get_allowed_values": async () => values("channel-" + where()),
                    "get_dependent_options": async () => ({["dep_" + where()]: opt("dep", {})}),
                }),
                // an option whose function needs the value of another one
                "region": opt("region", {"depends_on": ["currency"],
                    "get_allowed_values": async (ctx) => values("region-" + ctx.opts.currency)}),
                // an option whose allowed values are read with a REST call of the module, not with a function
                "tags": {"type": "list", "element_type": "string", "display_name": "t", "short_desc": "t", "desc": "t",
                    "rest_get_element_allowed_values": {"method": "GET", "path": "/tags", "values": "body.id"}},
                "added_note": opt("added_note", {"get_default_value": async () => "added-" + where()}),
                "added_payload": {"type": "hash", "display_name": "p", "short_desc": "p", "desc": "p",
                    "get_dynamic_type": dynType},
                // functions of the fields of an option's type
                "address": {"display_name": "a", "short_desc": "a", "desc": "a", "type": {"type": "hash", "fields": {
                    "country": opt("country", {"get_allowed_values": async () => values("country-" + where())}),
                    "zones": {"type": "list", "element_type": "string", "display_name": "z", "short_desc": "z",
                        "desc": "z", "get_element_allowed_values": async () => values("zone-" + where())},
                }}},
                // a function in "element_type", which is beside "type"
                "stops": {"display_name": "s", "short_desc": "s", "desc": "s", "type": "list",
                    "element_type": {"type": "hash", "fields": {
                        "code": opt("code", {"get_allowed_values": async () => values("code-" + where())}),
                    }}},
            },
        });
        // an action whose override options change fields of the schema's options; fields of two options have the same
        // name: "kind", "labels" and "payload" of "from" and "to", and "region" in the types of "account" and "note"
        const dynTypeOf = (name) => async () => ({"type": "hash", "fields": {[name + "_" + where()]: opt("f", {})}});
        const regionType = (name) => ({"type": "hash", "fields": {
            "region": opt("region", {"get_allowed_values": async () => values(name + "-region-" + where())}),
        }});
        oapi.registerAction({
            "app": "tenant-oapi",
            "action": "route",
            "display_name": "route",
            "short_desc": "route",
            "desc": "route",
            "action_code": 2,
            "openapi_path": "/transfers/POST",
            "override_options": {
                "from.id": opt("id", {"get_allowed_values": async () => values("from-" + where())}),
                "from.labels": {"get_element_allowed_values": async () => values("from-label-" + where())},
                "from.kind": opt("kind", {"get_allowed_values": async () => values("from-kind-" + where()),
                    "get_default_value": async () => "from-kind-" + where()}),
                "from.payload": {"type": "hash", "get_dynamic_type": dynTypeOf("from")},
                "to.kind": opt("kind", {"get_allowed_values": async () => values("to-kind-" + where()),
                    "get_default_value": async () => "to-kind-" + where()}),
                "to.labels": {"get_element_allowed_values": async () => values("to-label-" + where())},
                "to.payload": {"type": "hash", "get_dynamic_type": dynTypeOf("to")},
                "account": {"type": regionType("account")},
                "note": {"type": regionType("note")},
            },
        });
        // an action with an override option that is invalid, between two that are not
        oapi.registerAction({
            "app": "tenant-oapi",
            "action": "invalid",
            "display_name": "invalid",
            "short_desc": "invalid",
            "desc": "invalid",
            "action_code": 2,
            "openapi_path": "/transfers/POST",
            "override_options": {
                "currency": opt("currency", {"get_allowed_values": async () => values(where())}),
                "note": {"type": {"type": "no-such-type", "fields": {
                    "code": opt("code", {"get_allowed_values": async () => values(where())}),
                }}},
                "account": opt("account", {"get_allowed_values": async () => values("after-" + where())}),
            },
        });
        // an app whose registration is cancelled by a test after its invalid option, before the last one
        oapi.registerApp({
            "name": "tenant-cancel",
            "display_name": "Tenant cancel",
            "short_desc": "Tenant cancel",
            "desc": "Tenant cancel",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-tenant-cancel://cancel.example.com"},
            "openapi": schemaDir + "/tenant-overrides.openapi3.yaml",
        });
        oapi.registerAction({
            "app": "tenant-cancel",
            "action": "transfer",
            "display_name": "transfer",
            "short_desc": "transfer",
            "desc": "transfer",
            "action_code": 2,
            "openapi_path": "/transfers/POST",
            "override_options": {
                "currency": opt("currency", {"get_allowed_values": async () => values(where())}),
                "note": {"type": {"type": "no-such-type", "fields": {
                    "code": opt("code", {"get_allowed_values": async () => values(where())}),
                }}},
                "account": opt("account", {"get_allowed_values": async () => values("after-" + where())}),
            },
        });
        // an app whose registration reaches the stack limit of a thread in the option between the two others;
        // the programs of tenants must be built with it on a small stack too
        oapi.registerApp({
            "name": "tenant-deep",
            "display_name": "Tenant deep",
            "short_desc": "Tenant deep",
            "desc": "Tenant deep",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-tenant-deep://deep.example.com"},
            "openapi": schemaDir + "/tenant-overrides.openapi3.yaml",
        });
        let fields = {"code": opt("code", {"get_allowed_values": async () => values(where())})};
        for (let i = 0; i < 20; ++i) {
            fields = {"deep": {"display_name": "deep", "short_desc": "deep", "desc": "deep",
                "type": {"type": "hash", fields}}};
        }
        oapi.registerAction({
            "app": "tenant-deep",
            "action": "transfer",
            "display_name": "transfer",
            "short_desc": "transfer",
            "desc": "transfer",
            "action_code": 2,
            "openapi_path": "/transfers/POST",
            "override_options": {
                "currency": opt("currency", {"get_allowed_values": async () => values(where())}),
                "note": {"type": {"type": "hash", fields}},
                "account": opt("account", {"get_allowed_values": async () => values("after-" + where())}),
            },
        });
        // an app without override options: its option has a type with a function
        api.registerApp({
            "name": "tenant-plain",
            "display_name": "Tenant plain",
            "short_desc": "Tenant plain",
            "desc": "Tenant plain",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
        });
        api.registerAction({
            "app": "tenant-plain",
            "action": "plain",
            "display_name": "plain",
            "short_desc": "plain",
            "desc": "plain",
            "action_code": 2,
            "api_function": async () => ({}),
            "options": {
                "place": {"display_name": "p", "short_desc": "p", "desc": "p", "type": {"type": "hash", "fields": {
                    "code": opt("code", {"get_allowed_values": async () => values("place-" + where())}),
                }}},
            },
        });
        // a request for the connection's caller (trusted code's tenant calls: TenantActionRunner::dispatchTrusted())
        api.registerAction({
            "app": "tenant-conn",
            "action": "fetch",
            "display_name": "fetch",
            "short_desc": "fetch",
            "desc": "fetch",
            "action_code": 2,
            "api_function": async (obj, opts) => { const r = await fetch((obj && obj.url) || opts.url); return {"status": r.status}; },
            "options": {"url": opt("url", {})},
        });
        // an app that does I/O that the sandbox does not see, and checks it against the sandbox
        api.registerApp({
            "name": "tenant-aware",
            "display_name": "Tenant aware",
            "short_desc": "Tenant aware",
            "desc": "Tenant aware",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            "external_io": true,
            "sandbox_aware": true,
        });
        // event actions: each runs until it is stopped
        const eventAction = (name, fn, app = "tenant-test") => ({
            app,
            "action": name,
            "display_name": name,
            "short_desc": name,
            "desc": name,
            "action_code": 1,
            "event_function": fn,
            "event_info": {"desc": name, "type": {"type": "hash", "fields": {"n": {"type": "int", "display_name": "n", "short_desc": "n", "desc": "n"}}}},
        });
        // waits until the source is stopped, without running JavaScript in the meantime
        const idle = async (isStopped) => { while (!isStopped()) { await new Promise((r) => setTimeout(r, 10)); } };
        // emits opts.count events from the stored checkpoint on, and sets the checkpoint after each
        const ticks = async (ctx, emit, isStopped, checkpoint) => {
            let n = checkpoint.get() || 0;
            const end = n + ctx.opts.count;
            for (; n < end && !isStopped(); ) {
                emit({"n": n, "where": where()});
                checkpoint.set(++n);
            }
            await idle(isStopped);
        };
        // requests opts.urls one after the other, emitting the status of each
        const fetchEvents = async (ctx, emit) => {
            for (const url of ctx.opts.urls) {
                const r = await fetch(url);
                emit({"status": r.status});
            }
        };
        for (const app of ["tenant-test", "tenant-aware"]) {
            api.registerAction(eventAction("ticks", ticks, app));
            api.registerAction(eventAction("fetch-events", fetchEvents, app));
        }
        // sets the checkpoint in both forms: a single poll takes a second argument
        api.registerAction(eventAction("set-forms", async (ctx, emit, isStopped, checkpoint) => {
            checkpoint.set({"n": 1});
            emit({"n": 1});
            checkpoint.set({"n": 2}, true);
            emit({"n": 2});
            await idle(isStopped);
        }));
        // never cooperates
        api.registerAction(eventAction("spin-events", async (ctx, emit) => { emit({"n": 0}); for (;;) {} }));
        // waits in a request of the bridge that is never answered
        api.registerAction(eventAction("blocked-events", async (ctx, emit) => { emit({"n": 0}); await fetch(ctx.opts.url); }));
        // waits in a request whose own limit is longer than any wait of a test
        api.registerAction(eventAction("held-events", async (ctx, emit) => { emit({"n": 0}); await new Promise((resolve, reject) => { require('http').request(ctx.opts.url, {"timeout": 10 * 60 * 1000}, resolve).on('error', reject).end(); }); }));
        // keeps growing its live data
        api.registerAction(eventAction("hog-events", async (ctx, emit) => { emit({"n": 0}); const a = []; for (;;) { a.push(new Array(100000).fill(1)); } }));
        // fails after one event
        api.registerAction(eventAction("throw-events", async (ctx, emit) => { emit({"n": 0}); throw new Error('ev-boom'); }));
        // fails with a text of the call's arguments after one event
        api.registerAction(eventAction("throw-text-events", async (ctx, emit) => { emit({"n": 0}); throw new Error(ctx.opts.text); }));
        // emits a value nested ctx.opts.depth levels deep after one event
        api.registerAction(eventAction("deep-events", async (ctx, emit) => { emit({"n": 0}); let v = 1; for (let i = 0; i < ctx.opts.depth; ++i) { v = {"a": v}; } emit({"n": 1, "deep": v}); }));

        // a response with a connection update (refreshed token fields)
        api.registerAction({
            "app": "tenant-conn",
            "action": "refresh",
            "display_name": "refresh",
            "short_desc": "refresh",
            "desc": "refresh",
            "action_code": 2,
            "api_function": async (obj, opts, ctx) => ({"ok": true, "connection_update": {"token": "new-" + where()}}),
        });

        // a response with changed options: ones whose caller is stopped, one whose conversion ends only with the time
        // limit of the call, and one that leaves a callback in the program that does so
        for (const action of ["update-cancel-ok", "update-cancel-store", "update-expire-ok", "update-slow-ok",
            "update-left-ok"]) {
            api.registerAction({
                "app": "tenant-conn",
                action,
                "display_name": action,
                "short_desc": action,
                "desc": action,
                "action_code": 2,
                "api_function": async () => {
                    if (action === "update-left-ok") {
                        setTimeout(() => { for (;;) {} }, 1);
                    }
                    return {
                        "ok": true,
                        "connection_update": {region: "invented-region"},
                        "nested": action === "update-slow-ok" ? {get slow() { for (;;) {} }} : {},
                    };
                },
            });
        }

        api.registerAction(action("reject-text", () => Promise.reject("plain rejection")));

        // an error with changed options that is thrown, rejected, returned without a promise, or that a promise is
        // fulfilled with (qoretechnologies/qore#10089)
        for (const action of ["update-throw", "update-reject", "update-store", "update-invalid", "update-timeout",
            "update-late", "update-cancel", "update-returned", "update-fulfilled"]) {
            api.registerAction({
                "app": "tenant-conn",
                action,
                "display_name": action,
                "short_desc": action,
                "desc": action,
                "action_code": 2,
                "api_function": () => {
                    const error = new Error("refresh failed");
                    error.created = [{id: 42}];
                    error.not_created = [2];
                    error.connection_update = {region: "invented-region"};
                    if (action === "update-invalid") {
                        error.connection_update = "invented-invalid";
                    }
                    if (action === "update-timeout") {
                        for (;;) {}
                    }
                    if (action === "update-reject") {
                        error.connection_update.tls_test = "invented-tls";
                        return Promise.reject(error);
                    }
                    if (action === "update-returned") {
                        return error;
                    }
                    if (action === "update-fulfilled") {
                        return Promise.resolve(error);
                    }
                    throw error;
                },
            });
        }

        // an action with an option whose dynamic type has fields with functions; the type's own function is called for
        // the type, not for the values of its fields
        const value = (v) => ({"display_name": v, "short_desc": v, "desc": v, "value": v});
        let typeCalls = 0;
        const fieldsOption = {"type": "hash", "display_name": "f", "short_desc": "f", "desc": "f", "get_dynamic_type": async () => {
            if (++typeCalls > 10) {
                throw new Error('the function of the dynamic type was called again');
            }
            return {"type": "hash", "fields": {
                "allowed": opt("allowed", {"get_allowed_values": async () => [value("allowed-" + where())]}),
                "list": {"type": "list", "element_type": "string", "display_name": "l", "short_desc": "l", "desc": "l",
                    "get_element_allowed_values": async () => [value("element-" + where())]},
                "default": opt("default", {"get_default_value": async () => "default-" + where()}),
            }};
        }};
        api.registerAction({
            "app": "tenant-conn",
            "action": "dynamic-fields",
            "display_name": "dynamic-fields",
            "short_desc": "dynamic-fields",
            "desc": "dynamic-fields",
            "action_code": 2,
            "api_function": async () => ({}),
            "options": {"fields": fieldsOption},
        });

        // nested functions that make requests after an await, and one that throws
        const netValue = async (ctx) => {
            await new Promise((r) => setTimeout(r, 1));
            const rv = [];
            for (const url of ((ctx && ctx.conn_opts && ctx.conn_opts.probe) || "").split(" ").filter((u) => u)) {
                try {
                    const r = await fetch(url);
                    rv.push(String(r.status));
                } catch (e) {
                    rv.push("error: " + (e && e.message ? e.message : String(e)));
                }
            }
            return [value(rv.join(" | "))];
        };
        const netFieldsOption = {"type": "hash", "display_name": "f", "short_desc": "f", "desc": "f",
            "get_dynamic_type": async () => ({"type": "hash", "fields": {
                "net": opt("net", {"get_allowed_values": netValue}),
            }})};
        api.registerAction({
            "app": "tenant-conn",
            "action": "dynamic-net-fields",
            "display_name": "dynamic-net-fields",
            "short_desc": "dynamic-net-fields",
            "desc": "dynamic-net-fields",
            "action_code": 2,
            "api_function": async () => ({}),
            "options": {"fields": netFieldsOption},
        });
        const boomFieldsOption = {"type": "hash", "display_name": "f", "short_desc": "f", "desc": "f",
            "get_dynamic_type": async () => ({"type": "hash", "fields": {
                "boom": opt("boom", {"get_allowed_values": async () => {
                    await new Promise((r) => setTimeout(r, 1));
                    throw new Error("nested-boom");
                }}),
            }})};
        api.registerAction({
            "app": "tenant-conn",
            "action": "dynamic-boom-fields",
            "display_name": "dynamic-boom-fields",
            "short_desc": "dynamic-boom-fields",
            "desc": "dynamic-boom-fields",
            "action_code": 2,
            "api_function": async () => ({}),
            "options": {"fields": boomFieldsOption},
        });
    },
};
