// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of tenant-override-options.qtest: actions with a REST schema whose "override_options" have functions
const opt = (name, more) => ({"display_name": name, "short_desc": name, "desc": name, ...more});
const value = (v) => ({"display_name": v, "value": v});
// a request to the test server with the token of the call's connection; the answer has the token
const get = async (ctx, path) => {
    const r = await fetch(ctx.conn_opts.addr + path, {"headers": {"Authorization": "Bearer " + ctx.conn_opts.token}});
    if (r.status !== 200) { throw new Error("HTTP " + r.status); }
    return await r.text();
};
const values = (path) => async (ctx) => [value(await get(ctx, path))];

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "over-test", "display_name": "Over", "short_desc": "Over", "desc": "Over", "groups": ["Other"],
            "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "openapi": __dirname + "/tenant-override-options-schema.json",
            "rest": {"data": "json", "url": "tsrest-over-test://conn.example.com"},
            "rest_modifiers": {"options": {"addr": opt("addr", {"type": "string"})}}});
        const action = (name, override) => api.registerAction({"app": "over-test", "action": name, "display_name": name,
            "short_desc": name, "desc": name, "action_code": 2, "openapi_path": "/" + name + "/POST", "override_options": override});
        // "bad" is the function under test, "folder" is an option of the schema, "extra" is added by the app
        const pair = (name, bad, more) => action(name, {
            "folder": opt("folder", {"get_allowed_values": bad, ...more}),
            "extra": opt("extra", {"type": "string", "get_allowed_values": values("/extra")}),
        });
        action("all", {
            "folder": opt("folder", {"get_allowed_values": values("/folder")}),
            "words": opt("words", {"get_element_allowed_values": async (c) => [await get(c, "/word"), "second"]}),
            "extra": opt("extra", {"type": "string", "get_allowed_values": async (c) => [value("for-" + c.opts.name)]}),
            "initial": opt("initial", {"type": "string", "get_default_value": async (c) => await get(c, "/default")}),
            "shape": opt("shape", {"type": "hash", "get_dynamic_type": async (c) => ({"type": "hash", "fields": {
                "found": opt("found", {"type": "string", "short_desc": await get(c, "/type")})}})}),
            "more": opt("more", {"type": "string", "get_dependent_options": async (c) => {
                await get(c, "/depends");
                return {"nested": opt("nested", {"type": "string", "required": true,
                    "get_allowed_values": values("/nested")})};
            }}),
        });
        // a definition of a type that several fields use, and one that also refers to itself
        for (const name of ["shared", "cyclic"]) {
            const type = {"type": "hash", "fields": {
                "code": opt("code", {"type": "string", "get_allowed_values": values("/code")})}};
            if (name === "cyclic") {
                type.fields.self = opt("self", {type});
            }
            api.registerAction({"app": "over-test", "action": name, "display_name": name, "short_desc": name, "desc": name,
                "action_code": 2, "openapi_path": "/all/POST", "override_options": {
                    "one": opt("one", {type}),
                    "list": opt("list", {"type": "list", "element_type": type}),
                    "both": opt("both", {"type": {"type": "hash", "fields": {
                        "x": opt("x", {type}), "y": opt("y", {type})}}}),
                }});
        }
        pair("throws", async () => { throw new Error("override-boom"); });
        pair("denied", async () => { const r = await fetch("http://10.1.2.3/"); return [value(String(r.status))]; });
        pair("never", async () => await new Promise(() => {}));
        pair("busy", async () => { for (;;) {} });
        pair("slow", async () => await new Promise(() => {}), {"io_timeout_secs": 1});
        pair("where", async (c) => [value(Object.keys(c.conn_opts).sort().join() + "/" + c.conn_opts.token)]);
    },
};
