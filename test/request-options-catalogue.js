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
        // the functions of the added options use the context of the request that they were made for
        const held = async (ctx) => ({
            "choice": text("choice", {"get_allowed_values": async () => await allowed("held")(ctx)}),
            "more": desc("more", {"type": {"type": "hash", "fields": {
                "inner": text("inner", {"get_allowed_values": async () => await allowed("held")(ctx)}),
                "inners": desc("inners", {"type": "list", "element_type": "string",
                    "get_element_allowed_values": async () => await allowed("held")(ctx)}),
                "start": text("start", {"get_default_value": async () => await get("held-start", ctx)}),
                // the function uses the connection that it is called with
                "given": text("given", {"get_default_value": async (own) => own?.conn_opts?.token ?? "none"}),
                "typed": desc("typed", {"type": "hash", "get_dynamic_type": async () => ({"type": "hash", "fields": {
                    "name": text("name", {"default_value": await get("held-type", ctx)}),
                }})}),
            }}}),
        });
        const holding = {"options": {"kind": text("kind", {"get_dependent_options": held}), "other": text("other"),
            "choice": text("choice", {"get_allowed_values": allowed("choice")})}};
        api.registerAction({...action, ...holding, "action": "holding"});
        api.registerAction({...event, ...holding, "action": "event-holding",
            "event_info": {"desc": "test", "type": {"type": "hash", "fields": {"id": text("id")}}}});
        // a value that is not a function (a promise) is refused; the function waits for the promise's request before
        // it returns the value, as an action waits for its requests: no request is left to a later pass of the loop
        api.registerAction({...action, "action": "promise", "options": {"kind": text("kind", {
            "get_dependent_options": async (ctx) => {
                const promised = allowed("promised")(ctx);
                await promised;
                return {"choice": text("choice", {"get_allowed_values": promised})};
            },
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
        // an added option with a function that uses the context of the request that it was made for
        const extra = {"kind": text("kind", {"get_dependent_options": async (ctx) => ({
            "extra": text("extra", {"get_allowed_values": async () => await allowed("held")(ctx)}),
        })})};
        api.registerAction({...schema, "action": "added", "openapi_path": "/ids/POST",
            "override_options": {...extra, "id": {"get_allowed_values": allowed("id")}}});
        for (const name of ["added-kept", "added-value-first", "added-own"]) {
            api.registerAction({...schema, "action": name, "openapi_path": "/ids/POST", "override_options": extra});
        }
        // added options with each other kind of function
        api.registerAction({...schema, "action": "added-kinds", "openapi_path": "/ids/POST", "override_options": {
            "kind": text("kind", {"get_dependent_options": async (ctx) => ({
                "extra": text("extra", {"get_allowed_values": async () => await allowed("held")(ctx)}),
                "words": desc("words", {"type": "list", "element_type": "string",
                    "get_element_allowed_values": async () => await allowed("held-word")(ctx)}),
                "initial": text("initial", {"get_default_value": async () => await get("held-initial", ctx)}),
                "again": text("again", {"get_dependent_options": async () => ({})}),
            })}),
        }});
        // the fields of an option come from a function, and their functions use the context of the caller
        api.registerAction({...schema, "action": "part-type", "openapi_path": "/ids/POST", "override_options": {
            "part": desc("part", {"type": "hash", "get_dynamic_type": async (ctx) => ({"type": "hash", "fields": {
                "line": text("line", {"get_allowed_values": allowed("line")}),
                "step": text("step", {"depends_on": ["line"], "get_allowed_values": allowed("step")}),
            }})}),
        }});
        // the type of the added option comes from a function, and has a function in a field of a field
        const typed = {"openapi_path": "/ids/POST", "override_options": {
            "kind": text("kind", {"get_dependent_options": async (ctx) => ({
                "typed": desc("typed", {"type": "hash", "get_dynamic_type": async () => ({"type": "hash", "fields": {
                    "part": desc("part", {"type": {"type": "hash", "fields": {
                        "start": text("start", {"get_default_value": async () => await get("held-start", ctx)}),
                    }}}),
                }})}),
            })}),
        }};
        for (const name of ["added-type", "added-type-sent"]) {
            api.registerAction({...schema, ...typed, "action": name});
        }
    },
};
