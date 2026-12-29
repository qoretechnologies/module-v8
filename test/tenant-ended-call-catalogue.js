// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The catalogue of tenant-ended-call.qtest

const action = (name, fn) => ({
    "app": "tenant-ended",
    "action": name,
    "display_name": name,
    "short_desc": name,
    "desc": name,
    "action_code": 2,
    "api_function": fn,
});

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({
            "name": "tenant-ended",
            "display_name": "Tenant Ended",
            "short_desc": "Tenant ended",
            "desc": "Tenant ended",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
        });
        // requests obj.url; with obj.later, after an await, so not in the thread of the call
        api.registerAction(action("fetch-url", async (obj) => {
            if (obj.later) {
                await new Promise((resolve) => setTimeout(resolve, 1));
            }
            const r = await fetch(obj.url);
            return {"status": r.status};
        }));
    }
};
