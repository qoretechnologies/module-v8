// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The requests of tenant-request-urls.qtest: the test runs them in a tenant's program and in an unrestricted program,
// where they are Node.js's own, and compares what the server gets; the server answers with the request's target
(() => {
    const viaFetch = async (url, opts) => (await fetch(url, opts)).text();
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

    const Limit = 65536;
    // the client takes no response head of more than 65536 bytes
    const LongLocation = 65000;
    const fill = (s, n, c) => s + (c || "a").repeat(n - s.length);
    const size = (p) => p.then((text) => text.length, (e) => e.code + ": " + e.message);

    // o is the server's origin; other is another server, which no request goes to
    const rows = (o, other) => {
        const url = (s) => () => viaFetch(o + s);
        const http = (s) => () => viaHttp(o + s);
        const path = (p) => () => viaHttp({"hostname": "127.0.0.1", "port": Number(o.split(":")[2]), "path": p});
        const hop = (l, status) => () => viaFetch(o + "/hop/" + (status || 302) + "/" + Buffer.from(l).toString("hex"));
        const port = Number(o.split(":")[2]);
        const options = (opts) => () => viaHttp({"hostname": "127.0.0.1", "port": port, "path": "/x", ...opts});
        const otherHost = (other || "").slice(7);
        const otherPort = otherHost.split(":")[1];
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
                "http URL and path": () => viaHttp(o + "/one?a=1", {"path": "/two%2F?b=c"}),
                "http URL and port": () => viaHttp("http://127.0.0.1:1/x%2F?a=%40", {"port": port, "method": "GET"}),
                "http URL and an empty path": () => viaHttp(o + "/one?a=1", {"path": "", "host": "ignored.invalid"}),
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
                // Node.js leaves out the text from the "#" on: another resource than the one that the app names
                "number sign": url("/orders/order#1"),
                "number sign, a query after it": url("/orders/order#1?updateMask.fieldPaths=a&b=c"),
                "number sign, before and in the query": url("/order#1?a=b#c?d"),
                "number sign, several": url("/a#b#c##"),
                "number sign, in the query": url("/x?a=1#b%20c"),
                "number sign, encoded already": url("/order%231?a=%23"),
                "number sign, encoded and raw": url("/order%231#2"),
                "number sign, after the host": url("#x"),
                "number sign, after the host, a query": url("#x?a=b"),
                "number sign, a slash after it": url("/a#b/c"),
                "number sign, an authority after it": url("/a#@" + otherHost + "/x"),
                "at sign in the path": url("/users/a:b@" + otherHost + "/x"),
                "at sign in the query": url("?q=a:b@" + otherHost + "/x"),
                "http at sign in the path": http("/users/a:b@" + otherHost + "/x"),
                "number sign, other characters after it": url("/a#b c\u00e9[1]\"<>`{|}%zz"),
                "number sign, CR LF after it": url("/a# HTTP/1.1\r\nX-Injected: 1"),
                "semicolon": url("/a;b/c;d=1?e;f"),
                "http number sign": http("/orders/order#1?a=b"),
                "http get number sign": () => new Promise((resolve, reject) => {
                    require("http").get(o + "/order#1", (res) => {
                        let text = "";
                        res.on("data", (d) => { text += d; });
                        res.on("end", () => resolve(text));
                    }).on("error", reject);
                }),
                "http URL object with a number sign": () => viaHttp(new URL(o + "/order#1")),
                "Request object with a number sign": () => viaFetch(new Request(o + "/order#1")),
                "http options, number sign": path("/order#1?a=#b"),
                // a base address that ends with a fragment, with a path after it
                "base with a fragment": () => viaFetch(o + "/base#part" + "/items/1"),
                "redirect fragment": hop("/end?a=1#part"),
                "redirect fragment, relative": hop("end#part?b=2"),
                "redirect fragment, absolute": hop(o + "/end#part"),
                "redirect fragment, first URL with a number sign": () => viaFetch(o + "/hop/302/"
                    + Buffer.from("/end#part").toString("hex") + "#first"),
                "redirect encoded number sign": hop("/order%231?a=%23"),
                "http options, brackets": path("/x[1]?a[b]=\"<{|}>\"^`\\#c%"),
                "http options, Latin-1 and DEL": path("/\u00e9\x7f"),
                "redirect brackets": hop("/[a]?b[c]={d}"),
                // Node.js sends these paths without a slash before them; they never continue the host or the port
                "http options, a query": path("?a=1"),
                "http options, an authority": path("@" + otherHost + "/x"),
                "http options, a domain": path(".example.com/x"),
                "http options, a digit": path("1/x"),
                "http options, a colon": path(":1/x"),
                // an option without a value leaves that part of the URL; Node.js takes the default instead (port 80)
                "http URL and undefined options": () => viaHttp(o + "/one?a=1", {"path": undefined, "port": undefined,
                    "hostname": undefined, "host": undefined, "protocol": undefined}),
                "http URL and an authority": () => viaHttp(o + "/one", {"path": "@" + otherHost + "/x"}),
            },
            // each gives the length of the target that arrived, or the error's code and message
            "long": {
                "fetch, at the limit": () => size(viaFetch(fill(o + "/x?", Limit))),
                "fetch, above it": () => size(viaFetch(fill(o + "/x?", Limit + 1))),
                "http URL, at the limit": () => size(viaHttp(fill(o + "/x?", Limit))),
                "http URL, above it": () => size(viaHttp(fill(o + "/x?", Limit + 1))),
                "http options, at the limit": () => size(path(fill("/x?", Limit - o.length))()),
                "http options, above it": () => size(path(fill("/x?", Limit - o.length + 1))()),
                "http options, encoded": () => size(path(fill("/x?", Limit - o.length, "|"))()),
                "http options, encoded, two octets": () => size(path(fill("/x?", Limit - o.length, "\u00e9"))()),
                "ten redirects": () => size(viaFetch(o + "/hops/10/" + LongLocation)),
                // the Location is shorter than the limit, the URL that it stands for is not
                "redirect above it": () => size(viaFetch(fill(o + "/relative/" + LongLocation + "/", 1000) + "/x")),
                "data URL": () => size(viaFetch("data:text/plain;base64,YQ==")),
                "data URL, above it": () => size(viaFetch(fill("data:text/plain;base64,", Limit + 1))),
            },
            // the server answers after the time limit of the call
            "late": {
                "redirect": url("/late"),
            },
            // the body of the request is a stream without an end: one that waits, and one that gives nothing
            "waiting": {
                "stream": () => viaFetch(o + "/x", {"method": "POST", "body": new (require("stream").PassThrough)()}),
            },
            "empty": {
                "stream": () => viaFetch(o + "/x", {"method": "POST",
                    "body": (async function* () { for (;;) { yield ""; } })()}),
            },
            // the first one arrives
            "headers": {
                "a value": () => viaHttp({"hostname": "127.0.0.1", "port": port, "path": "/x",
                    "headers": {"X-Injected": "1"}}),
                "a line end in a value": () => viaHttp({"hostname": "127.0.0.1", "port": port, "path": "/x",
                    "headers": {"X-A": "1\r\nX-Injected: 1"}}),
            },
            // no request is made, except the first one of a redirect
            "refused": {
                "no scheme": () => viaFetch(otherHost + "/x"),
                "no scheme, no path": () => viaFetch(otherHost),
                "no scheme, no port": () => viaFetch("localhost/x"),
                "no scheme, a name": () => viaFetch("localhost:" + otherPort + "/x"),
                "no scheme, user information": () => viaFetch("127.0.0.1:80@" + otherHost + "/x"),
                "no scheme, slashes": () => viaFetch("//" + otherHost + "/x"),
                // user information in several forms
                ...Object.fromEntries(["@", ":@", ":x@", "a:b@", "a:b%40c@", ".b:x@y@", "%40", ":x%40"].flatMap((text) => [
                    ["user information " + text, () => viaFetch(o + text + otherHost + "/x",
                        {"headers": {"Authorization": "Bearer made-up"}})],
                    ["http user information " + text, () => viaHttp(o + text + otherHost + "/x")],
                    ["http user information and path " + text, () => viaHttp(o + text + otherHost + "/x", {"path": "/y"})],
                ])),
                "user information": () => viaFetch("http://a:b@" + otherHost + "/x"),
                "user information, a user only": () => viaFetch("http://a@" + otherHost + "/x"),
                "user information, encoded": () => viaFetch("http://a%3Ab%40" + otherHost + "/x"),
                "http user information": () => viaHttp("http://a:b@" + otherHost + "/x"),
                "http user information and path": () => viaHttp("http://a:b%40c@" + otherHost + "/x", {"path": "/y"}),
                "another scheme": () => viaFetch("ftp://" + otherHost + "/x"),
                "http no scheme": () => viaHttp(otherHost + "/x"),
                "http options, a number as the host": options({"hostname": otherPort, "port": undefined}),
                "http options, the host with a path": options({"hostname": otherHost + "/x?"}),
                "http options, the host with a path only": options({"hostname": otherHost + "/x"}),
                "http options, a slash as the host": options({"hostname": "/", "port": otherPort}),
                "http options, the host with CR LF": options({"hostname": "127.0.0.1\r\nX-Injected: 1",
                    "port": otherPort}),
                // a URL parser removes a line end without an error
                "http options, the host with a line end": options({"hostname": "127.0.0.1\n", "port": otherPort}),
                "http options, the host with a space": options({"hostname": "127.0.0.1 ", "port": otherPort}),
                "http options, the host with NUL": options({"hostname": "127.0.0.1\0", "port": otherPort}),
                "http options, the host with a query": options({"host": otherHost + "?", "hostname": undefined}),
                "http options, the host with a fragment": options({"hostname": otherHost + "#"}),
                "http options, the host with a backslash": options({"hostname": otherHost + "\\"}),
                "http options, the host with user information": options({"hostname": "a:b@127.0.0.1", "port": otherPort}),
                "http options, the port with a host": options({"port": "1@" + otherHost}),
                "http options, the protocol with a host": options({"protocol": other + "/?"}),
                "http options, a socket": options({"hostname": "socket=127.0.0.1", "port": otherPort}),
                "redirect a number": hop("http://" + otherPort + "/x"),
                "redirect a number, no scheme": hop("//" + otherPort + "/x"),
                "redirect a number and a port": hop("http://" + otherPort + ":" + otherPort + "/x"),
                "redirect a socket": hop("http://socket=127.0.0.1:" + otherPort + "/x"),
                "redirect a socket, IPv6": hop("http://socket=[::1]:" + otherPort + "/x"),
                "redirect two parts": hop("http://127.1:" + otherPort + "/x"),
                "redirect octal": hop("http://0177.0.0.1:" + otherPort + "/x"),
                "redirect encoded host": hop("http://%31%32%37.0.0.1:" + otherPort + "/x"),
                "redirect two hosts": hop("http://127.0.0.1:80,127.0.0.1:" + otherPort + "/x"),
            },
        };
    };
    const run = async (o, kind, other) => {
        const r = {};
        for (const [k, f] of Object.entries(rows(o, other)[kind])) {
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
                    "rest_modifiers": {"options": {"origin": opt("origin"), "kind": opt("kind"), "other": opt("other")}}});
                api.registerAction({"app": "request-urls-test", "action": "go", "display_name": "go", "short_desc": "go",
                    "desc": "go", "action_code": 2, "api_function": async (obj, opts, ctx) => (
                        {"json": await run(ctx.conn_opts.origin, ctx.conn_opts.kind, ctx.conn_opts.other)})});
            },
        };
    }
})();
