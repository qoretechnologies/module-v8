// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of webhook-registration.qtest: a trigger with a webhook, whose service is the test's server on the loopback
// address; SERVICE is replaced by its address

const o = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});

// ctx: the context of the call: the service gets the token of its connection
const send = async (ctx, method, path, body) => {
    const r = await fetch("SERVICE" + path, {method, body: body && JSON.stringify(body),
        headers: {"Content-Type": "application/json", "X-Token": ctx.conn_opts?.token ?? "none"}});
    if (!r.ok) {
        // the text can have the address and the token of the request
        const { error } = await r.json();
        throw new Error("the service answered with status " + r.status + (error ? ": " + error : ""));
    }
    return await r.json();
};

// calls a function of the test in this program
globalThis.callBack = (f) => f();

exports.actionsCatalogue = {
    registerAppActions: (api) => {
        api.registerApp({
            "name": "webhook-reg", "display_name": "A", "short_desc": "A", "desc": "A", "groups": ["Other"],
            "logo": "PHN2Zy8+", "logo_file_name": "t.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-webhook-reg://conn.example.com", "oauth2_grant_type": "none"},
        });
        // the second one is for a service that keeps one webhook for an account
        // the third one can find a webhook at the service by its address
        const webhook_find = async (ctx, url) => {
            const found = (await send(ctx, "GET", "/hooks")).filter((hook) => hook.url === url);
            return found.length === 1 ? {id: found[0].id} : undefined;
        };
        const kinds = [["hook", {}], ["single", {"webhook_single": true}], ["find", {webhook_find}]];
        for (const [action, more] of kinds) api.registerAction({
            "app": "webhook-reg", action, "display_name": action, "short_desc": action, "desc": action,
            "action_code": 1,
            "options": {"name": o("name")},
            ...more,
            "event_info": {"desc": action, "type": {"type": "hash", "fields": {"id": o("id")}}},
            "webhook_method": "POST",
            "webhook_register": async (ctx, url) => await send(ctx, "POST", "/hooks", {url}),
            "webhook_deregister": async (ctx, url, reginfo) => { await send(ctx, "DELETE", "/hooks/" + reginfo.id); },
        });
        // gives one event, whose observer runs in the program of this function
        api.registerAction({
            "app": "webhook-reg", "action": "events", "display_name": "e", "short_desc": "e", "desc": "e",
            "action_code": 1,
            "event_info": {"desc": "e", "type": {"type": "hash", "fields": {"id": o("id")}}},
            "event_function": async (ctx, update, should_stop) => {
                update({"id": "first"});
                while (!should_stop()) {
                    await new Promise((resolve) => setTimeout(resolve, 10));
                }
            },
        });
    },
};
