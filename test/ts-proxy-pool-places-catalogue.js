// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of ts-proxy-pool-places.qtest: a search of the table "n" returns one block of n records
const field = (name) => ({"type": "int", "display_name": name, "short_desc": name, "desc": name});

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        const base = (name) => ({"app": "places-test", "action": name, "display_name": name, "short_desc": name, "desc": name});
        api.registerApp({"name": "places-test", "display_name": "Places", "short_desc": "Places", "desc": "Places",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-places-test://conn.example.com"},
            // the search options are given to the function only with an expression
            "expressions": {"==": {"type": "operator", "subtype": "logic-operator", "name": "==", "display_name": "==",
                "short_desc": "==", "desc": "==", "symbol": "==", "roles": ["search", "field"],
                "args": [{"type_code": "any", "type": "any"}, {"type_code": "any", "type": "any"}],
                "return_type": "bool"}},
            "get_table_list": async () => ["2", "1000", "error"],
            "get_record_type": async () => ({"type": "hash", "fields": {"id": field("id")}}),
            "search_records": async (ctx, where_cond, search_opts) => {
                let done = false;
                return () => {
                    if (done) {
                        if (search_opts.table === "error") { throw new Error("no more"); }
                        return undefined;
                    }
                    done = true;
                    return {"id": Array.from({"length": Number(search_opts.table) || 2}, (v, i) => i)};
                };
            }});
        api.registerAction({...base("call"), "action_code": 2, "options": {},
            "api_function": async () => process.pid});
    },
};
