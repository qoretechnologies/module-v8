// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of request-body-limit.qtest: its action sends a body of a given size with one of the ways that a program has
// to make a request, and returns the status of the answer
const http = require("http");
const https = require("https");
const { PassThrough, Readable } = require("stream");

const Part = 65536;

const parts = (size, make) => {
    const l = [];
    for (let left = size; left > 0; left -= Part) { l.push(make(Math.min(left, Part))); }
    return l;
};

const bytes = (n) => Buffer.alloc(n, 120);
const text = (n) => "x".repeat(n);

const viaHttp = (url, send, mod = http) => new Promise((resolve, reject) => {
    const r = mod.request(url, {"method": "POST"}, (res) => { res.resume(); resolve(res.statusCode); });
    r.on("error", reject);
    send(r);
});

const viaFetch = (url, body) => fetch(url, {"method": "POST", body}).then((r) => r.status);

const ways = {
    "fetch: a text": (url, n) => viaFetch(url, text(n)),
    "fetch: bytes": (url, n) => viaFetch(url, bytes(n)),
    "fetch: URL parameters": (url, n) => viaFetch(url, new URLSearchParams({"a": text(n - 2)})),
    "fetch: a request object": (url, n) => fetch(new Request(url, {"method": "POST", "body": bytes(n)}))
        .then((r) => r.status),
    "fetch: a Blob": (url, n) => viaFetch(url, new Blob(parts(n, bytes))),
    "fetch: a form": (url, n) => {
        const f = new FormData();
        f.append("f", new Blob([bytes(n)]));
        return viaFetch(url, f);
    },
    "fetch: a stream in many parts": (url, n) => viaFetch(url, Readable.from(parts(n, bytes))),
    "http: end()": (url, n) => viaHttp(url, (r) => r.end(bytes(n))),
    "http: many parts with write()": (url, n) => viaHttp(url, (r) => {
        for (const b of parts(n, bytes)) { r.write(b); }
        r.end();
    }),
    "http: many texts with write()": (url, n) => viaHttp(url, (r) => {
        for (const b of parts(n, text)) { r.write(b); }
        r.end();
    }),
    "http: a stream with pipe()": (url, n) => viaHttp(url, (r) => Readable.from(parts(n, bytes))
        .pipe(new PassThrough()).pipe(r)),
    "https: many parts with write()": (url, n) => viaHttp(url.replace(/^http:/, "https:"), (r) => {
        for (const b of parts(n, bytes)) { r.write(b); }
        r.end();
    }, https),
};

const opt = (name, type) => ({type, "display_name": name, "short_desc": name, "desc": name});

exports.ways = ways;
exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "request-body-limit", "display_name": "Body limit", "short_desc": "B", "desc": "B",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml"});
        api.registerAction({"app": "request-body-limit", "action": "send", "action_code": 2, "display_name": "Send",
            "short_desc": "S", "desc": "S", "response_type": "integer",
            "options": {"url": opt("url", "string"), "way": opt("way", "string"), "size": opt("size", "integer")},
            "api_function": async (obj) => ways[obj.way](obj.url, obj.size)});
    },
};
