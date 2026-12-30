// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of redirect-login.qtest, as an action script of an administrator: its action makes the request that the
// connection's option "request" describes (JSON: via, url, method, headers, body, kind and init) and returns the
// answer.  It takes its references when it is loaded, as a script or a package can do.
const earlyFetch = globalThis.fetch;
const modules = process.env.QORE_V8_TEST_NODE_MODULES;
let axios, earlyAxios;
try {
    axios = require(modules + "/axios");
    earlyAxios = axios.create({"maxBodyLength": 1000000});
} catch (e) {
    // the test does not use it then
}
const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});

// the body in the form in which an app can give it
const makeBody = (text, kind) => {
    switch (kind) {
        case "form": { const f = new FormData(); f.append("k", text); return f; }
        case "params": return new URLSearchParams({"k": text});
        case "blob": return new Blob([text]);
        case "bytes": return Buffer.from(text);
        case "stream": return new Blob([text]).stream();
        case "node stream": return require("stream").Readable.from([Buffer.from(text)]);
        default: return text;
    }
};
// the headers in the form in which an app can give them: an iterator can be read once
const makeHeaders = (headers, form) => {
    switch (form) {
        case "entries of a Map": return new Map(Object.entries(headers)).entries();
        case "entries of a Headers object": return new Headers(headers).entries();
        default: return headers;
    }
};
const viaFetch = (f, make) => async (r) => {
    const init = {"method": r.method, "headers": makeHeaders(r.headers, r.form), "body": makeBody(r.body, r.kind),
        ...r.init};
    if (r.kind && /stream/.test(r.kind)) {
        init.duplex = "half";
    }
    const a = await (make ? f(new Request(r.url, init)) : f(r.url, init));
    return {"status": a.status, "text": await a.text(), "url": a.url, "redirected": a.redirected,
        "location": a.headers.get("location")};
};
const viaAxios = (f) => async (r) => {
    const a = await f({"url": r.url, "method": r.method, "headers": r.headers, "data": makeBody(r.body, r.kind),
        "responseType": "text", "validateStatus": () => true, ...r.init});
    return {"status": a.status, "text": a.data, "location": a.headers.location};
};
const clients = {
    "fetch": viaFetch((...args) => fetch(...args)),
    "early fetch": viaFetch(earlyFetch),
    "Request": viaFetch((...args) => fetch(...args), true),
    // the headers of the second argument take the place of those of the Request
    "Request and init": viaFetch((url, init) => fetch(new Request(url, {"headers": {"X-Replaced": "r"}}), init)),
    "axios": viaAxios((...args) => axios(...args)),
    "early axios": viaAxios((...args) => earlyAxios(...args)),
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "redirect-login", "display_name": "Redirects", "short_desc": "R", "desc": "R",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-redirect-login://conn.example.com"},
            "rest_modifiers": {"options": {"request": opt("request")}}});
        api.registerAction({"app": "redirect-login", "action": "go", "display_name": "go", "short_desc": "go",
            "desc": "go", "action_code": 2, "api_function": async (obj, opts, ctx) => {
                const r = JSON.parse(ctx.conn_opts.request);
                if (r.via === "has axios") {
                    return {"axios": Boolean(axios)};
                }
                if (r.raise) {
                    // after a request whose error the action handles
                    if (r.via) {
                        await clients[r.via](r).catch(() => undefined);
                    }
                    throw new Error(r.raise);
                }
                // an error of the request is the action's error
                if (r.fail) {
                    return await clients[r.via](r);
                }
                try {
                    return await clients[r.via](r);
                } catch (e) {
                    return {"error": String(e.message), "cause": String(e.cause?.message ?? "")};
                }
            }});
    },
};
