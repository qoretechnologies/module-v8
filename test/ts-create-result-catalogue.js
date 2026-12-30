// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of ts-create-result.qtest: the name of the table gives the result of the function for creating records; the
// number of the given records is used, and the ID of the record "a" is "id-a"
const field = (name, type) => ({"type": type, "display_name": name, "short_desc": name, "desc": name});

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "create-test", "display_name": "Create", "short_desc": "Create", "desc": "Create",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-create-test://conn.example.com"},
            "get_table_list": async () => ["list"],
            "get_record_type": async () => ({"type": "hash", "fields": {"id": field("id", "string"),
                "number": field("number", "int"), "name": field("name", "string")}}),
            "create_records": async (ctx, records, opts) => {
                // a record without any value
                const noValues = {"no-values": {"id": ["id-new"]}, "no-values-two": {"id": ["id-1", "id-2"]},
                    "no-values-empty": {"id": []}, "no-values-nothing": {}}[opts.table];
                if (noValues) {
                    return noValues;
                }
                const ids = records.name.map((name) => "id-" + name);
                switch (opts.table) {
                    case "all": return {"id": ids};
                    case "constant": return {"id": ids, "number": 7};
                    case "nothing": return {};
                    case "short": return {"id": ids.filter((id) => id !== "id-b")};
                    case "long": return {"id": [...ids, "id-other"]};
                    case "empty": return {"id": []};
                    case "other-column": return {"id": ids, "number": [1]};
                    case "no-id": return {"number": [5]};
                    case "error":
                        throw new Error("Only 1 of 2 records were created in table \"t\"; the first failure: record 2: "
                            + "Validation Error: Error: refused; not created: 2; created (record = ID): 1 = id-a");
                }
                // an error with properties; the name of the table says which
                const good = {created: [{record: 1, id: "id-a"}, {record: 3, id: 7}, {id: "id-x"}], not_created: [2]};
                const other = {
                    "args": good,
                    "args-none": {created: [], not_created: [1, 2]},
                    "args-others": {...good, config: {headers: {Authorization: "made-up-secret"}}, note: "made-up-secret",
                        created: [{record: 1, id: "id-a", note: "made-up-secret"}]},
                    "args-half": {created: good.created},
                    "args-text": {created: "made-up-secret", not_created: [2]},
                    "args-nested-id": {created: [{record: 1, id: {note: "made-up-secret"}}], not_created: [2]},
                    "args-nested-place": {created: good.created, not_created: [{note: "made-up-secret"}]},
                    "args-place-text": {created: [{record: "made-up-secret", id: "id-a"}], not_created: [2]},
                    "args-place-zero": {created: good.created, not_created: [0]},
                    "args-place-fraction": {created: good.created, not_created: [1.5]},
                    "args-id-long": {created: [{record: 1, id: "x".repeat(1001)}], not_created: [2]},
                    "args-id-1000": {created: [{record: 1, id: "x".repeat(1000)}], not_created: [2]},
                    "args-max": {created: [], not_created: Array.from({length: 100000}, (_, i) => i + 1)},
                    "args-over": {created: [{record: 1, id: "id-a"}], not_created: Array.from({length: 100000}, (_, i) => i + 2)},
                }[opts.table];
                throw Object.assign(new Error("some records were refused"), other);
            }});
    },
};
