// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of ts-search-columns.qtest gives three blocks of two records: only the second record of the first block has a
// note, the second block has no such column, and the last one starts with a record that has only a note of another type
const field = (name, type) => ({"type": type, "display_name": name, "short_desc": name, "desc": name});

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "columns-test", "display_name": "columns-test", "short_desc": "Columns", "desc": "Columns",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-columns-test://conn.example.com"},
            "get_table_list": async () => ["list"],
            "get_record_type": async () => ({"type": "hash", "fields": {"id": field("id", "int"),
                "name": field("name", "string"), "note": field("note", "string")}}),
            "search_records": async () => {
                const blocks = [{"id": [1, 2], "name": ["a", "b"], "note": [undefined, "x"]}, {"id": [3, 4], "name": ["c", "d"]},
                    {"id": [undefined, 6], "name": [undefined, "f"], "note": [7, "x"]}];
                return async () => blocks.shift() ?? null;
            }});
    },
};
