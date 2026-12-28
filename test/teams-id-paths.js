// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The requests of teams-id-paths.qtest: paths with a Teams chat or channel ID ("19:abc@thread.tacv2"), run in a
// tenant's program and in an unrestricted program; the server answers with what it got
(() => {
    const CH = "/v1.0/teams/11-22/channels/19:abc@thread.tacv2/messages";
    const CHAT = "/v1.0/chats/19:abc@thread.v2/messages";
    const CH40 = CH.replace("@", "%40");
    const CHAT40 = CHAT.replace("@", "%40");
    const BODY = JSON.stringify({"body": {"content": "hi"}});
    const hex = (s) => Buffer.from(s).toString("hex");
    const viaFetch = async (url, opts) => (await fetch(url, opts)).text();
    const viaHttp = (url, method, body) => new Promise((resolve, reject) => {
        const r = require("http").request(url, {"method": method || "GET",
            "headers": body ? {"Content-Type": "application/json", "Content-Length": Buffer.byteLength(body)} : {}},
            (res) => {
                let text = "";
                res.on("data", (d) => { text += d; });
                res.on("end", () => resolve(text));
            });
        r.on("error", reject);
        if (body) {
            r.write(body);
        }
        r.end();
    });
    const post = {"method": "POST", "headers": {"Content-Type": "application/json"}, "body": BODY};
    // loaded with the program: a tenant's program loads no file once it is sealed
    let graphClient = null;
    try {
        graphClient = require("@microsoft/microsoft-graph-client");
    } catch (e) {
        graphClient = {"Client": {"initWithMiddleware": () => { throw new Error("no client: " + e.message); }}};
    }
    // as the catalogue's Teams actions make their client (send-chat-message.ts, send-channel-message.ts)
    // the catalogue's own actions, when the test names a built catalogue: loaded with the program in a tenant's
    // program (globalThis.teamsCatalogueDist is set before this script), or when an unrestricted program runs them
    let teamsActions = null;
    const loadTeamsActions = (req) => {
        teamsActions = {
            "chat": req("/apps/teams/actions/send-chat-message.js").default,
            "channel": req("/apps/teams/actions/send-channel-message.js").default,
        };
    };
    if (globalThis.teamsCatalogueDist) {
        try {
            loadTeamsActions((f) => require(globalThis.teamsCatalogueDist + f));
        } catch (e) {
            teamsActions = {"error": e.message};
        }
    }
    const catalogueRows = (o) => {
        const ctx = {"conn_opts": {"token": "token"}};
        const act = (name) => {
            if (!teamsActions || teamsActions.error) {
                throw new Error("the catalogue's actions are not loaded: " + (teamsActions ? teamsActions.error : "none"));
            }
            return teamsActions[name];
        };
        return {
            "catalogue send-chat-message": viaStandIn(o, () => act("chat").api_function({"chatId": chatId,
                "message": "hi"}, {}, ctx)),
            "catalogue send-channel-message": viaStandIn(o, () => act("channel").api_function({"teamId": teamId,
                "channelId": channelId, "message": "hi"}, {}, ctx)),
        };
    };
    // an unrestricted program loads the client from the node_modules directory that the test names
    const loadGraph = (nm) => {
        if (nm) {
            graphClient = require("module").createRequire(nm + "/")("@microsoft/microsoft-graph-client");
        }
    };
    const graph = () => graphClient.Client.initWithMiddleware({
        "authProvider": {"getAccessToken": () => Promise.resolve("token")}});
    const chatId = "19:abc@thread.v2";
    const teamId = "11-22";
    const channelId = "19:abc@thread.tacv2";
    const messageBody = {"body": {"content": "hi", "contentType": "text"}};

    const rows = (o) => ({
        // 1: fetch and node:http
        "fetch GET channel": () => viaFetch(o + CH),
        "fetch POST chat": () => viaFetch(o + CHAT, post),
        "fetch GET channel %40": () => viaFetch(o + CH40),
        "fetch POST chat %40": () => viaFetch(o + CHAT40, post),
        "http GET channel": () => viaHttp(o + CH),
        "http POST chat": () => viaHttp(o + CHAT, "POST", BODY),
        "http GET channel %40": () => viaHttp(o + CH40),
        "http POST chat %40": () => viaHttp(o + CHAT40, "POST", BODY),
        // 2: redirects to and from such paths
        "redirect to channel, relative": () => viaFetch(o + "/hop/302/" + hex(CH)),
        "redirect to channel, complete": () => viaFetch(o + "/hop/302/" + hex(o + CH)),
        "redirect to chat %40, complete": () => viaFetch(o + "/hop/302/" + hex(o + CHAT40)),
        "redirect 307 to chat with a body, complete": () => viaFetch(o + "/hop/307/" + hex(o + CHAT), post),
        "redirect from channel, relative": () => viaFetch(o + CH + "?hop=" + hex("/done")),
        "redirect from channel, relative to its directory": () => viaFetch(o + CH + "?hop=" + hex("replies?x=1")),
        "redirect from channel, complete": () => viaFetch(o + CH + "?hop=" + hex(o + "/done")),
        "redirect from chat to channel, complete": () => viaFetch(o + CHAT + "?hop=" + hex(o + CH)),
        // 3: a complete pagination address of that form
        "nextLink with fetch": async () => {
            const first = JSON.parse(await viaFetch(o + "/page1"));
            return viaFetch(first["@odata.nextLink"]);
        },
        "nextLink %40 with fetch": async () => {
            const first = JSON.parse(await viaFetch(o + "/page1?enc=1"));
            return viaFetch(first["@odata.nextLink"]);
        },
    });
    // the Microsoft Graph client takes only https addresses as complete ones: its requests go to Graph; the tenant's
    // egress policy records and refuses them, so nothing leaves the machine
    // the client calls the global fetch(): the origin of Graph is replaced by the stand-in's, the rest is unchanged
    const viaStandIn = (o, f) => async () => {
        const real = globalThis.fetch;
        globalThis.fetch = (input, init) => {
            const url = typeof input === "string" ? input : input.url;
            if (!url.startsWith("https://graph.microsoft.com/")) {
                throw new Error("not a Graph address: " + url);
            }
            return real(o + url.slice("https://graph.microsoft.com".length),
                typeof input === "string" ? init : {"method": input.method, "headers": input.headers,
                    "body": input.body, ...init});
        };
        try {
            return await f();
        } finally {
            globalThis.fetch = real;
        }
    };
    const graphRows = (o) => ({
        "stand-in graph GET channel, nextLink": viaStandIn(o, () => graph().api("https://graph.microsoft.com" + CH
            + "?$skiptoken=2").get()),
        "stand-in graph GET channel %40, nextLink": viaStandIn(o, () => graph().api("https://graph.microsoft.com"
            + CH40 + "?$skiptoken=2").get()),
        // the calls of send-chat-message.ts:101 and send-channel-message.ts:111
        "stand-in graph POST chat, path": viaStandIn(o, () => graph().api(`/chats/${chatId}/messages`).post(messageBody)),
        "stand-in graph POST channel message, path": viaStandIn(o, () => graph()
            .api(`/teams/${teamId}/channels/${channelId}/messages`).post(messageBody)),
        "graph GET channel, nextLink": () => graph().api("https://graph.microsoft.com" + CH + "?$skiptoken=2").get(),
        "graph GET channel %40, nextLink": () => graph().api("https://graph.microsoft.com" + CH40 + "?$skiptoken=2")
            .get(),
        "graph POST chat, path": () => graph().api(`/chats/${chatId}/messages`).post(messageBody),
        "graph POST channel message, path": () => graph().api(`/teams/${teamId}/channels/${channelId}/messages`)
            .post(messageBody),
    });
    const run = async (o, kind) => {
        const r = {};
        const all = kind == "catalogue" ? catalogueRows(o)
            : kind == "graph" || kind == "graph-stand-in" ? graphRows(o) : rows(o);
        for (const [k, f] of Object.entries(all)) {
            if (kind == "graph-stand-in" && !k.startsWith("stand-in ")) {
                continue;
            }
            try {
                const v = await f();
                r[k] = typeof v === "string" ? v : JSON.stringify(v);
            } catch (e) {
                r[k] = "error " + (e.code || e.name) + ": " + String(e.message).slice(0, 300);
            }
        }
        return JSON.stringify(r);
    };
    globalThis.runTeamsIdPaths = (o, kind, nm, dist) => new Promise((resolve) => {
        setImmediate(() => {
            loadGraph(nm);
            if (dist) {
                const req = require("module").createRequire(dist + "/index.js");
                loadTeamsActions((f) => req("." + f));
            }
            resolve(run(o, kind));
        });
    });

    if (typeof exports === "object") {
        const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});
        exports.actionsCatalogue = {
            registerAppActions: function(api) {
                api.registerApp({"name": "teams-id-test", "display_name": "T", "short_desc": "T", "desc": "T",
                    "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg",
                    "logo_mime_type": "image/svg+xml",
                    "rest": {"data": "json", "url": globalThis.teamsIdRestUrl ?? "tsrest-teams-id-test://conn.example.com"},
                    "rest_modifiers": {"options": {"origin": opt("origin"), "kind": opt("kind")}}});
                api.registerAction({"app": "teams-id-test", "action": "go", "display_name": "go", "short_desc": "go",
                    "desc": "go", "action_code": 2, "api_function": async (obj, opts, ctx) => (
                        {"json": await run(ctx.conn_opts.origin, ctx.conn_opts.kind)})});
            },
        };
    }
})();
