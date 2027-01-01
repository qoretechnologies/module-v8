// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// A catalogue of a test app whose calls are stopped while a value is converted: the value is a number whose
// conversion to a string takes long

// a request that the test's egress policy records and refuses: the value is converted next
const entered = async () => { await fetch("http://127.0.0.1:1/entered").catch(() => {}); };
const number = (obj) => (2n ** BigInt(obj.bits)) + 1n;

const base = (name, code, mods) => ({"app": "stopped-result", "action": name, "display_name": name, "short_desc": name,
    "desc": name, "action_code": code, ...mods});

const values = {
    "echo": (obj) => obj,
    "result": (obj) => number(obj),
    "list": (obj) => [1, number(obj)],
    "hash": (obj) => ({"a": 1, "b": {"c": number(obj)}}),
    "thrown": (obj) => { throw number(obj); },
    // in a part of the error that the module reads: it reads no other
    "error": (obj) => { const err = new Error("x"); err.message = number(obj); throw err; },
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({
            "name": "stopped-result",
            "display_name": "Stopped Result",
            "short_desc": "Stopped result",
            "desc": "Stopped result",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
        });
        for (const [name, code] of Object.entries(values)) {
            api.registerAction(base(name, 2, {"api_function": async (obj) => {
                if (obj.bits) {
                    await entered();
                }
                return code(obj);
            }}));
        }
        // the first event tells that the second one is converted next
        api.registerAction(base("event", 1, {
            "event_function": async (ctx, emit) => {
                const n = number(ctx.opts);
                emit({"n": 1});
                emit({n});
            },
            "event_info": {"desc": "event", "type": {"type": "hash", "fields": {"n": {"type": "number",
                "display_name": "n", "short_desc": "n", "desc": "n"}}}},
            "options": {"bits": {"type": "int", "display_name": "bits", "short_desc": "bits", "desc": "bits",
                "required": true}},
        }));
    },
};
