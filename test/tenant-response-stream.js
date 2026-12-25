// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of tenant-response-stream.qtest: its action runs the case that the connection's option "request" names (JSON:
// run, and url for the cases that make a request) and returns what the case reads
const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});

const Text = "{\"id\": 1, \"name\": \"\u017elu\u0165ou\u010dk\u00fd\"}";
const Init = {"status": 201, "statusText": "Made Up", "headers": {"X-Test": "42"}};

// a stream of the text in chunks of three bytes, so that characters are cut
const stream = (text = Text) => {
    const bytes = new TextEncoder().encode(text);
    let at = 0;
    return new ReadableStream({"pull": (c) => {
        if (at >= bytes.length) {
            c.close();
            return;
        }
        c.enqueue(bytes.slice(at, at += 3));
    }});
};
const failing = () => new ReadableStream({"pull": (c) => { c.error(new Error("the stream failed")); }});
const decode = (data) => new TextDecoder().decode(data);
const error = async (f) => {
    try {
        return {"value": await f()};
    } catch (e) {
        return {"error": e.name, "message": e.message};
    }
};
const state = (r) => ({"status": r.status, "ok": r.ok, "statusText": r.statusText, "header": r.headers.get("x-test"),
    "used": r.bodyUsed});

// the libraries themselves; loaded with the program, as the apps do it
const load = (name) => {
    try {
        return require(name);
    } catch (e) {
        // not in the module directories of the test
        return null;
    }
};
const axios = load("axios");
const sendgrid = load("@sendgrid/client");

const cases = {
    "text": async () => await new Response(stream()).text(),
    "json": async () => await new Response(stream()).json(),
    "arrayBuffer": async () => {
        const data = await new Response(stream()).arrayBuffer();
        return {"type": Object.prototype.toString.call(data), "size": data.byteLength, "text": decode(data)};
    },
    "bytes": async () => {
        const data = await new Response(stream()).bytes();
        return {"type": Object.prototype.toString.call(data), "size": data.length, "text": decode(data)};
    },
    "blob": async () => {
        const data = await new Response(stream(), {"headers": {"Content-Type": "text/x-made-up"}}).blob();
        return {"is": data instanceof Blob, "type": data.type, "size": data.size, "text": await data.text()};
    },
    "body": async () => {
        const body = stream();
        const r = new Response(body);
        const chunks = [];
        for await (const chunk of r.body) {
            chunks.push(...chunk);
        }
        return {"same": r.body === body, "text": decode(new Uint8Array(chunks))};
    },
    "again from its own body": async () => await new Response(new Response(Text).body).text(),
    "read twice": async () => {
        const r = new Response(stream());
        const first = await r.text();
        const second = await error(() => r.text());
        return [first, second.value ?? second.error];
    },
    "no data": async () => await new Response(stream("")).text(),
    "much data": async () => (await new Response(stream("abc".repeat(20000))).text()).length,
    "state": async () => {
        const r = new Response(stream(), Init);
        const before = state(r);
        await r.text();
        return {before, "after": state(r)};
    },
    "clone": async () => {
        const r = new Response(stream(), Init);
        const c = r.clone();
        return {"state": state(c), "is": c instanceof Response, "first": await r.text(), "second": await c.text()};
    },
    "a stream that fails": async () => await error(() => new Response(failing()).text()),
    "a chunk of text": async () => (await error(() => new Response(new ReadableStream({"start": (c) => {
        c.enqueue("text");
        c.close();
    }})).text())).error,
    "a stream that is read elsewhere": async () => {
        const body = stream();
        const r = new Response(body);
        body.getReader();
        return (await error(() => r.text())).error;
    },
    "binary bytes": async () => {
        const all = Uint8Array.from({"length": 256 * 4}, (v, i) => (i * 7 + 3) % 256);
        let at = 0;
        const data = await new Response(new ReadableStream({"pull": (c) => {
            if (at >= all.length) {
                c.close();
                return;
            }
            c.enqueue(all.slice(at, at += 5));
        }})).bytes();
        return {"size": data.length, "same": data.every((v, i) => v === all[i])};
    },
    // what is no stream is as before
    "text of a text": async () => await new Response(Text).text(),
    "text of bytes": async () => await new Response(new TextEncoder().encode(Text)).text(),
    "text of nothing": async () => [await new Response().text(), await new Response(null, {"status": 204}).text()],
    "blob of a text": async () => {
        const data = await new Response(Text, {"headers": {"Content-Type": "text/x-made-up"}}).blob();
        return {"is": data instanceof Blob, "type": data.type, "size": data.size, "text": await data.text()};
    },
    "clone of a text": async () => {
        const r = new Response(Text, Init);
        const c = r.clone();
        return {"state": state(c), "is": c instanceof Response, "first": await r.text(), "second": await c.text()};
    },
    "instanceof": async () => {
        class Own extends Response {}
        return {"own": new Own(stream()) instanceof Response, "text": new Response("x") instanceof Response,
            "stream": new Response(stream()) instanceof Response, "not an Own": new Response("x") instanceof Own,
            "an Own": new Own("x") instanceof Own, "object": {} instanceof Response, "null": null instanceof Response};
    },
    // answers of a server
    "fetch": async (url) => {
        const r = await fetch(url);
        return {"is": r instanceof Response, "status": r.status, "text": await r.text()};
    },
    "fetch, made again": async (url) => {
        const r = await fetch(url);
        const again = new Response(r.body, {"status": r.status, "statusText": r.statusText, "headers": r.headers});
        return {"status": again.status, "type": again.headers.get("content-type"), "data": await again.json()};
    },
    // a stream as the body of a request
    "fetch with a stream body": async (url) => {
        const r = await error(() => fetch(url, {"method": "POST", "body": stream(), "duplex": "half"}));
        return r.error ? {"refused": true, "message": r.message} : {"status": r.value.status};
    },
    "axios": async (url) => {
        if (!axios) {
            return "missing";
        }
        const seen = [];
        const r = await axios.get(url, {"adapter": "fetch", "maxContentLength": 1000, "validateStatus": null,
            "onDownloadProgress": (p) => seen.push(p.loaded)});
        return {"status": r.status, "data": r.data, "seen": seen.length > 0};
    },
    "axios, over its limit": async (url) => {
        if (!axios) {
            return "missing";
        }
        return (await error(() => axios.get(url, {"adapter": "fetch", "maxContentLength": 5}))).message;
    },
    "sendgrid": async (url) => {
        if (!sendgrid) {
            return "missing";
        }
        const client = new sendgrid.Client();
        client.setApiKey("SG.made-up");
        try {
            const [r, body] = await client.request({"method": "POST", "baseUrl": url, "url": "",
                "body": {"name": "made up"}});
            return {"status": r.statusCode, "body": body};
        } catch (e) {
            return {"code": e.code, "body": e.response && e.response.body};
        }
    },
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "response-test", "display_name": "Response", "short_desc": "R", "desc": "R",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-response-test://conn.example.com"},
            "rest_modifiers": {"options": {"request": opt("request")}}});
        api.registerAction({"app": "response-test", "action": "go", "display_name": "go", "short_desc": "go",
            "desc": "go", "action_code": 2, "api_function": async (obj, opts, ctx) => {
                const {run, url} = JSON.parse(ctx.conn_opts.request);
                return {"value": await cases[run](url)};
            }});
    },
};
