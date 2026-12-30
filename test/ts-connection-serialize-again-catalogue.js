// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of ts-connection-serialize-again.qtest; its connections send no request in the test
const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "again-one", "display_name": "again-one", "short_desc": "again-one",
            "desc": "again-one", "groups": ["Other"],
            "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {
                "data": "json",
                "url": "https://rest.example.com",
                "oauth2_grant_type": "authorization_code",
                "oauth2_auth_url": "https://auth.example.com/authorize",
                "oauth2_token_url": "https://auth.example.com/token",
            },
            "rest_modifiers": {
                "options": {"label": opt("the app's description of the option")},
            },
        });
    },
};
