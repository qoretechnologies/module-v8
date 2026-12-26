// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

// An app whose dynamic types have functions in fields of fields.  Each value names its function, the connection and
// the option that the function was called with, and how often it was called for this type
const desc = (name, more) => ({"display_name": name, "short_desc": name, "desc": name, ...more});
const caller = (what) => {
    let calls = 0;
    return (ctx) => [what, ctx?.conn_opts?.token ?? "no token", ctx?.opts?.other ?? "no option", ++calls].join("-");
};
const choices = (what) => {
    const value = caller(what);
    return async (ctx) => [desc("value", {"value": value(ctx)})];
};
const start = () => {
    const value = caller("start");
    return async (ctx) => value(ctx);
};
// a field with each kind of function, and one with none
const functions = () => ({
    "allowed": desc("allowed", {"type": "string", "get_allowed_values": choices("allowed")}),
    "elements": desc("elements", {"type": "list", "element_type": "string",
        "get_element_allowed_values": choices("elements")}),
    "start": desc("start", {"type": "string", "get_default_value": start()}),
    "plain": desc("plain", {"type": "string", "default_value": "plain"}),
});
// the ways to describe a field that has fields of its own
const forms = {
    "hash": (fields) => ({"type": {"type": "hash", "fields": fields}}),
    "map": (fields) => ({"type": fields}),
    "list": (fields) => ({"type": "list", "element_type": {"type": "hash", "fields": fields}}),
    "list-type": (fields) => ({"type": {"type": "list", "element_type": {"type": "hash", "fields": fields}}}),
};
// the last fields have the given depth: 1 is the type itself
const nested = (form, depth, name) => depth === 1 ? functions()
    : {...functions(), [name]: desc(name, forms[form](nested(form, depth - 1, name)))};

exports.actionsCatalogue = {
    registerAppActions: (api) => {
        api.registerApp({"name": "nested-types", "display_name": "nested types", "short_desc": "test", "desc": "test",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "t.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "https://127.0.0.1:1", "oauth2_grant_type": "none"}});
        const register = (action, fields) => api.registerAction({"app": "nested-types", "action": action,
            ...desc(action), "action_code": 2, "api_function": async () => ({}), "options": {
                "other": desc("other", {"type": "string"}),
                "data": desc("data", {"type": "hash",
                    "get_dynamic_type": async () => ({"type": "hash", "fields": fields()})}),
            }});
        for (const form of Object.keys(forms)) {
            for (const depth of [1, 2, 3]) {
                register(form + "-" + depth, () => nested(form, depth, "part"));
            }
        }
        // fields with the names of the keys of a type description
        for (const name of ["type", "fields", "element_type"]) {
            register("named-" + name, () => nested("hash", 2, name));
        }
        // a function that fails, in the type itself and in a field of a field
        const failing = () => ({"boom": desc("boom", {"type": "string", "get_allowed_values": async () => {
            throw new Error("the function failed");
        }})});
        register("failing-1", failing);
        register("failing-2", () => ({"part": desc("part", forms.hash(failing()))}));
    },
};
