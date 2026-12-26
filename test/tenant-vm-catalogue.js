// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// A catalogue of apps that need a builtin that tenants do not get while they load (qoretechnologies/qore#6845)

const vm = require('vm');

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        // one for the host's probe, and one for a call before any probe
        for (const name of ["tenant-vm-app", "tenant-vm-call-app"]) {
            api.registerApp({
                "name": name,
                "display_name": "Tenant VM App",
                "short_desc": "Tenant VM app",
                "desc": "Tenant VM app",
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
                "api_function": async () => ({"ok": typeof vm.runInNewContext}),
            });
        }
    },
};
