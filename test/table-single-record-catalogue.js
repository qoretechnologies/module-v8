// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

// An app with a table whose record functions give back the records that they were called with
const desc = (name, more) => ({"display_name": name, "short_desc": name, "desc": name, ...more});

exports.actionsCatalogue = {
    registerAppActions: (api) => {
        api.registerApp({"name": "single-record", "display_name": "single record", "short_desc": "test",
            "desc": "test", "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "t.svg",
            "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "https://127.0.0.1:1", "oauth2_grant_type": "none"},
            "get_table_list": async () => ["items"],
            "get_record_type": async () => ({"type": "hash", "fields": {
                "name": desc("name", {"type": "*string"}),
                "tags": desc("tags", {"type": {"type": "list", "element_type": "string"}}),
                "links": desc("links", {"type": {"type": "list", "element_type": "string"}}),
                "lines": desc("lines", {"type": {"type": "list", "element_type": "any"}}),
                "received": desc("received", {"type": "*string"}),
            }}),
            // each column of the result has one value for each record
            "create_records": async (ctx, records) => ({
                "received": Object.values(records)[0].map(() => JSON.stringify(records)),
            }),
            "upsert_records": async (ctx, records) => [JSON.stringify(records)],
        });
    },
};
