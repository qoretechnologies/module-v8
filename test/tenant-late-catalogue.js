// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// A catalogue whose app is registered after the probe of its name

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        const name = "tenant-late";
        api.registerApp({
            "name": name,
            "display_name": "Tenant Late",
            "short_desc": "Tenant late",
            "desc": "Tenant late",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
        });
        api.registerAction({
            "app": name,
            "action": "run",
            "display_name": "run",
            "short_desc": "run",
            "desc": "run",
            "action_code": 2,
            "api_function": async () => ({"late": true}),
        });
    },
};
