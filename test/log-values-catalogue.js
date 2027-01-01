// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// A catalogue of a test app whose calls return, raise and send the options that they are given

const o = (name, type = "string") => ({"type": type, "display_name": name, "short_desc": name, "desc": name});
// an error with the data that a client adds to its errors
const failure = (obj, ctx) => Object.assign(new Error("boom"), {
    "config": {"headers": {"Authorization": "Bearer " + ctx.conn_opts.token}, "data": obj},
    "response": {"status": 401, "statusText": "Unauthorized", "headers": {}, "data": ctx.conn_opts},
});
const later = () => new Promise((resolve) => setTimeout(resolve, 1));

exports.actionsCatalogue = {
    registerAppActions: (api) => {
        api.registerApp({
            "name": "log-values", "display_name": "Log Values", "short_desc": "Log values", "desc": "Log values",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "t.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-log-values://conn.example.com", "oauth2_grant_type": "none"},
            "rest_modifiers": {"options": {"login": o("login", "hash"), "keys": o("keys", "list")}},
        });
        const functions = {
            "ok": async (obj, opts, ctx) => ({"obj": obj, "opts": ctx.conn_opts}),
            "rejects": async (obj, opts, ctx) => { await later(); throw failure(obj, ctx); },
            "throws": (obj, opts, ctx) => { throw failure(obj, ctx); },
            // a value that the promise is fulfilled with, whose conversion raises the error of a client
            "converts": async (obj, opts, ctx) => ({get answer() { throw failure(obj, ctx); }}),
        };
        for (const [name, code] of Object.entries(functions)) {
            api.registerAction({
                "app": "log-values", "action": name, "display_name": name, "short_desc": name, "desc": name,
                "action_code": 2,
                "options": {
                    "api_key": o("api_key"),
                    "nested": o("nested", "hash"),
                    "choice": {...o("choice"), "get_allowed_values": async (ctx) => [{"value": ctx.conn_opts.token,
                        "display_name": "v", "short_desc": "v", "desc": "v"}]},
                },
                "api_function": code,
            });
        }
        api.registerAction({
            "app": "log-values", "action": "dependent", "display_name": "d", "short_desc": "d", "desc": "d",
            "action_code": 2,
            "options": {"api_key": {...o("api_key"), "get_dependent_options": async (ctx) => ({"extra": {
                ...o("extra"), "desc": ctx.conn_opts.token}})}},
            "api_function": functions.ok,
        });
        // the functions return descriptions that cannot be parsed
        const invalid = {
            "type": (token) => ({...o("bad", "no-such-type"), "default_value": token,
                "allowed_values": [{"value": "made-up-choice"}]}),
            "typename": (token) => o("bad", token + " as a type"),
            "default": (token) => ({...o("bad", "int"), "default_value": token}),
            "nested": (token) => ({...o("bad", {"type": "int", "default_value": token})}),
            "element": (token) => ({...o("bad", "list"), "element_type": "int",
                "element_allowed_values": [{"value": token}]}),
            "choice": (token) => ({...o("bad", "int"), "allowed_values": [{"value": token}]}),
            "choices": (token) => ({...o("bad"), "allowed_values": [token]}),
            "choicekey": (token) => ({...o("bad"), "allowed_values": [{"desc": token}]}),
        };
        for (const [name, make] of Object.entries(invalid)) {
            // the function of a field is called without a connection
            const get = async (ctx) => ({"id": o("id"), "bad": make(ctx?.conn_opts?.token ?? "made-up-token")});
            api.registerAction({
                "app": "log-values", "action": "types-" + name, "display_name": "t", "short_desc": "t", "desc": "t",
                "action_code": 2,
                "options": {"data": {...o("data", "hash"), "get_dynamic_type": get}},
                "get_dynamic_response_type": get,
                "api_function": functions.ok,
            });
            api.registerAction({
                "app": "log-values", "action": "field-" + name, "display_name": "t", "short_desc": "t", "desc": "t",
                "action_code": 2,
                "options": {"api_key": o("api_key")},
                "response_type": {"data": {...o("data", "hash"), "get_dynamic_type": get}},
                "api_function": functions.ok,
            });
        }
        // the function of the default value waits until the test lets it go on
        api.registerAction({
            "app": "log-values", "action": "default", "display_name": "f", "short_desc": "f", "desc": "f",
            "action_code": 2,
            "options": {"api_key": o("api_key")},
            "response_type": {"id": {...o("id"), "get_default_value": async (ctx) => {
                const fs = require("fs");
                const fd = fs.openSync(process.env.LOG_VALUES_FIFO, "r");
                fs.readSync(fd, Buffer.alloc(1), 0, 1, null);
                fs.closeSync(fd);
                throw Object.assign(new Error("boom"), {"config": {"token": "made-up-default"}});
            }}},
            "api_function": functions.ok,
        });
        api.registerAction({
            "app": "log-values", "action": "event", "display_name": "event", "short_desc": "event", "desc": "event",
            "action_code": 1,
            "options": {"api_key": o("api_key")},
            "event_info": {"desc": "event", "type": {"id": o("id")}},
            "event_function": async (ctx, raise, stop) => {
                raise({"id": ctx.conn_opts.token});
                while (!stop()) {
                    await new Promise((resolve) => setTimeout(resolve, 20));
                }
            },
        });
    },
};
