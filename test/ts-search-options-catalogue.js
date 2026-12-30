// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of ts-search-options.qtest: a search gives one record with the options that the app got
const operand = {"type_code": "any", "type": "any"};
const field = (name, type) => ({"type": type, "display_name": name, "short_desc": name, "desc": name});
const option = (name, type) => ({...field(name, type), "required": false});

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "options-test", "display_name": "options-test", "short_desc": "Options", "desc": "Options",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-options-test://conn.example.com"},
            "expressions": {"==": {"type": "operator", "subtype": "generic", "name": "==", "symbol": "==",
                "display_name": "==", "short_desc": "==", "desc": "==", "roles": ["search"], "groups": ["Comparison"],
                "args": [operand, operand], "varargs": false, "return_type": "bool"}},
            "get_table_list": async () => ["list"],
            "get_record_type": async () => ({"type": "hash", "fields": {"options": field("options", "string")}}),
            "search_options": {"limit": option("limit", "int"), "offset": option("offset", "int"),
                "order": option("order", "string")},
            "search_records": async (ctx, where, opts) => {
                let given = false;
                return async () => {
                    if (given) {
                        return null;
                    }
                    given = true;
                    return {"options": [JSON.stringify(Object.fromEntries(Object.entries(opts).sort()))]};
                };
            }});
    },
};
