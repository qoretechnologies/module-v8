// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of request-body-totals.qtest: each way ends the body of a request in another way
const http = require("http");
const { Readable } = require("stream");

const KiB = 1024;

// the address that a tenant's program requests while it is built, and the result of this request; only the copy of the
// test's case has an address
const buildUrl = "%BUILD_URL%";
let built = Promise.resolve("no request");
const bytes = (n) => Buffer.alloc(n, 120);

// longer than any wait of the test: a request that has ended was ended by the runner, not by its own limit
const Held = {"timeout": 10 * 60 * 1000};

const open = (url, f, opts) => new Promise((resolve, reject) => {
    const r = http.request(url, {"method": "POST", ...opts}, (res) => { res.resume(); resolve(res.statusCode); });
    r.on("error", reject);
    f(r, resolve);
});
const post = (url, body, signal) => fetch(url, {"method": "POST", body, signal}).then((r) => r.status);
const failed = (p) => p.then(() => { throw new Error("no error"); }, (e) => e.code || e.message);

const ways = {
    // the request goes to the server
    "send": (url, n) => post(url, bytes(n)),
    "send, held": (url, n) => open(url, (r) => { r.end(bytes(n)); }, Held),
    // the request is not made on the thread of the call: it is sent after an await, or when its body has been read
    "send, held, after an await": async (url, n) => {
        await new Promise((resolve) => setImmediate(resolve));
        return ways["send, held"](url, n);
    },
    "send a stream": (url, n) => post(url, Readable.from((async function* () { yield bytes(n); })())),
    // the result of the request that the program made while it was built
    "built": () => built,
    "send in parts": (url, n) => open(url, (r) => {
        for (let i = 0; i < n; i += 64 * KiB) { r.write(bytes(Math.min(n - i, 64 * KiB))); }
        r.end();
    }),
    // the body is given back in the program, and the call goes on: it returns the error's code
    "abort": (url, n) => open(url, (r, done) => { r.write(bytes(n)); r.abort(); done("aborted"); }),
    "destroy": (url, n) => failed(open(url, (r) => { r.write(bytes(n)); r.destroy(); r.end(); })),
    "a failing stream": (url, n) => failed(post(url, Readable.from((async function* () {
        yield bytes(n);
        throw new Error("the stream failed");
    })()))),
    "a wrong chunk": (url, n) => failed(post(url, Readable.from([bytes(n), {}]))),
    "an aborted stream": (url, n) => {
        const c = new AbortController();
        const s = new ReadableStream({"pull": (x) => {
            if (n) { x.enqueue(bytes(n)); n = 0; return undefined; }
            setImmediate(() => c.abort(new Error("the app aborted")));
            return new Promise(() => {});
        }});
        return failed(post(url, s, c.signal));
    },
    "a failing header": (url, n) => failed(open(url, (r) => {
        r.setHeader("x-a", {"toString": () => { throw new Error("no text"); }});
        r.end(bytes(n));
    })),
    "a growing buffer": (url, n) => open(url, (r) => {
        const b = new ArrayBuffer(1, {"maxByteLength": n});
        r.write(b);
        b.resize(n);
        r.end();
    }),
    // the memory of a part goes before the request is made: nothing is sent, and the call goes on
    "a shrunk ArrayBuffer": (url, n) => failed(open(url, (r) => {
        const b = new ArrayBuffer(n, {"maxByteLength": n});
        r.write(b);
        b.resize(1);
        r.end("z");
    })),
    "a detached ArrayBuffer": (url, n) => failed(open(url, (r) => {
        const b = new ArrayBuffer(n);
        r.write(b);
        structuredClone(b, {"transfer": [b]});
        r.end("z");
    })),
    "a detached view": (url, n) => failed(open(url, (r) => {
        const b = new ArrayBuffer(n);
        r.write(new Uint8Array(b, 1));
        structuredClone(b, {"transfer": [b]});
        r.end("z");
    })),
    // a body that is still collected, beside a request that runs
    "one open, one sent": (url, n) => {
        globalThis.kept = http.request(url, {"method": "POST"});
        globalThis.kept.write(bytes(n));
        return open(url, (r) => { r.end(bytes(1)); }, Held);
    },
    // the program holds the body when its code ends or fails
    "never ended": (url, n) => {
        globalThis.kept = http.request(url, {"method": "POST"});
        globalThis.kept.write(bytes(n));
    },
    "an error with an open request": (url, n) => {
        globalThis.kept = http.request(url, {"method": "POST"});
        globalThis.kept.write(bytes(n));
        throw new Error("the action failed");
    },
    "without an end": (url, n) => {
        globalThis.kept = http.request(url, {"method": "POST"});
        globalThis.kept.write(bytes(n));
        return new Promise(() => { setInterval(() => {}, 1000); });
    },
    // the error of the call
    "refused, handled, another error": async (url, n) => {
        await failed(post(url, bytes(n)));
        throw new Error("the item does not exist");
    },
    "refused, a small request, another error": async (url, n) => {
        await failed(post(url, bytes(n)));
        await post(url, bytes(1));
        throw new Error("the item does not exist");
    },
    "refused, with another text": (url, n) => post(url, bytes(n)).catch(() => {
        throw new Error("Connection error.");
    }),
    "refused, handled": (url, n) => failed(post(url, bytes(n))),
    "refused again and again": async (url, n) => {
        let code;
        for (let i = 0; i < 5; ++i) { code = await failed(post(url, bytes(n))); }
        return code;
    },
    "refused, without an end": async (url, n) => {
        await failed(post(url, bytes(n)));
        return new Promise(() => { setInterval(() => {}, 1000); });
    },
};

// each way that gives the body back in the program, twice in one call, and then a body that has room only if both were
// given back: an event source is one call that can run for days
for (const way of ["abort", "destroy", "a failing stream", "a wrong chunk", "an aborted stream", "a failing header",
    "a shrunk ArrayBuffer", "a detached ArrayBuffer", "a detached view"]) {
    ways["twice, then a request: " + way] = async (url, n) => {
        for (let i = 0; i < 2; ++i) { await ways[way](url, n - 64 * KiB); }
        return post(url, bytes(n));
    };
}

const opt = (name, type) => ({type, "display_name": name, "short_desc": name, "desc": name});

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        if (buildUrl.startsWith("http")) {
            built = fetch(buildUrl).then((r) => r.arrayBuffer()).then((b) => `${b.byteLength} bytes`,
                (e) => `${e.message}: ${e.cause?.message}`);
        }
        api.registerApp({"name": "request-body-totals", "display_name": "Body totals", "short_desc": "B", "desc": "B",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml"});
        api.registerAction({"app": "request-body-totals", "action": "send", "action_code": 2, "display_name": "Send",
            "short_desc": "S", "desc": "S", "response_type": "any",
            "options": {"url": opt("url", "string"), "way": opt("way", "string"), "size": opt("size", "integer")},
            "api_function": async (obj) => ways[obj.way](obj.url, obj.size)});
        // the same ways in a trigger, for an event source and for single polls
        api.registerAction({"app": "request-body-totals", "action": "watch", "action_code": 1, "display_name": "Watch",
            "short_desc": "W", "desc": "W", "single_poll": true,
            "options": {"url": opt("url", "string"), "way": opt("way", "string"), "size": opt("size", "integer")},
            "event_info": {"desc": "W", "type": {"type": "hash", "fields": {"result": opt("result", "any")}}},
            "event_function": async (ctx, emit, isStopped, checkpoint) => {
                emit({"result": await ways[ctx.opts.way](ctx.opts.url, ctx.opts.size)});
                checkpoint.set({"done": true});
            }});
    },
};
