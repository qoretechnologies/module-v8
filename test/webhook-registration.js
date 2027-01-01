// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of webhook-registration.qtest: a trigger with a webhook, whose service is the test's server on the loopback
// address; SERVICE is replaced by its address

const o = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});

const send = async (method, path, body) => {
    const r = await fetch("SERVICE" + path, {method, body: body && JSON.stringify(body),
        headers: {"Content-Type": "application/json"}});
    if (!r.ok) {
        throw new Error("the service answered with status " + r.status);
    }
    return await r.json();
};

exports.actionsCatalogue = {
    registerAppActions: (api) => {
        api.registerApp({
            "name": "webhook-reg", "display_name": "A", "short_desc": "A", "desc": "A", "groups": ["Other"],
            "logo": "PHN2Zy8+", "logo_file_name": "t.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-webhook-reg://conn.example.com", "oauth2_grant_type": "none"},
        });
        api.registerAction({
            "app": "webhook-reg", "action": "hook", "display_name": "hook", "short_desc": "hook", "desc": "hook",
            "action_code": 1,
            "options": {"name": o("name")},
            "event_info": {"desc": "hook", "type": {"type": "hash", "fields": {"id": o("id")}}},
            "webhook_method": "POST",
            "webhook_register": async (ctx, url) => await send("POST", "/hooks", {url}),
            "webhook_deregister": async (ctx, url, reginfo) => { await send("DELETE", "/hooks/" + reginfo.id); },
        });
    },
};
