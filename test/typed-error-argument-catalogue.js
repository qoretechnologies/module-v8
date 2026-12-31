// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of typed-error-argument.qtest

const field = (name, type) => ({"type": type, "display_name": name, "short_desc": name, "desc": name});

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "typed-error-argument", "display_name": "typed-error-argument", "short_desc": "Errors",
            "desc": "Errors", "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-typed-error-argument://conn.example.com"},
            "get_table_list": async () => ["text-result"],
            "get_record_type": async () => ({"type": "hash", "fields": {"name": field("name", "string")}}),
            // the module refuses a result that is not a hash
            "create_records": async () => "a text",
            // the module takes a list only: Qore refuses the number
            "upsert_records": async () => 5});
    },
};
