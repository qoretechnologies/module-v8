// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// Test catalogue for ts-search-pages.qtest: invented data and loopback HTTP only.
// Covers short pages (250 records in pages of 100), full pages (2500 in pages of 1000),
// differing columns and scalar constant columns, empty filtered pages in the middle,
// repeated short pages vs repeated full pages, one-page apps, errors/cancellation on page 2,
// and multi-page updates and deletions by search.

const field = (name, type) => ({
    "type": type,
    "display_name": name,
    "short_desc": name,
    "desc": name,
});

const exprOp = (name, args, extra) => ({
    "type": "operator",
    "subtype": "logic-operator",
    "name": name,
    "display_name": name,
    "short_desc": name,
    "desc": name,
    "symbol": name,
    "roles": ["search"],
    "args": args.map((t) => ({"type_code": "any", "type": t})),
    "return_type": "bool",
    ...extra,
});

const makeRows = (start, count) => {
    const id = [];
    for (let i = 0; i < count; ++i) {
        id.push(start + i);
    }
    return {"id": id};
};

// Helper to read simple equality condition on a field
const extractGroupFilter = (where) => {
    if (!where) {
        return "";
    }
    if (where.exp === "==" && where.args && where.args[0] && where.args[0].field === "group") {
        return String(where.args[1].value);
    }
    return "";
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        // App 1: supports native expressions (where_cond passed to app, no module-side filter)
        api.registerApp({
            "name": "pages-test",
            "display_name": "pages-test",
            "short_desc": "Pages test",
            "desc": "Pages test",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-pages-test://conn.example.com"},
            "rest_modifiers": {
                "options": {
                    "service": field("service", "string"),
                },
            },
            "expressions": {
                "&&": exprOp("&&", ["bool"], {"varargs": true}),
                "==": exprOp("==", ["any", "any"]),
            },
            "search_options": {
                "reset": field("reset", "bool"),
                "page_size": field("page_size", "int"),
            },
            "get_table_list": async () => [
                "pages250",
                "pages2500",
                "diffcols",
                "onepage-null",
                "onepage-hash",
                "onepage-list",
                "repeat-short",
                "repeat-short-cross",
                "repeat-full",
                "http-pages",
                "mutable250",
            ],
            "get_record_type": async () => ({
                "type": "hash",
                "fields": {
                    "id": field("id", "int"),
                    "name": field("name", "string"),
                    "group": field("group", "string"),
                    "status": field("status", "string"),
                    "note": field("note", "string"),
                    "part": field("part", "int"),
                    "extra": field("extra", "string"),
                },
            }),
            "search_records": async (ctx, where, opts) => {
                const table = (opts && opts.table) || (ctx.opts && ctx.opts.table);
                const service = ctx.conn_opts && ctx.conn_opts.service;
                const reportCall = async (tag, page) => {
                    if (service) {
                        await fetch(service + "/count/" + tag + "/" + page);
                    }
                };

                if (table === "pages250" || table === "pages2500") {
                    const total = table === "pages250" ? 250 : 2500;
                    const pageSize = (opts && opts.page_size) || (table === "pages250" ? 100 : 1000);
                    let offset = 0;
                    let pageNo = 0;
                    return async () => {
                        ++pageNo;
                        await reportCall(table, pageNo);
                        if (offset >= total) {
                            return null;
                        }
                        const take = Math.min(pageSize, total - offset);
                        const rv = makeRows(offset + 1, take);
                        offset += take;
                        return rv;
                    };
                }

                if (table === "diffcols") {
                    const pages = [
                        {"id": [1, 2], "name": ["a", "b"], "part": 1, "tags": [["t1"], []]},
                        {"id": [3, 4], "part": 2, "note": ["n3", "n4"], "tags": [["t3", "t4"], undefined]},
                        {"id": [5], "name": ["e"], "extra": "const5"},
                    ];
                    return async () => pages.shift() ?? null;
                }

                if (table.startsWith("onepage-")) {
                    const kind = table.slice("onepage-".length);
                    let done = false;
                    let pageNo = 0;
                    return async () => {
                        ++pageNo;
                        await reportCall(table, pageNo);
                        if (done) {
                            if (kind === "null") return null;
                            if (kind === "hash") return {};
                            return {"id": []};
                        }
                        done = true;
                        return makeRows(1, 40);
                    };
                }

                if (table === "repeat-short") {
                    let pageNo = 0;
                    return async (_ctx, blockSize) => {
                        ++pageNo;
                        await reportCall(table, pageNo);
                        // Always returns up to blockSize from the same 40-record short page (never null)
                        return makeRows(1, Math.min(40, blockSize || 40));
                    };
                }

                if (table === "repeat-short-cross") {
                    let pageNo = 0;
                    return async () => {
                        ++pageNo;
                        await reportCall(table, pageNo);
                        // Page 1: 1..30 (short for bs=50); Page 2+: always returns 31..60 (short for bs=50)
                        return pageNo === 1 ? makeRows(1, 30) : makeRows(31, 30);
                    };
                }

                if (table === "repeat-full") {
                    let pageNo = 0;
                    return async () => {
                        ++pageNo;
                        await reportCall(table, pageNo);
                        // Always returns the exact same 50-record page
                        return makeRows(1, 50);
                    };
                }

                if (table === "http-pages") {
                    let page = 0;
                    return async () => {
                        const r = await fetch(service + "/pages/" + ++page);
                        if (r.status !== 200) {
                            throw new Error("the service answered " + r.status + " on page " + page);
                        }
                        const data = await r.json();
                        return data.ids.length ? {"id": data.ids} : null;
                    };
                }

                if (table === "mutable250") {
                    const group = extractGroupFilter(where);
                    let page = 0;
                    return async () => {
                        const r = await fetch(service + "/mutable/page/" + ++page + (group ? "?group=" + group : ""));
                        if (r.status !== 200) {
                            throw new Error("mutable page failed with " + r.status);
                        }
                        const data = await r.json();
                        return data.id.length ? data : null;
                    };
                }

                return async () => null;
            },
            "update_records": async () => 0,
            "delete_records": async () => 0,
        });

        // Single-record update and delete actions for search-then-update / search-then-delete flows
        api.registerAction({
            "app": "pages-test",
            "action": "update-items",
            "display_name": "update-items",
            "short_desc": "Update items by ID",
            "desc": "Update items by ID",
            "action_code": 2,
            "options": {
                "ids": {"type": {"type": "list", "element_type": "int"}, "display_name": "ids",
                    "short_desc": "ids", "desc": "ids"},
                "status": field("status", "string"),
            },
            "api_function": async (obj, opts, ctx) => {
                const service = ctx.conn_opts && ctx.conn_opts.service;
                const r = await fetch(service + "/mutable/update", {
                    "method": "POST",
                    "headers": {"Content-Type": "application/json"},
                    "body": JSON.stringify(obj),
                });
                if (r.status !== 200) {
                    throw new Error("mutable update failed with " + r.status);
                }
                return await r.json();
            },
        });
        api.registerAction({
            "app": "pages-test",
            "action": "delete-items",
            "display_name": "delete-items",
            "short_desc": "Delete items by ID",
            "desc": "Delete items by ID",
            "action_code": 2,
            "options": {
                "ids": {"type": {"type": "list", "element_type": "int"}, "display_name": "ids",
                    "short_desc": "ids", "desc": "ids"},
            },
            "api_function": async (obj, opts, ctx) => {
                const service = ctx.conn_opts && ctx.conn_opts.service;
                const r = await fetch(service + "/mutable/delete", {
                    "method": "POST",
                    "headers": {"Content-Type": "application/json"},
                    "body": JSON.stringify(obj),
                });
                if (r.status !== 200) {
                    throw new Error("mutable delete failed with " + r.status);
                }
                return await r.json();
            },
        });

        // App 2: no native expressions, used for direct TypeScriptBulkRecordInterface where_exp tests
        api.registerApp({
            "name": "pages-filter-test",
            "display_name": "pages-filter-test",
            "short_desc": "Pages filter test",
            "desc": "Pages filter test",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-pages-filter-test://conn.example.com"},
            "get_table_list": async () => ["main"],
            "get_record_type": async () => ({
                "type": "hash",
                "fields": {
                    "id": field("id", "int"),
                    "keep": field("keep", "bool"),
                    "note": field("note", "string"),
                },
            }),
            "search_records": async () => async () => null,
        });
    },
};
