// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// An app with a table, for the tests of the condition of a TypeScriptBulkRecordInterface

const opt = (name, extra) => Object.assign({"type": "string", "display_name": name, "short_desc": name, "desc": name}, extra);

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        const name = "search-filter";
        api.registerApp({
            "name": name,
            "display_name": name,
            "short_desc": name,
            "desc": name,
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            "rest": {
                "data": "json",
                "url": "tsrest-" + name + "://conn.example.com",
            },
            "rest_modifiers": {
                "options": {"any": opt("any", {})},
            },
            "get_table_list": async () => ["main"],
            "get_record_type": async () => ({
                "type": "hash",
                "fields": {
                    "id": opt("id", {"type": "number", "example_value": 1, "required": true}),
                    "kind": opt("kind", {"example_value": "a", "required": true}),
                    "items": opt("items", {"type": "any", "example_value": ["one"]}),
                    "info": opt("info", {"type": "any", "example_value": {"n": 1}}),
                },
            }),
            "search_records": async () => null,
        });
    },
};
