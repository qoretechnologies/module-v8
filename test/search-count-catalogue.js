// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of the tests of the record count of a search.  The name of a table is the way its search ends and the number
// of its records: "null10" has 10 records, and its search ends with null

const opt = (name, extra) => Object.assign({"type": "string", "display_name": name, "short_desc": name, "desc": name}, extra);

const ends = {
    "null": () => null,
    "hash": () => ({}),
    "list": () => ({"id": []}),
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        const name = "search-count";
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
            "get_table_list": async () => ["none0"].concat(Object.keys(ends).flatMap(
                (kind) => [0, 10, 11].map((count) => kind + count))),
            "get_record_type": async () => ({
                "type": "hash",
                "fields": {"id": opt("id", {"type": "number", "example_value": 1, "required": true})},
            }),
            "search_records": async (ctx) => {
                const [, kind, count] = /^([a-z]+)([0-9]+)$/.exec(ctx.opts.table);
                if (kind === "none") {
                    // a search without a function for its records
                    return null;
                }
                let sent = 0;
                return async (block_ctx, size) => {
                    const ids = Array.from({"length": Math.min(size, Number(count) - sent)}, (_, i) => sent + i + 1);
                    sent += ids.length;
                    return ids.length ? {"id": ids} : ends[kind]();
                };
            },
        });
    },
};
