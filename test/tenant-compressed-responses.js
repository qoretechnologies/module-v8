// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of tenant-compressed-responses.qtest: its action makes the request that the connection's option "request"
// describes (JSON: via, url and method) and returns the answer as the program reads it
const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});

// the body as text, or with "bytes" in "form" as base64, or with "digest" as its size and SHA-256 digest
const show = (body, form) => {
    if (/bytes/.test(form || "")) {
        return {"bytes": body.toString("base64")};
    }
    if (/digest/.test(form || "")) {
        return {"size": body.length, "sha256": require("crypto").createHash("sha256").update(body).digest("hex")};
    }
    return {"text": body.toString()};
};

const viaFetch = async (url, method, form) => {
    const r = await fetch(url, {method});
    const headers = {};
    r.headers.forEach((v, k) => { headers[k] = v; });
    return {"status": r.status, ...show(Buffer.from(await r.arrayBuffer()), form), headers};
};

const read = (stream) => new Promise((resolve, reject) => {
    const chunks = [];
    stream.on("data", (d) => chunks.push(d));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
});

// what a library does that uses the http module: it unpacks the body by the headers
const viaHttp = (url, method, form) => new Promise((resolve, reject) => {
    const zlib = require("zlib");
    const unpack = {"gzip": zlib.createGunzip, "x-gzip": zlib.createGunzip, "deflate": zlib.createInflate,
        "br": zlib.createBrotliDecompress, "zstd": zlib.createZstdDecompress};
    const r = require("http").request(url, {method}, async (res) => {
        try {
            const coding = res.headers["content-encoding"];
            // "raw" in "form": the body as received
            const packed = !/raw/.test(form || "") && method !== "HEAD" && res.statusCode !== 204 && res.statusCode !== 304
                && unpack[coding];
            const body = await read(packed ? res.pipe(packed()).on("error", reject) : res);
            resolve({"status": res.statusCode, ...show(body, form), "headers": {...res.headers}});
        } catch (e) {
            reject(e);
        }
    });
    r.on("error", reject);
    r.end();
});

// the library itself; loaded with the program, as the apps do it
let nodeFetch = null;
try {
    nodeFetch = require("node-fetch");
} catch (e) {
    // not in the module directories of the test
}
const viaNodeFetch = async (url, method, form) => {
    if (!nodeFetch) {
        return {"missing": true};
    }
    const r = await (nodeFetch.default || nodeFetch)(url, {method});
    return {"status": r.status, ...show(await r.buffer(), form), "headers": Object.fromEntries(r.headers.entries())};
};

// the library of the Airtable app, as its actions list_records and get_record use it; "method" is "list" or "find", "url"
// the endpoint of the service
let airtable = null;
try {
    airtable = require("airtable");
} catch (e) {
    // not in the module directories of the test
}
const viaAirtable = async (url, method) => {
    if (!airtable) {
        return {"missing": true};
    }
    const table = new airtable({"apiKey": "made-up", "endpointUrl": url, "noRetryIfRateLimited": true})
        .base("app1").table("t1");
    const read = method === "find"
        ? table.find("rec1").then((r) => [r.id, r.fields])
        : (async () => {
            const records = [];
            await table.select({"pageSize": 100, "timeZone": "utc", "userLocale": "en-US", "cellFormat": "json",
                "returnFieldsByFieldId": false}).eachPage((page, next) => {
                records.push(...page.map((r) => [r.id, r.fields]));
                next();
            });
            return records;
        })();
    // a call that the library never ends is reported before the time limit of the call
    let timer;
    const end = new Promise((resolve) => { timer = setTimeout(() => resolve("no answer"), 15000); });
    try {
        return {"records": await Promise.race([read, end])};
    } finally {
        clearTimeout(timer);
    }
};

// the library of the QuickBooks app, as its action create_customer uses it; "url" is the endpoint of the service
let quickbooks = null;
try {
    quickbooks = require("quickbooks-node-promise").default;
} catch (e) {
    // not in the module directories of the test
}
const viaQuickbooks = async (url) => {
    if (!quickbooks) {
        return {"missing": true};
    }
    quickbooks.V3_ENDPOINT_BASE_URL = url + "/v3/company/";
    const client = new quickbooks({"accessToken": "made-up", "autoRefresh": false, "debug": false,
        "useProduction": false}, "123");
    try {
        const r = await client.createCustomer({"DisplayName": "Made Up"});
        return {"records": r.Customer ? [r.Customer.Id, r.Customer.DisplayName] : r};
    } catch (e) {
        return {"failed": e.message};
    }
};

const vias = {"fetch": viaFetch, "http": viaHttp, "node-fetch": viaNodeFetch, "airtable": viaAirtable,
    "quickbooks": viaQuickbooks};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "compressed-test", "display_name": "Compressed", "short_desc": "C", "desc": "C",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-compressed-test://conn.example.com"},
            "rest_modifiers": {"options": {"request": opt("request")}}});
        api.registerAction({"app": "compressed-test", "action": "go", "display_name": "go", "short_desc": "go",
            "desc": "go", "action_code": 2, "api_function": async (obj, opts, ctx) => {
                const r = JSON.parse(ctx.conn_opts.request);
                try {
                    return await vias[r.via](r.url, r.method, r.form);
                } catch (e) {
                    return {"error": String(e.message)};
                }
            }});
    },
};
