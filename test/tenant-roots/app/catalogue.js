// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// A catalogue whose action needs a package that only a root of the program that is a node_modules directory serves
// (as NODE_PATH serves bare names; qoretechnologies/qore#6932): the package is not in a node_modules directory above
// the catalogue; the action requires it when it runs

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({
            "name": "tenant-roots",
            "display_name": "Tenant Roots",
            "short_desc": "Tenant roots",
            "desc": "Tenant roots",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
        });
        api.registerAction({
            "app": "tenant-roots", "action": "read", "display_name": "read", "short_desc": "read", "desc": "read",
            "action_code": 2,
            "api_function": async (obj) => ({"read": require("roots-dep").read()}),
        });
    },
};
