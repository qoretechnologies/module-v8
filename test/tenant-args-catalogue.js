// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// A catalogue for tenant-plain-data-args.qtest (qoretechnologies/qore#9266): every function of the app walks all of
// the values that it is given, calls every function that it finds and the readFile() method of every object that
// has one; a Qore object, closure or call reference of the caller that reached the program would be called here

// the URL that every build of a tenant's program requests while the catalogue registers its apps; the test sets it in
// its copy of the catalogue, and its server changes the caller's variables of the TOCTOU row while the build waits
// for the response, at a fixed point of the call: after the call entered, before the call reaches the program
const buildHookUrl = "%BUILD_HOOK_URL%";

// calls every callable found in v; the results are collected in out
const walk = (v, out, depth) => {
    if (depth > 16 || v === null || v === undefined) {
        return;
    }
    if (typeof v === 'function') {
        try {
            out.push(v());
        } catch (e) {
            out.push({"threw": String((e && e.message) || e)});
        }
        return;
    }
    if (typeof v !== 'object') {
        return;
    }
    if (typeof v.readFile === 'function') {
        try {
            out.push(v.readFile());
        } catch (e) {
            out.push({"threw": String((e && e.message) || e)});
        }
        return;
    }
    for (const k of Object.keys(v)) {
        walk(v[k], out, depth + 1);
    }
};

const walkAll = (...args) => {
    const out = [];
    for (const a of args) {
        walk(a, out, 0);
    }
    return out;
};

// returns the number of levels of objects and arrays of v
const depthOf = (v) => {
    let n = 0;
    let level = [v];
    while ((level = level.filter((x) => x !== null && typeof x === 'object')).length) {
        ++n;
        level = level.flatMap((x) => Object.values(x));
    }
    return n;
};

const logo = {
    "groups": ["Other"],
    "logo": "PHN2Zy8+",
    "logo_file_name": "test.svg",
    "logo_mime_type": "image/svg+xml",
};

const opt = (name, type) => ({"type": type, "display_name": name, "short_desc": name, "desc": name});

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        // the bridge's request is made before fetch() returns (not in the catalogue of the unrestricted pool, which
        // has no URL)
        if (buildHookUrl.startsWith("http")) {
            fetch(buildHookUrl).catch(() => {});
        }
        api.registerApp({"name": "tenant-args", "display_name": "Tenant Args", "short_desc": "Tenant args",
            "desc": "Tenant args", ...logo});
        const action = (name, fn, extra) => Object.assign({"app": "tenant-args", "action": name,
            "display_name": name, "short_desc": name, "desc": name, "action_code": 2, "api_function": fn}, extra);
        // calls everything callable in its arguments
        api.registerAction(action("walk", async (obj, opts, ctx) => ({"calls": walkAll(obj, opts, ctx)})));
        // returns its arguments: plain data round-trips
        api.registerAction(action("echo", async (obj, opts, ctx) => ({"req": obj, "opts": opts,
            "ctx_opts": ctx ? ctx.opts : null, "conn_opts": ctx ? ctx.conn_opts : null})));

        // event sources: the event function walks its context (the options) and its checkpoint; the runner's own
        // functions (emit, isStopped, checkpoint) are given to it and still work
        api.registerAction({"app": "tenant-args", "action": "walk-events", "display_name": "walk-events",
            "short_desc": "walk-events", "desc": "walk-events", "action_code": 1,
            "event_info": {"desc": "walk-events", "type": {"type": "hash", "fields": {}}},
            "event_function": async (ctx, emit, isStopped, checkpoint) => {
                const cp = checkpoint.get();
                emit({"calls": walkAll(ctx, cp), "opts": ctx ? ctx.opts : null, "checkpoint": cp});
                checkpoint.set({"seen": true});
                while (!isStopped()) {
                    await new Promise((r) => setTimeout(r, 10));
                }
            },
        });

        // an event source that gives its context's connection options and its checkpoint, and keeps its checkpoint
        api.registerAction({"app": "tenant-args", "action": "keep-events", "display_name": "keep-events",
            "short_desc": "keep-events", "desc": "keep-events", "action_code": 1,
            "event_info": {"desc": "keep-events", "type": {"type": "hash", "fields": {}}},
            "event_function": async (ctx, emit, isStopped, checkpoint) => {
                const cp = checkpoint.get();
                checkpoint.set(cp);
                emit({"opts": ctx.opts, "conn_opts": ctx.conn_opts, "checkpoint": cp, "depth": depthOf(ctx)});
                while (!isStopped()) {
                    await new Promise((r) => setTimeout(r, 10));
                }
            },
        });

        // a record-based app with search expressions whose functions give the levels of the values that they get
        const opDef = (name, args, varargs) => ({"type": "operator", "subtype": "logic-operator", "name": name,
            "display_name": name, "short_desc": name, "desc": name, "symbol": name, "roles": ["search"],
            "args": args, "varargs": varargs, "return_type": "bool"});
        const anyArg = {"type_code": "any", "type": "any"};
        api.registerApp({"name": "tenant-args-deep", "display_name": "Tenant Args Deep",
            "short_desc": "Tenant args deep", "desc": "Tenant args deep", ...logo,
            "get_table_list": async (ctx) => ["items"],
            "get_record_type": async (ctx, table) => ({
                "type": "hash",
                "fields": {"id": opt("id", "*int"), "v": opt("v", "any"), "where": opt("where", "any"),
                    "depth": opt("depth", "*int")},
            }),
            "expressions": {
                "&&": opDef("&&", [{"type_code": "any", "type": "bool"}], true),
                "==": opDef("==", [anyArg, anyArg], false),
            },
            "search_records": async (ctx, where, opts) => {
                let done = false;
                return (ctx2, block_size) => {
                    if (done) {
                        return;
                    }
                    done = true;
                    return {"id": [1], "where": [where], "depth": [depthOf(where)]};
                };
            },
            "create_records": async (ctx, recs, opts) => ({"depth": [depthOf(recs)]}),
            "update_records": async (ctx, set, where, opts) => depthOf(set),
            "upsert_records": async (ctx, recs, opts) => [String(depthOf(recs))],
            "delete_records": async (ctx, where, opts) => depthOf(where),
        });

        // a record-based app: every record function walks its arguments; the table keeps the records in a global of
        // the tenant's program
        // each call runs in a new program of its tenant, whose table starts with record 1
        const items = () => (globalThis.__argItems = globalThis.__argItems || [{"id": 1, "name": "a"}]);
        api.registerApp({
            "name": "tenant-args-records", "display_name": "Tenant Args Records", "short_desc": "Tenant args records",
            "desc": "Tenant args records", ...logo,
            "get_table_list": async (ctx) => ["items"],
            // the search returns also the calls that this function made
            "get_record_type": async (ctx, table) => {
                globalThis.__typeCalls = walkAll(ctx, table);
                return {"type": "hash", "fields": {
                    "id": {"type": "int", "display_name": "ID", "short_desc": "ID", "desc": "ID", "example_value": 1,
                        "required": true},
                    "name": {"type": "*string", "display_name": "Name", "short_desc": "Name", "desc": "Name",
                        "example_value": "a", "required": false},
                    "calls": {"type": "*list", "display_name": "Calls", "short_desc": "Calls", "desc": "Calls",
                        "required": false},
                }};
            },
            "search_records": async (ctx, where, opts) => {
                const calls = walkAll(ctx, where, opts).concat(globalThis.__typeCalls || []);
                let done = false;
                return (ctx2, block_size) => {
                    if (done) {
                        return;
                    }
                    done = true;
                    const found = items();
                    return {"id": found.map((r) => r.id), "name": found.map((r) => r.name),
                        "calls": found.map(() => calls)};
                };
            },
            "create_records": async (ctx, recs, opts) => {
                const calls = walkAll(ctx, recs, opts);
                for (let i = 0; i < recs.id.length; ++i) {
                    items().push({"id": recs.id[i], "name": recs.name ? recs.name[i] : null});
                }
                globalThis.__argCalls = calls;
            },
            "update_records": async (ctx, set, where, opts) => {
                globalThis.__argCalls = walkAll(ctx, set, where, opts);
                return items().length;
            },
            "upsert_records": async (ctx, recs, opts) => {
                globalThis.__argCalls = walkAll(ctx, recs, opts);
                return recs.id.map(() => 'inserted');
            },
            "delete_records": async (ctx, where, opts) => {
                globalThis.__argCalls = walkAll(ctx, where, opts);
                const n = items().length;
                globalThis.__argItems = [];
                return n;
            },
        });
        // a record-based app whose record type has a field with a function for its type; the function of the record type
        // goes on after an await, when the module's event loop runs the program
        api.registerApp({
            "name": "tenant-args-typed", "display_name": "Tenant Args Typed", "short_desc": "Tenant args typed",
            "desc": "Tenant args typed", ...logo,
            "get_table_list": async (ctx) => ["items"],
            "get_record_type": async (ctx, table) => {
                // the request asks the host's egress policy at once, on the thread of the call
                if (buildHookUrl.startsWith("http")) {
                    fetch(buildHookUrl).catch(() => {});
                }
                await new Promise((r) => setTimeout(r, 1));
                walkAll(ctx, table);
                globalThis.__typed = ctx.conn_opts?.url;
                return {"type": "hash", "fields": {"typed": {...opt("typed", "*string"), "required": false,
                    "get_dynamic_type": async () => ({"type": "string"})},
                    "dflt": {...opt("dflt", "*string"), "required": false, "get_default_value": async () => "found"}}};
            },
            "expressions": {
                "&&": opDef("&&", [{"type_code": "any", "type": "bool"}], true),
                "==": opDef("==", [anyArg, anyArg], false),
            },
            "search_records": async (ctx, where, opts) => {
                let done = false;
                // each call has a program of its own: another one did not see this call's record type
                const same = globalThis.__typed === ctx.conn_opts?.url;
                return (ctx2, block_size) => {
                    if (done) {
                        return;
                    }
                    done = true;
                    return {"typed": ["found"], "dflt": [same ? "found" : "another program"]};
                };
            },
        });
        // the calls that the last record function made (create, update, upsert and delete return no calls)
        api.registerAction(action("record-calls", async () => ({"calls": globalThis.__argCalls || []}),
            {"app": "tenant-args-records"}));

        // an app with a connection: the data provider's calls of sandboxed code (dispatch()) and the host's calls for
        // a tenant's connection (dispatchTrusted())
        api.registerApp({"name": "tenant-args-conn", "display_name": "Tenant Args Connection",
            "short_desc": "Tenant args connection", "desc": "Tenant args connection", ...logo,
            "rest": {"data": "json", "url": "tsrest-tenant-args-conn://conn.example.com"}});
        api.registerAction({"app": "tenant-args-conn", "action": "walk", "display_name": "walk",
            "short_desc": "walk", "desc": "walk", "action_code": 2,
            "options": {"data": opt("data", "hash"), "any": opt("any", "any")},
            "api_function": async (obj, opts, ctx) => ({"calls": walkAll(obj, opts, ctx), "req": obj}),
        });
        // an action with an option whose dynamic type has a field with a function; the value that the function returns
        // has the calls that it made of the values that it was given, and the context's options
        api.registerAction({"app": "tenant-args-conn", "action": "walk-fields", "display_name": "walk-fields",
            "short_desc": "walk-fields", "desc": "walk-fields", "action_code": 2,
            "options": {"fields": {...opt("fields", "hash"), "get_dynamic_type": async () => ({"type": "hash",
                "fields": {"walked": {...opt("walked", "string"), "get_allowed_values": async (...args) => {
                    const v = JSON.stringify({"calls": walkAll(...args), "opts": args[0] ? args[0].opts : null});
                    return [{"display_name": v, "short_desc": v, "desc": v, "value": v}];
                }}}})}},
            "api_function": async () => ({}),
        });
    },
};
