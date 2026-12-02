// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

exports.actionsCatalogue = {
    registerAppActions(api) {
        api.registerApp({
            name: "tenant-scan-error", display_name: "Scan Error", short_desc: "Scan error", desc: "Scan error",
            groups: ["Other"], logo: "PHN2Zy8+", logo_file_name: "test.svg", logo_mime_type: "image/svg+xml",
        });
        api.registerAction({
            app: "tenant-scan-error", action: "run", display_name: "run", short_desc: "run", desc: "run",
            action_code: 2, api_function: async () => require("./malformed.cjs"),
        });
        api.registerAction({
            app: "tenant-scan-error", action: "events", display_name: "events", short_desc: "events", desc: "events",
            action_code: 1, event_function: async () => {},
            event_info: {desc: "events", type: {type: "hash", fields: {}}},
        });
    },
};
