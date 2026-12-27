// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// A catalogue of a test app with a webhook trigger, whose functions check that they get the webhook's address

const o = (name, type = "string") => ({"type": type, "display_name": name, "short_desc": name, "desc": name});
// the address that the test's server gives the webhook, with a part that only the server and the app may know
const Address = "https://127.0.0.1:1/webhooks/invented-secret-93ac1f";

exports.actionsCatalogue = {
    registerAppActions: (api) => {
        api.registerApp({
            "name": "webhook-address", "display_name": "Webhook Address", "short_desc": "Webhook address",
            "desc": "Webhook address", "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "t.svg",
            "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-webhook-address://conn.example.com", "oauth2_grant_type": "none"},
        });
        api.registerAction({
            "app": "webhook-address", "action": "hook", "display_name": "hook", "short_desc": "hook", "desc": "hook",
            "action_code": 1,
            "options": {"name": o("name")},
            "event_info": {"desc": "hook", "type": {"id": o("id")}},
            "webhook_method": "POST",
            "webhook_auth": 0,
            "webhook_perms": null,
            // the app still gets the whole address, to give it to the service
            "webhook_register": async (ctx, url) => {
                if (url !== Address) {
                    throw new Error("the app got another address");
                }
                return {"subscription": "sub-1"};
            },
            "webhook_deregister": async (ctx, url, reginfo) => {
                if (url !== Address || reginfo?.subscription !== "sub-1") {
                    throw new Error("the app got another address or registration");
                }
            },
        });
        // the same trigger, whose service refuses the deregistration or the registration
        for (const [name, refuse] of [["hook-deregister-fails", "deregister"], ["hook-register-fails", "register"]]) {
            api.registerAction({
                "app": "webhook-address", "action": name, "display_name": name, "short_desc": name, "desc": name,
                "action_code": 1,
                "options": {"name": o("name")},
                "event_info": {"desc": name, "type": {"id": o("id")}},
                "webhook_method": "POST",
                "webhook_auth": 0,
                "webhook_perms": null,
                "webhook_register": async (ctx, url) => {
                    if (refuse === "register") {
                        throw new Error("the service refused the registration");
                    }
                    return {"subscription": "sub-2"};
                },
                "webhook_deregister": async (ctx, url, reginfo) => {
                    throw new Error("the service refused the deregistration");
                },
            });
        }
    },
};
