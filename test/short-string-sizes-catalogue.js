// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The catalogue of short-string-sizes-child.q: an action that gives back what it gets, and a table

const field = (type) => ({"type": type, "display_name": "f", "short_desc": "f", "desc": "f"});

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({
            "name": "short-string-sizes",
            "display_name": "Short String Sizes",
            "short_desc": "Short string sizes",
            "desc": "Short string sizes",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            "get_table_list": async () => ["table"],
            "get_record_type": async () => ({"type": "hash",
                "fields": {"id": field("int"), "data": field("string")}}),
            // the record that the call returns has the other values of the request
            "create_records": async (ctx, recs) => ({"id": recs.id.map(() => 5)}),
        });
        api.registerAction({
            "app": "short-string-sizes",
            "action": "echo",
            "display_name": "echo",
            "short_desc": "echo",
            "desc": "echo",
            "action_code": 2,
            "options": {"data": {...field("any"), "required": true}},
            "api_function": async (obj) => ({"data": obj.data}),
        });
    },
};
