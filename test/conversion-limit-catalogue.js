// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// A catalogue of a test app that returns data of different sizes

const MB = 1024 * 1024;
const text = (n) => "x".repeat(n * MB);
// characters with two bytes in JavaScript and three bytes in UTF-8; the string is not in one piece until it is read
const wide = (n) => "\u4e2d".repeat(n * 1000 * 1000);
const many = (n, v) => new Array(n).fill(v);
// a value that is in two others, each of which is in two others, and so on
const nested = (n, wrap) => { let v = 1; while (n--) { v = wrap(v); } return v; };
const chain = (n) => { const last = {}; let o = last; while (--n) { o = Object.create(o); }
    Object.setPrototypeOf(last, new Proxy(o, {})); return o; };
const trapChain = (n) => { let top; const p = new Proxy({}, {getPrototypeOf: () => top}); top = p;
    while (n--) { top = Object.create(top); } return p; };
const error = (mods) => Object.assign(new Error("x"), mods);

const values = {
    // a string of 4 MiB in 200 places
    "string-list": () => many(200, text(4)),
    "string-hash": () => Object.fromEntries(many(200, text(4)).map((v, i) => ["k" + i, v])),
    // the same record in each element of a list
    "record-list": () => ({"records": many(200, {"id": 1, "data": text(4), "tags": ["a", "b"]})}),
    // a list of lists with the strings
    "matrix": () => many(20, many(20, text(2))),
    "nested-list": () => nested(24, (v) => [v, v]),
    "nested-hash": () => nested(24, (v) => ({"a": v, "b": v})),
    // long keys
    "keys": () => many(100, {[text(4)]: 1}),
    // small parts only
    "empty-objects": () => many(1000, many(1000, {})),
    "numbers": () => many(100, many(1000000, 1)),
    "dates": () => many(2000, many(1000, new Date(0))),
    "functions": () => many(1000, many(1000, () => 1)),
    // an array with one element and a large index
    "holes": () => { const l = []; l[49999999] = 1; return l; },
    "holes-list": () => { const l = []; l[4999999] = 1; return many(20, l); },
    // typed arrays that share a buffer: each has a key for each element
    "typed-array": () => ({"data": new Uint8Array(32 * MB)}),
    "typed-arrays": () => { const b = new ArrayBuffer(MB); return many(8, 0).map(() => new Uint8Array(b)); },
    "string-object": () => many(4, new String(text(1))),
    // values that need far more memory once they are written out, or their property names are listed
    "unbuilt-string": () => ({"data": wide(500)}),
    "unbuilt-string-object": () => ({"data": new String("x".repeat(10 * 1000 * 1000))}),
    "unbuilt-string-object-names": () => ({"data": new String("x".repeat(100 * 1000 * 1000))}),
    "unbuilt-prototype": () => ({"data": Object.create(new Uint8Array(32 * MB))}),
    "unbuilt-proxy": () => ({"data": new Proxy(new Uint8Array(32 * MB), {})}),
    "unbuilt-holes": () => { const l = []; l.length = 49999999; return {l}; },
    "unbuilt-list-prototype": () => ({"data": Object.create(many(5000000, 1))}),
    "unbuilt-list-proxy": () => ({"data": new Proxy(many(5000000, 1), {})}),
    // prototypes that lead back to the first one, and a Proxy that gives them itself
    "unbuilt-chain": () => ({"data": chain(3000)}),
    "unbuilt-trap-chain": () => ({"data": trapChain(3000)}),
    // a getter that makes a new string each time
    "getter": () => many(200, {get data() { return text(4) + "y"; }}),
};

const errors = {
    "error-message": () => new Error(text(120)),
    "error-data": () => error({"response": many(200, text(4))}),
    "error-stack": () => error({"stack": text(120)}),
    "error-cause": () => error({"cause": nested(24, (v) => [v, v])}),
    "error-string": () => text(300),
    // with a message: the module asks only an error with a message or a stack for its text
    "error-to-string": () => ({"message": "m", toString() { return text(300); }}),
    "unbuilt-error-string": () => wide(500),
    "unbuilt-error-message": () => error({"message": wide(400)}),
    "unbuilt-error-stack": () => error({"stack": wide(400)}),
    // a large part of a response in an error, which is below the limit
    "error-small": () => error({"response": {"data": text(1)}}),
};

const allowed = {
    // a file of 64 MiB in base64
    "ok-file": () => ({"data": "QUJD".repeat(64 * MB / 3)}),
    "ok-list": () => many(60, text(4)),
    "ok-records": () => many(10000, Object.fromEntries(many(40, "value").map((v, i) => ["field" + i, v]))),
    // a Map and a Set have no properties
    "ok-map": () => ({"map": new Map([["a", text(4)]]), "set": new Set(many(2, text(4)))}),
    // a buffer that is large in the program, of which the value has a small part
    "ok-buffer": () => ({"data": Buffer.alloc(32 * MB, 65).subarray(0, 8)}),
};

const field = (type) => ({"type": type, "display_name": "f", "short_desc": "f", "desc": "f"});
const base = (name, code, mods) => ({"app": "conversion-limit", "action": name, "display_name": name,
    "short_desc": name, "desc": name, "action_code": code, ...mods});
const event = (name, func, mods) => base(name, 1, {"event_function": func, ...mods,
    "event_info": {"desc": name, "type": {"type": "hash", "fields": {"n": field("int")}}}});
// waits until the source is stopped
const wait = () => new Promise(() => {});

// record functions: each block of a search and each result of an upsert is below the limit, all of them are not
const records = {
    "get_table_list": async (ctx) => ["large", "small"],
    "get_record_type": async (ctx, table) => ({"type": "hash",
        "fields": {"id": field("int"), "data": field("string")}}),
    "search_records": async (ctx) => {
        let blocks = ctx.opts.table === "large" ? 10 : 2;
        const data = "x".repeat(100 * 1024);
        // a block with fewer records than are requested is the last one
        return (ctx2, size) => blocks-- > 0 ? {"id": many(size, 1), "data": many(size, data)} : undefined;
    },
    "create_records": async (ctx, recs, opts) => ({"id": recs.id, "data": many(recs.id.length, text(40))}),
    "upsert_records": async (ctx, recs, opts) => many(recs.id.length, "inserted" + text(40)),
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({
            "name": "conversion-limit",
            "display_name": "Conversion Limit",
            "short_desc": "Conversion limit",
            "desc": "Conversion limit",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            ...records,
        });
        for (const [name, func] of Object.entries({...values, ...allowed})) {
            api.registerAction(base(name, 2, {"api_function": async () => func()}));
        }
        // the value is returned without a promise
        api.registerAction(base("sync", 2, {"api_function": () => values["string-list"]()}));
        for (const [name, func] of Object.entries(errors)) {
            api.registerAction(base(name, 2, {"api_function": async () => { throw func(); }}));
        }
        api.registerAction(base("error-sync", 2, {"api_function": () => { throw errors["error-data"](); }}));
        // the code catches the error of the conversion and goes on for ever: only the end of the program ends it.  If
        // the module notes the limit and does not end the program, the source runs on until the limit of the child's
        // processor time ends the child
        api.registerAction(event("event-value", async (ctx, emit) => {
            emit({"n": 0});
            for (;;) {
                try { emit({"n": 1, "data": values["string-list"]()}); } catch (err) { }
            }
        }));
        api.registerAction(event("unbuilt-event", async (ctx, emit) => {
            emit({"n": 1, "data": wide(500)});
            await wait();
        }));
        // each event is below the limit, all of them are not
        api.registerAction(event("event-queue", async (ctx, emit) => {
            const data = text(40);
            for (let n = 0; n < 100; ++n) { emit({n, data}); }
            await wait();
        }));
        // the same events in parts that are below the limit: the request ends when the part before it was polled
        api.registerAction(event("event-parts", async (ctx, emit) => {
            const data = text(40);
            for (let n = 0; n < 12; ++n) {
                emit({n, data});
                if (n % 4 === 3) { await fetch("http://127.0.0.1:1/polled").catch(() => {}); }
            }
            await wait();
        }));
        api.registerAction(event("event-checkpoint", async (ctx, emit, stopped, checkpoint) => {
            emit({"n": 0});
            checkpoint.set({"data": values["string-list"]()});
            await wait();
        }));
        // single polls: an event, the events together and a position over the limit
        const poll = (name, func) => api.registerAction(event(name, func, {"single_poll": true}));
        poll("poll-value", async (ctx, emit, stopped, checkpoint) => {
            emit({"n": 1, "data": values["string-list"]()});
            checkpoint.set({"n": 1}, false);
        });
        poll("poll-queue", async (ctx, emit, stopped, checkpoint) => {
            const data = text(40);
            for (let n = 0; n < 10; ++n) { emit({n, data}); }
            checkpoint.set({"n": 1}, false);
        });
        poll("poll-position", async (ctx, emit, stopped, checkpoint) => {
            checkpoint.set({"data": values["string-list"]()}, false);
        });
        // data below the default limit, and over a smaller one; the functions end
        api.registerAction(event("event-checkpoint-below", async (ctx, emit, stopped, checkpoint) => {
            checkpoint.set({"data": allowed["ok-list"]()});
        }));
        poll("poll-position-below", async (ctx, emit, stopped, checkpoint) => {
            checkpoint.set({"data": allowed["ok-list"]()}, false);
        });
    },
};
