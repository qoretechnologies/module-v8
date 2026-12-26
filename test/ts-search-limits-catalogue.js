// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of ts-search-limits.qtest: each of its tables is searched by the built search function of an app of the
// catalogue; the service of that app is replaced here by one with 620 records, whose pages have at most as many records
// as those of the real one.  The test sets the directory of the built apps in its copy of this file.
//
// The tables of the other apps have the form "<app>:<records>", with "~<fault>" for a service that does not answer as
// it should.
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

// the search that runs: the app, the records of its service, the fault of the service and the number of its pages
let current;

// the pages of a service, with the greatest number of records of one page
const pages = {"attio": 100, "clickup": 100, "jira": 100, "nocodb": 100, "nocodb-offset": 100, "zendesk": 100,
    "zendesk-condition": 100, "zendesk-custom": 100, "zohocrm": 200, "monday": 500, "pipedrive": 500,
    "pipedrive-v1": 500, "bamboohr": 1000, "quickbooks": 1000,
    "quickbooks-condition": 1000, "seatable": 1000, "trello": 1000, "mailchimp": 1000};

// the records from a place on, and whether more follow
const take = (from, size) => {
    const max = pages[current.app];
    if (!(from >= 0 && size >= 1 && size <= max)) {
        throw new Error("the service refuses the page of " + size + " records from " + from);
    }
    if (++current.pages > (current.fault === "once" ? 1 : 600)) {
        throw new Error("the search does not end");
    }
    if (current.fault === "same") {
        from = 0;
    }
    // after the second page comes the first one again
    if (current.fault === "circle") {
        from %= 2 * size;
    }
    if (current.fault === "empty" && from > 0) {
        return {"ids": [], "more": true, "next": from + size};
    }
    const count = Math.max(0, Math.min(size, current.total - from));
    return {"ids": Array.from({"length": count}, (_, i) => String(from + i + 1)), "more": from + count < current.total,
        "next": from + count};
};

const answers = {
    "attio": ({path, data}) => {
        if (path.endsWith("/attributes")) {
            return {"data": []};
        }
        return {"data": take(data.offset, data.limit).ids.map((id) => ({"id": {"record_id": id}, "created_at": "t",
            "values": {}}))};
    },
    "clickup": ({path, params}) => {
        for (const [end, key] of [["/team", "teams"], ["/space", "spaces"], ["/folder", "folders"], ["/list", "lists"]]) {
            if (path.endsWith(end)) {
                return {[key]: [{"id": "1", "name": "T"}]};
            }
        }
        if (path.endsWith("/field")) {
            return {"fields": []};
        }
        const {ids, more} = take(Number(params.page) * 100, 100);
        return {"tasks": ids.map((id) => ({"id": id, "name": "t"})), "last_page": !more};
    },
    "jira": ({path, params}) => {
        if (path.endsWith("/field")) {
            return [];
        }
        const {ids, more, next} = take(Number(params.nextPageToken ?? 0), Number(params.maxResults));
        return {"issues": ids.map((id) => ({"id": id, "key": "K-" + id, "fields": {}})), "isLast": !more,
            ...(more && current.fault !== "unnamed" ? {"nextPageToken": String(next)} : {})};
    },
    "nocodb": ({path, params}) => {
        if (path.includes("/meta/")) {
            return {"list": [{"id": "1", "title": "T"}]};
        }
        const size = Number(params.pageSize ?? params.limit);
        // the newer form of the service counts pages, the older one records
        const {ids, more} = take(current.app === "nocodb-offset" ? Number(params.offset)
            : (Number(params.page ?? 1) - 1) * size, size);
        const records = ids.map((id) => ({"id": id, "fields": {}}));
        return current.app === "nocodb-offset" ? {records, "pageInfo": {"isLastPage": !more}}
            : {records, "next": more ? "https://fixture.example.com/records?page=" + (Number(params.page ?? 1) + 1) : null};
    },
    "zendesk": ({path, params}) => {
        if (path.includes("fields")) {
            return {"ticket_fields": [], "custom_object_fields": [], "next_page": null, "meta": {"has_more": false}};
        }
        if (current.app === "zendesk-custom") {
            const {ids, more, next} = take(Number(params["page[after]"] ?? 0), Number(params["page[size]"]));
            return {"custom_object_records": ids.map((id) => ({"id": id, "custom_object_fields": {}})),
                "meta": {"has_more": more, ...(more && current.fault !== "unnamed" ? {"after_cursor": String(next)} : {})}};
        }
        const size = Number(params.per_page);
        const from = (Number(params.page) - 1) * size;
        // the limits of the service
        if (from >= (path.includes("search") ? 1000 : 10000)) {
            throw new Error("the service refuses this page");
        }
        const {ids, more} = take(from, size);
        const records = ids.map((id) => ({id}));
        return {[path.includes("search") ? "results" : "tickets"]: records, "next_page": more ? "next" : null};
    },
    "zohocrm": ({path, data}) => {
        if (path.endsWith("/fields")) {
            return {"fields": [{"id": "1", "api_name": "id"}]};
        }
        const [, limit, offset] = / limit (\d+)(?: offset (\d+))?$/.exec(data.select_query);
        const {ids, more} = take(Number(offset ?? 0), Number(limit));
        return {"data": ids.map((id) => ({id})), "info": {"count": ids.length, "more_records": more}};
    },
    "monday": ({data}) => {
        if (!data.query.includes("items_page")) {
            return {"data": {"boards": [{"id": "1", "name": "T", "type": "board"}]}};
        }
        const {ids, more, next} = take(Number((/cursor: "(\d+)"/.exec(data.query) ?? [])[1] ?? 0),
            Number(/limit: (\d+)/.exec(data.query)[1]));
        return {"data": {"boards": [{"items_page": {"cursor": more ? String(next) : null,
            "items": ids.map((id) => ({"id": id, "name": "i", "column_values": []}))}}]}};
    },
    "pipedrive": ({path, params}) => {
        const isOld = current.app === "pipedrive-v1";
        const {ids, more, next} = take(Number((isOld ? params.start : params.cursor) ?? 0), Number(params.limit));
        return {"data": ids.map((id) => ({id})), "additional_data": isOld
            ? {"pagination": {"more_items_in_collection": more, "next_start": more ? next : undefined}}
            : {"next_cursor": more ? String(next) : null}};
    },
    "bamboohr": ({path}) => {
        if (path.includes("meta/fields")) {
            return [{"id": "id", "name": "id", "type": "int", "alias": "id"}];
        }
        return {"employees": Array.from({"length": current.total}, (_, i) => ({"id": String(i + 1)}))};
    },
    "seatable": ({path, data}) => {
        if (path.includes("app-access-token")) {
            return {"access_token": "fixture", "dtable_uuid": "1", "dtable_server": "https://fixture.example.com"};
        }
        const [, limit, offset] = / LIMIT (\d+) OFFSET (\d+)$/.exec(data.sql);
        return {"results": take(Number(offset), Number(limit)).ids.map((id) => ({"_id": id}))};
    },
    "trello": ({path}) => {
        if (path.endsWith("/customFields")) {
            return [];
        }
        return path.endsWith("/cards") ? take(0, 1000).ids.map((id) => ({"id": id, "name": "c"}))
            : [{"id": "1", "name": "T"}];
    },
    "mailchimp": ({path, params}) => {
        if (path.endsWith("/lists")) {
            return {"lists": [{"id": "1", "name": "T"}], "total_items": 1};
        }
        const {ids} = take(Number(params.offset), Number(params.count));
        return {"members": ids.map((id) => ({"id": id, "email_address": id + "@example.com"})),
            "total_items": current.total};
    },
};

const serve = async (request) => ({"data": answers[current.app.split("-")[0]](request)});

const loadOthers = (fromApp, request) => {
    request.post = serve;
    fromApp("/quickbooks/helpers/constants.js").createQuickbooksClient = () => ({
        "findCustomers": async ({limit, offset}) => ({"QueryResponse": {"Customer": take(offset, limit).ids.map((id) => ({
            "Id": id, "DisplayName": "n"}))}})});
    const condition = (field, value) => ({"exp": "==", "args": [{"type_code": "field reference", field},
        {"type_code": "value", value}]});
    // the file of the app, its function, its table and a condition
    const files = {
        "attio": ["Attio", "people"],
        "clickup": ["ClickUp", "T|T|T"],
        "jira": ["Jira", "K"],
        "nocodb": ["NocoDB", "T|T|T"],
        "nocodb-offset": ["NocoDB", "T|T|T"],
        "zendesk": ["Zendesk", "tickets"],
        "zendesk-condition": ["Zendesk", "tickets", condition("status", "open")],
        "zendesk-custom": ["Zendesk", "own_object"],
        "zohocrm": ["ZohoCrm", "Leads"],
        "monday": ["Monday", "T"],
        "pipedrive": ["Pipedrive", "deals"],
        "pipedrive-v1": ["Pipedrive", "leads"],
        "bamboohr": ["BambooHR", "Employees"],
        "quickbooks": ["Quickbooks", "Customer"],
        "quickbooks-condition": ["Quickbooks", "Customer", condition("DisplayName", "n")],
        "seatable": ["SeaTable", "T"],
        "trello": ["Trello", "T|T"],
        "mailchimp": ["Mailchimp", "T"],
    };
    const searches = {};
    for (const [app, [name, table, exp]] of Object.entries(files)) {
        const search = fromApp("/" + app.split("-")[0] + "/helpers/record-based/search-records.js")["search" + name + "Records"];
        searches[app] = async (ctx, where, opts) => {
            const [, total, fault] = /:(\d+)(?:~(\w+))?$/.exec(opts.table);
            current = {app, "total": Number(total), fault, "pages": 0};
            const next = await search(ctx, exp, {...opts, table});
            return async (...args) => {
                const block = await next(...args);
                const ids = block?.id ?? block?.Id ?? block?._id;
                // the end of a search as the app gives it
                return ids ? {"id": ids.map(String)} : block;
            };
        };
    }
    return searches;
};

const load = () => {
    const fromApp = (path) => require(apps + path);
    const toolkit = require(apps + "/../../node_modules/@qoretechnologies/ts-toolkit");
    toolkit.QorusRequest.get = async (request, endpoint) => {
        if (current) {
            return serve(request, endpoint);
        }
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
    const others = loadOthers(fromApp, toolkit.QorusRequest);
    const airtable = fromApp("/airtable/helpers/record-based/search-records.js").searchAirtableRecords;
    const shopify = fromApp("/shopify/helpers/record-based/search-records.js").searchShopifyRecords;
    return {
        ...loadFreshdesk(),
        ...others,
        "airtable": (ctx, where, opts) => airtable(ctx, where, {...opts, "table": "Base/Table"}),
        "shopify": (ctx, where, opts) => shopify(ctx, where, {...opts, "table": "Products"}),
    };
};
// a workspace's program loads no file later
const searches = load();
const connection = {"conn_opts": {"token": "fixture", "shop": "fixture", "subdomain": "fixture",
    "cloud_id": "fixture", "key": "fixture",
    "url": "https://fixture.example.com", "realm_id": "1", "instance_type": "quickbooks", "datacenter": "us1",
    "company_domain": "fixture"}};
const search = (table, where, opts) => {
    current = undefined;
    return searches[table.split(":")[0]](connection, where, opts);
};
const tables = [%TABLES%];

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "limits-test", "display_name": "limits-test", "short_desc": "Limits", "desc": "Limits",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-limits-test://conn.example.com"},
            "expressions": expressions,
            "get_table_list": async () => ["airtable", "shopify", "freshdesk", "freshdesk-page",
                "freshdesk-query", ...tables],
            "get_record_type": async () => ({"type": "hash", "fields": {"id": field("id", "string")}}),
            "search_records": async (ctx, where, opts) =>
                search(opts.table, where, opts)});
    },
};
