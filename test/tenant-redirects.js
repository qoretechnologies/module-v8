// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of tenant-redirects.qtest: its action makes the request that the connection's option "request" describes
// (JSON: via, url and init) and returns the answer
const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});
const viaHttp = (url, init) => new Promise((resolve, reject) => {
    const r = require(url.startsWith("https:") ? "https" : "http").request(url, {"method": init.method, "headers": init.headers}, (res) => {
        let text = "";
        res.on("data", (d) => { text += d; });
        res.on("end", () => resolve({"status": res.statusCode, "text": text, "location": res.headers.location}));
    });
    r.on("error", reject);
    r.end(init.body);
});
// a library that follows redirects itself and repeats every header, as a careless one does
const viaFollow = async (url, init) => {
    const next = {...init};
    for (let i = 0; i < 20; ++i) {
        const r = await viaHttp(url, next);
        if (r.status < 300 || r.status > 399 || !r.location) {
            return r;
        }
        if (r.status === 303 || (r.status < 303 && next.method === "POST")) {
            next.method = "GET";
            delete next.body;
        }
        // some libraries read the bytes of the header as UTF-8
        url = new URL(init.utf8 ? Buffer.from(r.location, "latin1").toString() : r.location, url).href;
    }
    throw new Error("the library got too many redirects");
};
// packages that shipped apps use; each call loads this file again, so the test gives its programs a copy that starts
// with "const onlyLibrary = ..." and loads only the package that the request needs, or none
const missing = {};
const load = (name) => {
    if (typeof onlyLibrary !== "undefined" && onlyLibrary !== name) {
        return undefined;
    }
    try {
        const lib = require(name);
        return lib.default || lib;
    } catch (e) {
        missing[name] = String(e.message).split("\n")[0];
        return undefined;
    }
};
const axios = load("axios");
const followRedirects = load("follow-redirects");
const nodeFetch = load("node-fetch");
// the client of the Azure DevOps app
const azure = load("typed-rest-client/HttpClient");
// the client of the Telegram app
const request = load("@cypress/request");
// the client of the package with which the Outlook app writes a message
const mailFetch = load("nodemailer/lib/fetch");
// the client of the Google apps
const gaxios = load("gaxios");
const viaAxios = async (url, init) => {
    const r = await axios.request({url, "method": init.method || "GET", "headers": init.headers, "data": init.body,
        "responseType": "text", "validateStatus": () => true});
    return {"status": r.status, "text": r.data};
};
// the client of axios where axios does not use fetch()
const viaFollowRedirects = (url, init) => new Promise((resolve, reject) => {
    const r = followRedirects[url.split(":")[0]].request(url, {"method": init.method || "GET",
        "headers": {...init.headers}, "beforeRedirect": () => {}}, (res) => {
        let text = "";
        res.on("data", (d) => { text += d; });
        res.on("end", () => resolve({"status": res.statusCode, text}));
    });
    r.on("error", reject);
    r.end(init.body);
});
const viaNodeFetch = async (url, init) => {
    const r = await nodeFetch(url, init);
    return {"status": r.status, "text": await r.text()};
};
const viaAzure = async (url, init) => {
    const client = new azure.HttpClient("test", [], {"allowRedirects": true});
    const r = await client.request(init.method || "GET", url, init.body || null, init.headers);
    return {"status": r.message.statusCode, "text": await r.readBody()};
};
const viaRequest = (url, init) => new Promise((resolve, reject) => {
    request({url, "method": init.method || "GET", "headers": init.headers, "body": init.body}, (e, r) => {
        if (e) {
            reject(e);
        } else {
            resolve({"status": r.statusCode, "text": r.body});
        }
    });
});
const viaMailFetch = (url, init) => new Promise((resolve, reject) => {
    let text = "";
    const r = mailFetch(url, {"method": init.method, "headers": init.headers, "body": init.body});
    r.on("error", reject);
    r.on("data", (d) => { text += d; });
    r.on("end", () => resolve({"status": r.statusCode, text}));
});
// as ts/src/global/google-client.ts gives it to Google's packages
const viaGaxios = async (url, init) => {
    const r = await new gaxios.Gaxios({"fetchImplementation": fetch}).request({url, "method": init.method || "GET",
        "headers": init.headers, "data": init.body, "responseType": "text", "validateStatus": () => true,
        "retry": false});
    return {"status": r.status, "text": r.data};
};
const libraries = {"axios": [axios, viaAxios], "node-fetch": [nodeFetch, viaNodeFetch],
    "typed-rest-client/HttpClient": [azure, viaAzure], "@cypress/request": [request, viaRequest],
    "nodemailer/lib/fetch": [mailFetch, viaMailFetch],
    "follow-redirects": [followRedirects, viaFollowRedirects], "gaxios": [gaxios, viaGaxios]};
const viaFetch = async (url, init, stream) => {
    if (stream) {
        init = {...init, "body": new Response(init.body).body, "duplex": "half"};
    }
    const r = await fetch(url, init);
    return {"status": r.status, "text": await r.text(), "url": r.url, "redirected": r.redirected, "location": r.headers.get("location")};
};

// makes the requests of the option "request"
const go = async (ctx) => {
    const r = JSON.parse(ctx.conn_opts.request);
    if (missing[r.via]) {
        return {"missing": missing[r.via]};
    }
    const via = {"fetch": viaFetch, "http": viaHttp, "follow": viaFollow}[r.via] || libraries[r.via][1];
    // requests that the same program makes before
    for (const one of r.before || []) {
        await ({"fetch": viaFetch}[one.via] || viaFollow)(one.url, one.init || {}, one.stream).catch(() => {});
    }
    // an error of the request is the action's error
    if (r.fail) {
        return await via(r.url, r.init || {}, r.stream);
    }
    try {
        return await via(r.url, r.init || {}, r.stream);
    } catch (e) {
        return {"error": String(e.message)};
    }
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "redirect-test", "display_name": "Redirects", "short_desc": "R", "desc": "R", "groups": ["Other"],
            "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-redirect-test://conn.example.com"},
            "rest_modifiers": {"options": {"request": opt("request")}}});
        api.registerAction({"app": "redirect-test", "action": "go", "display_name": "go", "short_desc": "go", "desc": "go",
            "action_code": 2, "api_function": (obj, opts, ctx) => go(ctx)});
        api.registerAction({"app": "redirect-test", "action": "event", "display_name": "event", "short_desc": "event",
            "desc": "event", "action_code": 1, "single_poll": true,
            "event_info": {"desc": "event", "type": {"type": "hash", "fields": {"error": opt("error")}}},
            "event_function": async (ctx, emit, isStopped, position) => {
                emit(await go(ctx));
                position.set({"id": 1});
            }});
    },
};
