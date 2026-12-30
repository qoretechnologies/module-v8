// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of the test of the codes of a search's errors.  The connection names the form of the error that its search
// throws and the place: "start", or the number of the block
const opt = (name, extra) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name, ...extra});

const code = "NO-ACTIVE-SEARCH";

const errors = {
    "error": () => Object.assign(new Error(code), {"err": code, "code": code, "name": code}),
    "hash": () => ({"err": code, "desc": code}),
    // thrown by a function that returns no promise
    "sync": () => Object.assign(new Error(code), {"err": code, "code": code, "name": code}),
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({
            "name": "error-code",
            "display_name": "error-code",
            "short_desc": "error-code",
            "desc": "error-code",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            "rest": {
                "data": "json",
                "url": "tsrest-error-code://conn.example.com",
            },
            "rest_modifiers": {
                "options": {"form": opt("form"), "place": opt("place")},
            },
            "get_table_list": async () => ["items"],
            "get_record_type": async () => ({
                "type": "hash",
                "fields": {"id": opt("id", {"type": "number", "example_value": 1, "required": true})},
            }),
            "search_records": async (ctx) => {
                const {form, place} = ctx.conn_opts;
                if (place === "start") {
                    throw errors[form]();
                }
                let block = 0;
                const next = () => {
                    if (String(++block) === place) {
                        throw errors[form]();
                    }
                    return block > 3 ? null : {"id": [block * 2 - 1, block * 2]};
                };
                return form === "sync" ? next : async () => next();
            },
        });
    },
};
