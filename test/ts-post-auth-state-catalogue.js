// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The apps of ts-post-auth-state.qtest: apps whose post-auth functions give options, give none, or fail

const opt = (name, extra) => Object.assign({"type": "string", "display_name": name, "short_desc": name, "desc": name}, extra);

const app = (name, functions, rest) => ({
    "name": name,
    "display_name": name,
    "short_desc": name,
    "desc": name,
    "groups": ["Other"],
    "logo": "PHN2Zy8+",
    "logo_file_name": "test.svg",
    "logo_mime_type": "image/svg+xml",
    "rest": Object.assign({"data": "json", "url": "tsrest-" + name + "://conn.example.com"}, rest),
    "rest_modifiers": Object.assign({
        "options": {
            "first": opt("first", {}),
            "second": opt("second", {}),
            "fail": opt("fail", {}),
            "any": opt("any", {"type": "any"}),
            "secret": opt("secret", {"sensitive": true}),
        },
    }, functions),
});

const first = async () => ({"first": "1"});
const second = async () => ({"second": "2"});
const nothing = async () => undefined;

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        const failing = async (ctx) => {
            if (ctx.conn_opts.fail) {
                throw new Error("refused");
            }
            return {"second": "2"};
        };
        api.registerApp(app("state-two", {"set_options_post_auth": first, "set_options_post_auth_code": second}));
        api.registerApp(app("state-one", {"set_options_post_auth": first}));
        api.registerApp(app("state-code", {"set_options_post_auth_code": second}));
        const url = app("state-url", {"set_options_post_auth": async () => ({"url": "https://given.example.com"})});
        url.rest_modifiers.options.url = opt("url", {});
        api.registerApp(url);
        // apps whose function gives another URL than the app's own, or than the one in the option "address"
        const fixed = app("state-fixed", {"set_options_post_auth": async () => ({"url": "https://given.example.com"})},
            {"url": "https://fixed.example.com"});
        fixed.rest_modifiers.options.url = opt("url", {});
        api.registerApp(fixed);
        const option = app("state-option", {"set_options_post_auth": async (ctx) =>
            ({"url": ctx.conn_opts.address + "/api"}), "url_from_option": "address"});
        Object.assign(option.rest_modifiers.options, {"url": opt("url", {}), "address": opt("address", {})});
        option.rest_modifiers.required_options = "address";
        api.registerApp(option);
        const template = app("state-template", {"set_options_post_auth": first}, {"url": "https://{{site}}.example.com"});
        Object.assign(template.rest_modifiers, {"required_options": "site", "url_template_options": ["site"]});
        template.rest_modifiers.options.site = opt("site", {});
        api.registerApp(template);
        // an app with rules for its URLs: a part that is not shown, and a template
        // (the test starts the second one itself)
        for (const name of ["state-rules", "state-starting"]) {
            const rules = app(name, {}, {
                "url": undefined,
                "oauth2_grant_type": "authorization_code",
                "oauth2_auth_url": "https://{{site}}.example.com/authorize",
                "oauth2_token_url": "https://{{site}}.example.com/token",
            });
            Object.assign(rules.rest_modifiers, {
                "url_template_options": ["site"],
                "secret_url_path": "/links/([^/]+)",
            });
            rules.rest_modifiers.options.site = opt("site", {});
            api.registerApp(rules);
        }
        // an app whose connections get their URL from an option; the test starts it itself
        const early = app("state-early", {"url_from_option": "address"});
        Object.assign(early.rest_modifiers.options, {"url": opt("url", {}), "address": opt("address", {})});
        Object.assign(early.rest_modifiers, {"required_options": "address", "secret_url_path": "/links/([^/]+)"});
        api.registerApp(early);
        // the description of the app's connections says which server is the user's, and names the app in an error
        const server = app("state-server", {}, {"url": "https://fixed.example.com"});
        server.display_name = "State Server";
        server.rest_modifiers.options.url = opt("url", {});
        server.rest_modifiers.ping_response_errors = [{"path": "error", "message": "refused"}];
        api.registerApp(server);
        // the function gives what it finds in the option "second"
        api.registerApp(app("state-answer", {"set_options_post_auth": async (ctx) =>
            ({"first": String(ctx.conn_opts.second)})}, {
            "url": "https://rest.example.com",
            "oauth2_grant_type": "authorization_code",
            "oauth2_auth_url": "https://auth.example.com/authorize",
            "oauth2_token_url": "https://auth.example.com/token",
        }));
        api.registerApp(app("state-nothing", {"set_options_post_auth": nothing}));
        api.registerApp(app("state-first-nothing", {"set_options_post_auth": nothing,
            "set_options_post_auth_code": second}));
        api.registerApp(app("state-second-nothing", {"set_options_post_auth": first,
            "set_options_post_auth_code": nothing}));
        api.registerApp(app("state-fail", {"set_options_post_auth": first, "set_options_post_auth_code": failing}));
        api.registerApp(app("state-none", {}));
        api.registerApp(app("state-oauth", {"set_options_post_auth": first}, {
            "url": "https://rest.example.com",
            "oauth2_grant_type": "authorization_code",
            "oauth2_auth_url": "https://auth.example.com/authorize",
            "oauth2_token_url": "https://auth.example.com/token",
        }));
        // a login's function that counts its calls, gives values of the answer, and fails if the answer says so; the
        // address in the answer is given as the URL, which the app's own URL replaces
        let due_calls = 0;
        const due = app("state-due", {"set_options_post_auth": async (ctx) => {
            if (ctx.oauth2_answer.fail) {
                throw new Error("refused");
            }
            return {"first": String(++due_calls), "second": String(ctx.oauth2_answer.instance_url),
                "any": ctx.oauth2_answer.access_token + "/" + ctx.oauth2_answer.refresh_token,
                "url": ctx.oauth2_answer.instance_url, "headers": {"X-Due": "1"}};
        }}, {
            "url": "https://rest.example.com",
            "oauth2_grant_type": "authorization_code",
            "oauth2_auth_url": "https://auth.example.com/authorize",
            "oauth2_token_url": "https://auth.example.com/token",
        });
        due.rest_modifiers.options.url = opt("url", {});
        api.registerApp(due);
        // the same function for an app without a URL of its own: the address in the answer is the URL
        const open = app("state-due-open", due.rest_modifiers, Object.assign({}, due.rest, {"url": undefined}));
        api.registerApp(open);
    },
};
