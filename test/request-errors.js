// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of request-errors.qtest, as an action script of an administrator: its action makes the request that the
// connection's option "request" describes (JSON: via, url, token and mode).  A program of a tenant gets the same script
const inTenant = Symbol.for("qore.restricted.control") in globalThis;
const optional = (load) => {
    try {
        return load();
    } catch (e) {
        // the test skips the rows of what is missing
        return undefined;
    }
};
// a tenant's program finds a package in the directories of the catalogue
const modules = inTenant ? "" : process.env.QORE_V8_TEST_NODE_MODULES + "/";
const nodeFetch = optional(() => require(modules + "node-fetch"));
const airtable = optional(() => require(modules + "airtable"));
const toolkit = inTenant ? undefined : optional(() => require(modules + "@qoretechnologies/ts-toolkit"));
const dist = inTenant ? undefined : process.env.REQUEST_ERRORS_DIST;
const app = (name, file) => dist && optional(() => require(`${dist}/apps/${name}/helpers/record-based/${file}.js`));
const supabase = app("supabase", "search-records")?.searchSupabaseRecords;
const netsuite = app("netsuite", "search-records")?.searchNetsuiteRecords;

// the requests of these two apps go to the test's server
let local;
const send = globalThis.fetch;
if (dist) {
    globalThis.fetch = (input, init) => send(local && typeof input === "string"
        ? input.replace(/^https:\/\/[^/]*/, local) : input, init);
}
const search = (f, options) => f && (async (url, token) => {
    const ctx = {"conn_opts": {token, "projectId": "invented", "account_id": "invented"}};
    local = url;
    try {
        await (await f(ctx, undefined, options))(ctx, 1000);
    } finally {
        local = undefined;
    }
});
const login = (token) => ({"Authorization": "Bearer " + token});
class OwnHeaders extends Headers {
}

// each one makes a request with the login in a header; undefined if a package is missing
const clients = {
    "fetch": (url, token) => fetch(url, {"headers": login(token)}),
    "fetch, POST": (url, token) => fetch(url, {"method": "POST", "headers": login(token), "body": "text"}),
    "fetch, manual redirects": (url, token) => fetch(url, {"redirect": "manual", "headers": login(token)}),
    "fetch, entries that are read once": (url, token) => fetch(url, {"headers": new Map(Object.entries(login(token)))
        .entries()}),
    "Request": (url, token) => fetch(new Request(url, {"headers": login(token)})),
    "Headers": (url, token) => fetch(url, {"headers": new Headers(login(token))}),
    "Headers.set": (url, token) => {
        const headers = new Headers();
        headers.set("Authorization", "Bearer " + token);
        return fetch(url, {headers});
    },
    "Headers.append": (url, token) => {
        const headers = new Headers();
        headers.append("Authorization", "Bearer " + token);
        return fetch(url, {headers});
    },
    "a class that extends Headers": (url, token) => fetch(url, {"headers": new OwnHeaders(login(token))}),
    "an app that wraps the error": async (url, token) => {
        try {
            return await fetch(url, {"headers": login(token)});
        } catch (e) {
            console.error("the request failed", e);
            throw new Error("wrapped: " + e.message + "\n" + e.stack, {"cause": e});
        }
    },
    "node-fetch": nodeFetch && ((url, token) => nodeFetch(url, {"headers": login(token)})),
    "node-fetch, Request": nodeFetch && ((url, token) => nodeFetch.default(new nodeFetch.Request(url,
        {"headers": login(token)}))),
    "node-fetch, Headers": nodeFetch && ((url, token) => {
        const headers = new nodeFetch.Headers();
        headers.set("Authorization", "Bearer " + token);
        return nodeFetch(url, {headers});
    }),
    "airtable": airtable && ((url, token) => new airtable({"apiKey": token, "endpointUrl": url,
        "noRetryIfRateLimited": true}).base("app1").table("t1").find("rec1")),
    "QorusRequest": toolkit && ((url, token) => toolkit.QorusRequest.get({"path": "/", "headers": login(token)},
        {"endpointId": "test", url})),
    "Supabase, more than a page": search(supabase, {"table": "own"}),
    "Supabase, within a page": search(supabase, {"table": "own", "limit": 10}),
    "NetSuite, more than a page": search(netsuite, {"table": "customer"}),
    "NetSuite, within a page": search(netsuite, {"table": "customer", "limit": 10}),
};

// an error with everything that it holds
const describe = (error) => {
    const rv = [];
    for (let e = error, i = 0; e && i < 10; e = e.cause, ++i) {
        rv.push(String(e), String(e.stack), ...Object.getOwnPropertyNames(Object(e)).map((n) => n + ": " + String(e[n])));
    }
    return {"error": String(error?.message ?? error), "name": error?.name, "type": error instanceof TypeError,
        "has_cause": error?.cause !== undefined, "has_code": error?.code !== undefined,
        "cause_code": String(error?.cause?.code ?? ""), "all": rv.join("\n")};
};

const others = {
    // an ordinary error of each kind
    "refused": (url) => fetch(url),
    "method": (url) => fetch(url, {"method": "GET", "body": "text"}),
    "stopped": (url) => {
        const controller = new AbortController();
        controller.abort(new TypeError("no header of the URL"));
        return fetch(url, {"signal": controller.signal});
    },
    "node-fetch, refused": nodeFetch && ((url) => nodeFetch(url)),
    // the address
    "user in the address": (url, token) => fetch(url.replace("//", `//u:${token}@`)),
    "invalid address": (url, token) => fetch(`http://[${token}/`),
    "invalid address with the word header": (url, token) => fetch(`http://[${token}/header`),
    "invalid address of a Request": (url, token) => new Request(`http://[${token}/`),
    // the name of a header
    "name": (url, token) => fetch(url, {"headers": {[token]: "v"}}),
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});
        api.registerApp({"name": "request-errors", "display_name": "Errors", "short_desc": "E", "desc": "E",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-request-errors://conn.example.com"},
            "rest_modifiers": {"options": {"request": opt("request")}}});
        api.registerAction({"app": "request-errors", "action": "go", "display_name": "go", "short_desc": "go",
            "desc": "go", "action_code": 2, "api_function": async (obj, opts, ctx) => {
                const r = JSON.parse(ctx.conn_opts.request);
                if (r.mode === "classes") {
                    const answer = await fetch(r.url, {"headers": new OwnHeaders({"X-Own": "o"})});
                    return {"headers": new Headers() instanceof Headers, "own": new OwnHeaders() instanceof Headers,
                        "request": new Request(r.url) instanceof Request,
                        "response": new Response("") instanceof Response, "answer": answer instanceof Response,
                        "answer_headers": answer.headers instanceof Headers,
                        "constructor": answer.headers.constructor === Headers && new Request(r.url).constructor === Request,
                        "json": await Response.json({"a": 1}).json(), "trimmed": new Headers({"a": "b\n"}).get("a")};
                }
                const f = clients[r.via] ?? others[r.via];
                if (!f) {
                    return {"missing": true};
                }
                if (r.mode === "raise") {
                    await f(r.url, r.token);
                    return {"done": true};
                }
                try {
                    await f(r.url, r.token);
                    return {"done": true};
                } catch (e) {
                    return describe(e);
                }
            }});
    },
};
