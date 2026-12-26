// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of ts-search-limits.qtest: each of its tables is searched by the built search function of an app of the
// catalogue; the service of that app is replaced here by one with 620 records, whose pages have at most as many records
// as those of the real one.  The test sets the directory of the built apps in its copy of this file.
const apps = "%APPS%";
const TOTAL = 620;
const operand = {"type_code": "any", "type": "any"};
const expressions = {"==": {"type": "operator", "subtype": "generic", "name": "==", "symbol": "==", "display_name": "==",
    "short_desc": "==", "desc": "==", "roles": ["search"], "groups": ["Comparison"], "args": [operand, operand],
    "varargs": false, "return_type": "bool"}};
const field = (name, type) => ({"type": type, "display_name": name, "short_desc": name, "desc": name});

const page = (from, size, max, total = TOTAL) => {
    if (!(size >= 1 && size <= max)) {
        throw new Error("the service refuses pages of " + size + " records");
    }
    return Array.from({"length": Math.max(0, Math.min(size, total - from))}, (_, i) => from + i + 1);
};

const loadFreshdesk = () => {
    const {freshdeskClient} = require(apps + "/freshdesk/client.js");
    const search = require(apps + "/freshdesk/helpers/record-based/search-records.js").searchFreshdeskRecords;
    let total;
    freshdeskClient.get = async (path, {params}) => {
        const size = params.query ? 30 : Number(params.per_page);
        // without "updated_since", the list has only the tickets of the past 30 days: the first 60 here
        const listed = params.query || params.updated_since ? total : Math.min(total, 60);
        const items = page((Number(params.page) - 1) * size, size, 100, listed).map((id) => ({id, "status": 2,
            "created_at": new Date(Date.now() - id * 12 * 3600 * 1000).toISOString()}));
        return params.query ? {total, "results": items} : items;
    };
    const status = {"exp": "==", "args": [{"type_code": "field reference", "field": "status"},
        {"type_code": "value", "value": 2}]};
    const table = (count, where) => async (ctx, _where, opts) => {
        const next = await search(ctx, where, {...opts, "table": "Tickets"});
        return async (...args) => {
            total = count;
            return await next(...args);
        };
    };
    return {"freshdesk": table(TOTAL), "freshdesk-page": table(100), "freshdesk-250": table(250),
        "freshdesk-query": table(TOTAL, status)};
};
const load = () => {
    const fromApp = (path) => require(apps + path);
    require(apps + "/../../node_modules/@qoretechnologies/ts-toolkit").QorusRequest.get = async (request) => {
        if (request.path === "/v0/meta/bases") {
            return {"data": {"bases": [{"id": "app1", "name": "Base"}]}};
        }
        if (request.path.startsWith("/v0/meta/")) {
            return {"data": {"tables": [{"id": "tbl1", "name": "Table"}]}};
        }
        const from = Number(request.params.offset ?? 0);
        const size = Number(request.params.pageSize);
        const records = page(from, size, 100).map((id) => ({"id": String(id), "createdTime": "t", "fields": {}}));
        return {"data": {records, ...(from + size < TOTAL ? {"offset": String(from + size)} : {})}};
    };
    fromApp("/shopify/helpers/constants.js").executeShopifyGraphQL = async (ctx, query) => {
        const from = Number((/after: "([^"]*)"/.exec(query) ?? [])[1] ?? 0);
        const size = Number(/first: (\w+)/.exec(query)[1]);
        const edges = page(from, size, 250).map((id) => ({"node": {"id": "gid://shopify/Product/" + id, "title": "x"}}));
        return {"data": {"products": {edges, "pageInfo": {"hasNextPage": from + size < TOTAL,
            "endCursor": String(from + size)}}}};
    };
    const airtable = fromApp("/airtable/helpers/record-based/search-records.js").searchAirtableRecords;
    const shopify = fromApp("/shopify/helpers/record-based/search-records.js").searchShopifyRecords;
    return {
        ...loadFreshdesk(),
        "airtable": (ctx, where, opts) => airtable(ctx, where, {...opts, "table": "Base/Table"}),
        "shopify": (ctx, where, opts) => shopify(ctx, where, {...opts, "table": "Products"}),
    };
};
// a workspace's program loads no file later
const searches = load();

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "limits-test", "display_name": "limits-test", "short_desc": "Limits", "desc": "Limits",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-limits-test://conn.example.com"},
            "expressions": expressions,
            "get_table_list": async () => Object.keys(searches),
            "get_record_type": async () => ({"type": "hash", "fields": {"id": field("id", "string")}}),
            "search_records": async (ctx, where, opts) =>
                searches[opts.table]({"conn_opts": {"token": "fixture", "shop": "fixture", "subdomain": "fixture"}}, where, opts)});
    },
};
