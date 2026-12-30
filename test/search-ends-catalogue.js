// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The apps of the tests of searches that do not end normally: a search that counts its pages, and one that follows the
// cursor of the last answer; the others are such searches of apps with a time limit of their own.  All keep
// their place between the calls, and move it on when an answer has arrived

const opt = (name, extra) => Object.assign({"type": "string", "display_name": name, "short_desc": name, "desc": name},
    extra);

const get = async (url) => {
    const res = await fetch(url);
    if (!res.ok) {
        const e = new Error('the service answered ' + res.status);
        // the data of an error, which is not a part of its text
        e.config = {"token": "tok-5a91"};
        throw e;
    }
    return res.json();
};

const countPages = (name) => (url) => {
    let page = 1;
    return async () => {
        const answer = await get(url + "/" + name + "/" + page);
        ++page;
        return answer.ids.length ? {"id": answer.ids} : null;
    };
};

// in seconds
const limits = {"short": 5, "long": 12, "held": 600, "held-cursor": 600, "timer": 2};

const followCursor = (name) => (url) => {
    let cursor = "1";
    return async () => {
        if (!cursor) {
            return null;
        }
        const answer = await get(url + "/" + name + "/" + cursor);
        cursor = answer.next;
        return answer.ids.length ? {"id": answer.ids} : null;
    };
};

const searches = {
    "pages": countPages("pages"),
    "short": countPages("short"),
    "long": countPages("long"),
    "held": countPages("held"),
    "cursor": followCursor("cursor"),
    "held-cursor": followCursor("held-cursor"),
    // makes no request
    "timer": () => () => new Promise((resolve) => setTimeout(() => resolve(null), 600000)),
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        for (const kind of Object.keys(searches)) {
            const name = "search-ends-" + kind;
            api.registerApp({
                "name": name,
                "display_name": name,
                "short_desc": name,
                "desc": name,
                "groups": ["Other"],
                ...(limits[kind] && {"io_timeout_secs": limits[kind]}),
                "logo": "PHN2Zy8+",
                "logo_file_name": "test.svg",
                "logo_mime_type": "image/svg+xml",
                "rest": {
                    "data": "json",
                    "url": "tsrest-" + name + "://conn.example.com",
                },
                "rest_modifiers": {
                    "options": {"service": opt("service", {})},
                },
                "get_table_list": async () => ["items"],
                "get_record_type": async () => ({
                    "type": "hash",
                    "fields": {"id": opt("id", {"type": "number", "example_value": 1, "required": true})},
                }),
                "search_records": async (ctx) => searches[kind](ctx.conn_opts.service),
            });
        }
    },
};
