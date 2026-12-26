// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// A catalogue whose action files give the names of their actions in different ways: the probe attributes what it finds in a
// file to the action that the file registers

const files = [
    require("./actions/first.action"),
    require("./actions/second.action"),
    require("./actions/by-constant.trigger"),
    require("./actions/by-action-constant.action"),
    require("./actions/by-file.action"),
    require("./actions/not-registered.action"),
    require("./actions/plain-one.action"),
    require("./actions/in-two.action"),
    require("./actions/text.action"),
    require("./actions/hidden.action"),
    require("./actions/named.action"),
    require("./actions/named-hidden.action"),
    require("./actions/send.action"),
    require("./actions/other-send.action"),
    require("./actions/repaired.action"),
];

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        const text = (name) => ({"display_name": name, "short_desc": name, "desc": name});
        for (const name of ["tenant-names", "tenant-names-other"]) {
            api.registerApp({
                name,
                ...text(name),
                "groups": ["Other"],
                "logo": "PHN2Zy8+",
                "logo_file_name": "test.svg",
                "logo_mime_type": "image/svg+xml",
                "rest": {"data": "json", "url": "tsrest-" + name + "://names.example.com"},
            });
        }
        const definitions = files.flatMap((f) => (f.definitions || [f.definition]).map((d) => ["tenant-names", d])
            .concat([["tenant-names-other", f.other]])).filter((d) => d[1]);
        for (const [app, definition] of definitions) {
            const name = definition.action;
            api.registerAction({
                app,
                "action_code": 2,
                ...text(name),
                "options": {
                    "choice": {"type": "string", ...text("choice"),
                        "get_allowed_values": async () => [{...text("one"), "value": "one"}]},
                    "key": {"type": "string", ...text("key"),
                        "allowed_values": [{...text("A"), "value": "A"}],
                        "get_dependent_options": async () => ({"dep": {"type": "string", ...text("dep")}})},
                },
                ...definition,
            });
        }
    },
};
