// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The requests of tenant-request-urls.qtest: the test runs them in a tenant's program and in an unrestricted program,
// where they are Node.js's own, and compares what the server gets; the server answers with the request's target
(() => {
    const viaFetch = async (url) => (await fetch(url)).text();
    const viaHttp = (...args) => new Promise((resolve, reject) => {
        const r = require("http").request(...args, (res) => {
            let text = "";
            res.on("data", (d) => { text += d; });
            res.on("end", () => resolve(text));
        });
        r.on("error", reject);
        r.end();
    });
    const Value = "a@b c/d#e&f+g=h%i?\u00fc\u20ac:,$'()*!~";

    const rows = (o) => {
        const url = (s) => () => viaFetch(o + s);
        const http = (s) => () => viaHttp(o + s);
        const path = (p) => () => viaHttp({"hostname": "127.0.0.1", "port": Number(o.split(":")[2]), "path": p});
        const hop = (l, status) => () => viaFetch(o + "/hop/" + (status || 302) + "/" + Buffer.from(l).toString("hex"));
        const param = () => {
            const u = new URL(o + "/x");
            u.searchParams.set("q", Value);
            return viaFetch(u);
        };
        return {
            // as Node.js sends them
            "same": {
                "encoded query": url("/x?q=a%40b%20c%2B"),
                "encoded path": url("/dir%2Fmy%20file%23.txt"),
                "encoded lower case": url("/%c3%bc?x=%e2%82%ac"),
                "plus": url("/x?q=a+b"),
                "raw space": url("/a b?c d"),
                "raw non-ASCII": url("/\u00fc?\u00e9=\u20ac"),
                "raw quotes": url("/a\"b'c?q=name = 'a \"b\"'"),
                "raw <>": url("/<a>?<b>"),
                "at and colon": url("/x?t=12:30&m=mailto:me@x.org"),
                "authority in the path": url("/u@h:1/x?z=http://a:b@c/"),
                "no path": url(""),
                "only a query": url("?q=1"),
                "fragment": url("/x?a=1#b%20c"),
                "slashes": url("//a//b"),
                "dot segments": url("/a/../b/./c"),
                "encoded dot segments": url("/a/%2e%2E/b/%2e/c"),
                "backslash": url("/a\\..\\b"),
                "encoded backslash": url("/a%5c..%5Cb"),
                "above the root": url("/../../x"),
                "encodeURIComponent path": url("/x/" + encodeURIComponent(Value)),
                "encodeURIComponent query": url("/x?q=" + encodeURIComponent(Value)),
                "URLSearchParams": url("/x?" + new URLSearchParams({"q": Value, "k[]": "1"})),
                "URL object": param,
                "Request object": () => viaFetch(new Request(o + "/a b%20c")),
                "signed": url("/b/my%20file%2B1.txt?X-Amz-Credential=AK%2F20260101%2Fus-east-1%2Fs3%2Faws4_request"
                    + "&X-Amz-SignedHeaders=host&response-content-disposition=attachment%3B%20filename%3D%22a%20b%22"),
                "http encoded": http("/a%2Fb c?q=a%40b%20c+d"),
                "http non-ASCII": http("/\u00fc?q=\u00e9"),
                "http options": path("/a%2Fb/../c?q=a%40b+c'"),
                "http options, no path": path(undefined),
                "http options, space": path("/a b"),
                "http options, CR LF": path("/a\r\nX-Injected: 1"),
                "http options, LF": path("/a\nb"),
                "http options, NUL": path("/a\0b"),
                "http options, above Latin-1": path("/a\u010d\u010aX-Injected: 1"),
                "CR LF": url("/a HTTP/1.1\r\nX-Injected: 1\r\n\r\nGET /second"),
                "CR LF in the query": url("/a?b=\r\nX-Injected: 1"),
                "NUL": url("/a\0b?c=\0d"),
                "control characters": url("/a\x0b\x7fb?\x01\x1f\x7f"),
                "http CR LF": http("/a HTTP/1.1\r\nX-Injected: 1"),
                "redirect encoded": hop("/a%2Fb%20c?s=x%2By%3D"),
                "redirect encoded 307": hop("/a%2Fb%20c?s=x%2By%3D", 307),
                "redirect absolute": hop(o + "/a%2Fb?s=%40"),
                "redirect absolute, no path": hop(o + "?q=%26"),
                "redirect relative": hop("z?q=%26"),
                "redirect query": hop("?n=%2B"),
                "redirect space": hop("/a b?c d'e'"),
                "redirect encoded CR LF": hop("/a%0D%0AX-Injected:%201"),
                "redirect encoded dot segments": hop("/a/%2e/b/.%2E/c/%2e%2e%2e/%2e?x=/%2e%2e/"),
                "redirect at and colon": hop("/x?t=12:30&m=a%40b"),
            },
            // sent in the encoded form, where Node.js sends characters that no URI has
            "encoded": {
                // Node.js 24.12 leaves the "?" out, 24.15 sends it
                "empty query": url("/x?"),
                "brackets and braces": url("/[a]{b}|c^d`e?[a]{b}|c^d`e\\f"),
                "percent sign": url("/%zz?a=100%"),
                "http options, brackets": path("/x[1]?a[b]=\"<{|}>\"^`\\#c%"),
                "http options, Latin-1 and DEL": path("/\u00e9\x7f"),
                "redirect brackets": hop("/[a]?b[c]={d}"),
                // the bridge takes a URL with no scheme as an http URL
                "no scheme, no path": () => viaFetch(o.slice(7)),
                "no scheme": () => viaFetch(o.slice(7) + "/a%20b\r\nX-Injected: 1"),
            },
        };
    };
    const run = async (o, kind) => {
        const r = {};
        for (const [k, f] of Object.entries(rows(o)[kind])) {
            try {
                r[k] = await f();
            } catch (e) {
                r[k] = "error " + (e.code || e.name);
            }
        }
        return JSON.stringify(r);
    };
    // a callback of the event loop makes the requests: Node.js runs the ticks that they use only after such a callback
    globalThis.runRequestUrls = (o, kind) => new Promise((resolve) => { setImmediate(() => resolve(run(o, kind))); });

    if (typeof exports === "object") {
        const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});
        exports.actionsCatalogue = {
            registerAppActions: function(api) {
                api.registerApp({"name": "request-urls-test", "display_name": "URLs", "short_desc": "U", "desc": "U",
                    "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg",
                    "logo_mime_type": "image/svg+xml",
                    "rest": {"data": "json", "url": "tsrest-request-urls-test://conn.example.com"},
                    "rest_modifiers": {"options": {"origin": opt("origin"), "kind": opt("kind")}}});
                api.registerAction({"app": "request-urls-test", "action": "go", "display_name": "go", "short_desc": "go",
                    "desc": "go", "action_code": 2,
                    "api_function": async (obj, opts, ctx) => ({"json": await run(ctx.conn_opts.origin, ctx.conn_opts.kind)})});
            },
        };
    }
})();
