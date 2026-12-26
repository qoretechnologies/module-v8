// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The headers of tenant-request-headers.qtest: the test gives them to fetch() in a tenant's program and in an
// unrestricted program, where fetch() is Node.js's own, and compares what the server gets; the server answers with the
// head of the request in hexadecimal digits
(() => {
    // each makes the headers anew, as an iterator can be read once
    const rows = {
        // as Node.js sends them
        "same": {
            "none": () => undefined,
            "an object": () => ({"X-One": "1", "x-two": "2"}),
            "a Headers object": () => new Headers({"X-One": "1", "X-Two": "2"}),
            "pairs": () => [["X-One", "1"], ["X-Two", "2"]],
            "a Map": () => new Map([["X-One", "1"], ["X-Two", "2"]]),
            "the entries of a Map": () => new Map([["X-One", "1"], ["X-Two", "2"]]).entries(),
            "the entries of a Headers object": () => new Headers({"X-One": "1", "X-Two": "2"}).entries(),
            "the entries of an array": () => ["a", "b"].entries().map(([i, v]) => ["X-" + i, v]),
            "a generator": () => (function* () { yield ["X-One", "1"]; yield ["X-Two", "2"]; })(),
            "a Set of pairs": () => new Set([["X-One", "1"], ["X-Two", "2"]]),
            "pairs that are no arrays": () => [new Set(["X-One", "1"]), new Map([["X-Two", 0], ["2", 0]]).keys()],
            "an object with an iterator and properties": () => (
                {"X-One": "1", [Symbol.iterator]: function* () { yield ["X-Two", "2"]; }}),
            "an iterator that is null": () => Object.create({[Symbol.iterator]: null},
                {"X-One": {"value": "1", "enumerable": true}}),
            "an object without a prototype": () => Object.assign(Object.create(null), {"X-One": "1"}),
            "inherited properties": () => Object.create({"X-One": "1"}, {"X-Two": {"value": "2", "enumerable": true}}),
            "an empty Map": () => new Map(),
            "a name twice": () => [["X-One", "1"], ["x-one", "2"]],
            "a name twice in an object": () => ({"X-One": "1", "x-one": "2"}),
            "values that are no text": () => (
                {"X-N": 5, "X-B": false, "X-Null": null, "X-U": undefined, "X-L": ["a", "b"]}),
            "values that are no text in a Map": () => new Map([["X-N", 5], ["X-Null", null], ["X-U", undefined]]),
            "space around a value": () => ({"X-One": " \t1 2\t\r\n"}),
            "each character of a name": () => ({"X-!#$%&'*+-.^_`|~09azAZ": "1"}),
            "a tab in a value": () => ({"X-One": "1\t2"}),
            "changed later": () => {
                const h = new Headers(new Map([["X-One", "1"], ["X-Two", "2"]]));
                h.append("X-One", " 3 ");
                h.set("X-Two", " 4 ");
                h.append("X-Five", 5);
                return h;
            },
        },
        // Node.js refuses them as well
        "refused": {
            "a text": () => "X-One: secret",
            "a number": () => 5,
            "true": () => true,
            "a list of texts": () => ["X-One", "secret"],
            "a list of two characters": () => ["ab"],
            "a list with null": () => [null],
            "one part": () => [["secret"]],
            "three parts": () => [["X-One", "secret", "3"]],
            "an empty pair": () => [[]],
            "three parts in a Map": () => new Set([["X-One", "1"], ["X-Two", "secret", "3"]]),
            "a good pair, then a bad one": () => [["X-One", "1"], ["X Two", "secret"]],
            "an empty name": () => ({"": "secret"}),
            "a space in a name": () => new Map([["X One", "secret"]]),
            "a colon in a name": () => ({"X-One:": "secret"}),
            "a line break in a name": () => ({"X-One: 1\r\nX-Two": "secret"}),
            "a name that is not ASCII": () => ({"X-\u00fc": "secret"}),
            "a line break in a value": () => ({"X-One": "secret\r\nX-Two: 2"}),
            "a line feed in a value": () => new Map([["X-One", "secret\nX-Two: 2"]]),
            "a NUL in a value": () => ({"X-One": "secret\0"}),
            "a value above Latin-1": () => ({"X-One": "secret\u20ac"}),
            "a symbol as a name": () => ({"X-One": "1", [Symbol("secret")]: "1"}),
            "a symbol as a value": () => ({"X-One": Symbol("secret")}),
            "append": () => { const h = new Headers(); h.append("X-One", "secret\n1"); return h; },
            "set": () => { const h = new Headers(); h.set("X One", "secret"); return h; },
        },
    };
    const show = (e) => (e instanceof TypeError ? "TypeError" : e.name) + (/secret/.test(e.message) ? " secret" : "");
    // the headers of the request that begin with x-, by name
    const arrived = async (request) => {
        const lines = Buffer.from(await (await request).text(), "hex").toString("latin1").split("\r\n");
        return lines.slice(1).filter((l) => /^x-/i.test(l)).map((l) => l.replace(/^[^:]+/, (n) => n.toLowerCase()))
            .sort();
    };
    const ways = (o) => ({
        "object": async (make) => [...new Headers(make())].map((p) => p.join(": ")).sort(),
        "fetch": (make) => arrived(fetch(o, {"headers": make()})),
        "Request": (make) => arrived(fetch(new Request(o, {"headers": make()}))),
        "Request and init": (make) => arrived(fetch(new Request(o, {"headers": {"X-Old": "1"}}), {"headers": make()})),
    });
    const run = async (o, kind) => {
        const r = {};
        for (const [name, make] of Object.entries(rows[kind])) {
            for (const [way, f] of Object.entries(ways(o))) {
                try {
                    r[name + ", " + way] = await f(make);
                } catch (e) {
                    r[name + ", " + way] = show(e);
                }
            }
        }
        return r;
    };
    // what is read of headers that never end, and of headers that are read once
    const reads = async (o) => {
        const r = {};
        const count = (name) => { r[name] = (r[name] || 0) + 1; };
        const endless = function* () { while (true) { count("endless pair"); yield "secret"; } };
        try {
            await fetch(o, {"headers": [endless()]});
        } catch (e) {
            r["endless pair, error"] = show(e);
        }
        const once = {[Symbol.iterator]() { count("iterator"); return [["X-One", "1"]].values(); }};
        r.once = await arrived(fetch(o, {"headers": once}));
        r.getter = await arrived(fetch(o, {"headers": {get "X-One"() { count("property"); return "1"; }}}));
        let closed = 0;
        const bad = {[Symbol.iterator]: () => ({"next": () => ({"done": false, "value": ["X One", "secret"]}),
            "return": () => { ++closed; return {}; }})};
        try {
            new Headers(bad);
        } catch (e) {
            r["bad pair, error"] = show(e);
        }
        r.closed = closed;
        // no headers at all: what is refused, and why
        r.none = {};
        for (const [name, headers] of [["a text", "secret"], ["a number", 5]]) {
            for (const [way, f] of [["Headers", () => new Headers(headers)], ["fetch", () => fetch(o, {headers})]]) {
                try {
                    await f();
                } catch (e) {
                    r.none[name + ", " + way] = show(e) + ": " + e.message;
                }
            }
        }
        // an empty value is a value (the host's HTTP client sends no header without one)
        r.empty = new Headers({"X-One": "", "X-Two": " "});
        r.empty = [r.empty.get("x-one"), r.empty.get("x-two"), r.empty.has("x-one")];
        // the headers of an answer are not checked again, and a copy of them has them all
        const a = await fetch(o + "/answer");
        r.answer = [a.headers.get("x-list"), new Headers(a.headers).get("x-list"), a.clone().headers.get("x-list"),
            a.headers.get("x-text"), new Headers(a.headers).get("x-text")];
        return r;
    };
    const all = async (o, kind) => JSON.stringify(await (kind === "reads" ? reads(o) : run(o, kind)));
    // a callback of the event loop makes the requests: Node.js runs the ticks that they use only after such a callback
    globalThis.runRequestHeaders = (o, kind) => new Promise((resolve, reject) => {
        setImmediate(() => all(o, kind).then(resolve, reject));
    });

    if (typeof exports === "object") {
        const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});
        exports.actionsCatalogue = {
            registerAppActions: function(api) {
                api.registerApp({"name": "request-headers-test", "display_name": "Headers", "short_desc": "H",
                    "desc": "H", "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg",
                    "logo_mime_type": "image/svg+xml",
                    "rest": {"data": "json", "url": "tsrest-request-headers-test://conn.example.com"},
                    "rest_modifiers": {"options": {"origin": opt("origin"), "kind": opt("kind")}}});
                api.registerAction({"app": "request-headers-test", "action": "go", "display_name": "go",
                    "short_desc": "go", "desc": "go", "action_code": 2, "api_function": async (obj, opts, ctx) => (
                        {"json": await all(ctx.conn_opts.origin, ctx.conn_opts.kind)})});
            },
        };
    }
})();
