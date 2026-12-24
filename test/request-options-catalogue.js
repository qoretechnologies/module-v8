// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

// The options of the action and the fields of the event have values that a server gives for the token of the connection
const get = async (what, ctx, method = "GET") => {
    const res = await fetch(process.env.REQUEST_OPTIONS_URL + "/" + what, {"method": method,
        "headers": {"Authorization": "Bearer " + ctx.conn_opts.token}});
    return await res.text();
};
const desc = (name, more) => ({"display_name": name, "short_desc": name, "desc": name, ...more});
const text = (name, more) => desc(name, {"type": "string", ...more});
const allowed = (what) => async (ctx) => [desc("value", {"value": await get(what, ctx)})];

const fields = () => ({
    "choice": text("choice", {"get_allowed_values": allowed("choice")}),
    "choices": desc("choices", {"type": "list", "element_type": "string",
        "get_element_allowed_values": allowed("choices")}),
    "group": desc("group", {"type": {"type": "hash", "fields": {
        "inner": text("inner", {"get_allowed_values": allowed("inner")}),
        "start": text("start", {"default_ref_data": "start",
            // a function that also has a value without a connection
            "get_default_value": async (ctx) => ctx?.conn_opts?.token ? await get("start", ctx) : "no connection"}),
    }}}),
    "rows": desc("rows", {"type": "list", "element_type": {"type": "hash", "fields": {
        "cell": text("cell", {"get_allowed_values": allowed("cell")}),
    }}}),
    // a value that is the same for every connection
    "fixed": text("fixed", {"allowed_values": [desc("value", {"value": "fixed"})]}),
});
// the option that others can depend on; it adds none
const kind = () => text("kind", {"get_dependent_options": async () => ({})});
// a description of a field whose name has the token of the connection
const named = (what) => async (ctx) => ({[await get(what, ctx)]: text("named")});

exports.actionsCatalogue = {
    registerAppActions: (api) => {
        api.registerApp({"name": "request-options", "display_name": "request options", "short_desc": "test",
            "desc": "test", "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "t.svg",
            "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": process.env.REQUEST_OPTIONS_REST_URL, "oauth2_grant_type": "none"},
            "get_table_list": async () => ["items"],
            "get_record_type": async (ctx) => await named("record-types")(ctx),
            "search_records": async () => async () => undefined});
        const base = {"app": "request-options", "display_name": "test", "short_desc": "test", "desc": "test"};
        const action = {...base, "action_code": 2,
            "api_function": async (obj, opts, ctx) => await get("call", ctx, obj.other)};
        const event = {...base, "action_code": 1, "event_function": async () => {}};
        api.registerAction({...action, "action": "act",
            "options": {"kind": kind(), "other": text("other"), ...fields(),
                "rest": text("rest", {"rest_get_allowed_values": {"method": "GET", "path": "/rest",
                    "values": "body.id"}})}});
        // the added option depends on an option that the action always has
        api.registerAction({...action, "action": "adds", "options": {"other": text("other"), "kind": text("kind", {
            "get_dependent_options": async () => ({"added": text("added", {"depends_on": ["other"]})}),
        })}});
        // types and options that the server gives
        api.registerAction({...action, "action": "types", "options": {"kind": kind(), "other": text("other")},
            "get_dynamic_request_type": async (ctx) => ({"type": "hash", "fields": await named("types")(ctx)}),
            "get_dynamic_response_type": async (ctx) => ({"type": "hash",
                "fields": await named("response-types")(ctx)})});
        api.registerAction({...action, "action": "part-types", "options": {"part": desc("part", {"type": "hash",
            "get_dynamic_type": async (ctx) => ({"type": "hash", "fields": await named("part-types")(ctx)})})}});
        api.registerAction({...event, "action": "event-types", "options": {"kind": kind(), "other": text("other")},
            "event_info": {"desc": "test", "type": {"type": "hash", "fields": {"id": text("id")}}},
            "get_dynamic_type": async (ctx) => ({"type": "hash", "fields": await named("event-types")(ctx)})});
        api.registerAction({...event, "action": "event-options", "options": {"other": text("other"),
            "kind": text("kind", {"get_dependent_options": named("event-options")})},
            "event_info": {"desc": "test", "type": {"type": "hash", "fields": {"id": text("id")}}}});
        api.registerAction({...event, "action": "event",
            "options": {"kind": kind(), "other": text("other")},
            "event_info": {"desc": "test", "type": {"type": "hash", "fields": fields()}}});

        // an app whose actions have the types of a schema, which the process keeps
        api.registerApp({"name": "request-options-schema", "display_name": "request options schema",
            "short_desc": "test", "desc": "test", "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "t.svg",
            "logo_mime_type": "image/svg+xml", "openapi": process.env.REQUEST_OPTIONS_SCHEMA,
            "rest": {"data": "json", "url": "https://default.invalid", "oauth2_grant_type": "none"}});
        const schema = {...base, "app": "request-options-schema", "action_code": 2};
        api.registerAction({...schema, "action": "field", "openapi_path": "/ids/POST", "override_options": {"kind": kind(),
            "id": {"get_allowed_values": allowed("id")}}});
        api.registerAction({...schema, "action": "inner-field", "openapi_path": "/items/POST",
            "override_options": {"kind": kind(), "group.inner": {"get_allowed_values": allowed("inner")}}});
    },
};
