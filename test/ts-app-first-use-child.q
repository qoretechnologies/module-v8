#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
# the child of ts-app-first-use.qtest: uses an app that no code of the process has used; prints the results as JSON

%modern
%no-child-restrictions

%requires v8
%requires ProviderIndexUtil
%requires ConnectionProvider
%requires DataProvider
%requires HttpServer
%requires RestClient
%requires json

%exec-class AppFirstUseChild

#! The service of the apps with a REST schema: answers each request with its path
class PathHandler inherits AbstractHttpRequestHandler {
    hash<HttpResponseInfo> handleRequest(HttpListenerInterface listener, Socket s, hash<auto> cx,
            hash<auto> hdr, *data b) {
        return <HttpResponseInfo>{
            "code": 200,
            "body": make_json({"id": cx.path ?? hdr.path, "values": ("one", "two")}),
            "hdr": {"Content-Type": "application/json"},
        };
    }
}

class AppFirstUseChild {
    public {
        #! the code of the callers: each function returns the result, or the error code
        const Source = "%modern
%requires RestClient
%requires TypeScriptActionInterface
%requires DataProvider
%requires ConnectionProvider
auto sub open(AbstractConnection conn, string action) {
    try {
        return conn.getDataProvider().getChildProviderEx(action).getName();
    } catch (hash<ExceptionInfo> ex) {
        return ex.err;
    }
}
auto sub names(AbstractConnection conn) {
    try {
        return (map 1, conn.getDataProvider().getChildProviderNames(), $1 =~ /^(action|incomplete)/).size();
    } catch (hash<ExceptionInfo> ex) {
        return ex.err;
    }
}
auto sub provider(AbstractConnection conn) {
    try {
        conn.getDataProvider();
        return \"provider\";
    } catch (hash<ExceptionInfo> ex) {
        return ex.err;
    }
}
# the uses of a connection, each with the error code if there is an error
hash<auto> sub uses(AbstractConnection conn) {
    hash<auto> h = {};
    foreach string use in (\"check\", \"client\", \"request\", \"own_check\") {
        try {
            switch (use) {
                # the check that a host makes for a sandboxed user
                case \"check\": conn.checkSandboxAccess(is_sandboxed()); h{use} = \"ok\"; break;
                case \"client\": h{use} = conn.get(False) ? \"ok\" : \"none\"; break;
                case \"request\":
                    h{use} = conn.getDataProvider().getChildProviderEx(\"action1\").doRequest({});
                    break;
                # the check that the connection makes for its caller
                case \"own_check\": conn.checkSandboxAccess(); h{use} = \"ok\"; break;
            }
        } catch (hash<ExceptionInfo> ex) {
            h{use} = ex.err;
        }
    }
    return h;
}
# the action's name in the information that the tenant runner gives, or the error code
auto sub info(string action_app, string action) {
    try {
        return call_static_method(\"TypeScriptActionInterface::TenantActionRunner\", \"getActionInfo\",
            <TsTenantContext>{\"tenant\": \"first-use\"}, action_app, action).action;
    } catch (hash<ExceptionInfo> ex) {
        return ex.err;
    }
}
bool sub is_sandboxed() {
    return SandboxManager::isRestricted();
}
# the functions of the module that return a provider, called directly; the connection is the caller's own
hash<auto> sub direct(string app, string how) {
    hash<auto> h = {};
    try {
        AbstractDataProvider prov;
        string scheme = \"tsrest-\" + app.lwr();
        # only the request, without the list of the actions
        bool request_only = how =~ /-request$/;
        how =~ s/-request$//;
        # the lookup starts the app: these functions and the class of the connection need it
        if (how != \"app\") {
            ConnectionSchemeCache::getSchemeEx(scheme);
        }
        switch (how) {
            case \"app\":
                prov = TypeScriptActionInterface::TypeScriptActionInterface::getAppDataProvider(app);
                break;
            case \"own\":
                prov = TypeScriptActionInterface::TypeScriptActionInterface::getDataProvider(app.lwr(),
                    new TypeScriptActionInterface::TypeScriptAppRestConnection({
                        \"name\": \"own\",
                        \"url\": scheme + \"://app.example.com\",
                    }));
                break;
            case \"rest\":
                prov = TypeScriptActionInterface::TypeScriptActionInterface::getDataProvider(app.lwr(),
                    new RestClient::RestConnection({\"name\": \"own\", \"url\": \"rest://app.example.com\"}));
                break;
        }
        h.provider = \"provider\";
        if (!request_only) {
            h.names = (map 1, prov.getChildProviderNames(), $1 =~ /^action/).size();
        }
        h.request = prov.getChildProviderEx(\"action1\").doRequest({});
    } catch (hash<ExceptionInfo> ex) {
        h{h.provider ? \"request\" : \"provider\"} = ex.err;
        h.text = ex.desc;
    }
    return h;
}
# the uses of providers that the caller got from other code
hash<auto> sub handed(AbstractDataProvider prov, hash<auto> actions) {
    hash<string, code> todo = {
        \"names\": auto sub () { return (map 1, prov.getChildProviderNames(), $1 =~ /^action/).size(); },
        \"summary\": auto sub () {
            return (map 1, prov.getChildProviderSummaryInfo(), $1.name =~ /^action/).size();
        },
        \"child\": auto sub () { return prov.getChildProviderEx(\"action1\").getName(); },
        \"function\": auto sub () { return actions.action1.doRequest({}); },
        \"schema\": auto sub () { return actions.list.doRequest({}).id; },
        \"values\": auto sub () { return map $1.value, actions.pick.getReferenceData(\"opt\", {}); },
        \"generic\": auto sub () {
            AbstractDataProvider api = prov.getChildProviderEx(AbstractDataProvider::GenericApiCallChildName);
            return api.doRequest({\"method\": \"GET\", \"path\": \"/generic\"}).body.id;
        },
    };
    hash<auto> h = {};
    foreach hash<auto> i in (todo.pairIterator()) {
        try {
            h{i.key} = i.value();
        } catch (hash<ExceptionInfo> ex) {
            h{i.key} = ex.err;
            h.text{i.key} = ex.desc;
        }
    }
    return h;
}
# the root provider's list of the apps, and an app's provider from it
hash<auto> sub listing(string app, AbstractDataProvider root) {
    hash<auto> h = {};
    try {
        h.root = (map $1.name, root.getChildProviderSummaryInfo(), $1.name == app.lwr())[0];
        h.child = root.getChildProviderEx(app.lwr()).getName();
    } catch (hash<ExceptionInfo> ex) {
        h{h.root ? \"child\" : \"root\"} = ex.err;
        h.text = ex.desc;
    }
    return h;
}
# the tenant runner's functions that take the name of an app
hash<auto> sub runner(string app, string other) {
    hash<TypeScriptActionInterface::TsTenantContext> ctx(<TypeScriptActionInterface::TsTenantContext>{
        \"tenant\": \"first-use\",
    });
    hash<string, code> todo = {
        \"info\": auto sub () {
            return TypeScriptActionInterface::TenantActionRunner::getActionInfo(ctx, app, \"action1\").action;
        },
        \"exec\": auto sub () {
            return TypeScriptActionInterface::TenantActionRunner::exec(ctx, app, \"action1\", {});
        },
        # an API action, so that nothing is started: the error of an app that the caller can use names the action
        \"events\": auto sub () {
            return TypeScriptActionInterface::TenantActionRunner::startEvents(ctx, app, \"action1\");
        },
        # the same action: it is not a trigger, so that no poll is started
        \"supports\": auto sub () {
            return TypeScriptActionInterface::TenantActionRunner::supportsPoll(app, \"action1\");
        },
        \"poll\": auto sub () {
            return TypeScriptActionInterface::TenantActionRunner::startPoll(ctx, app, \"action1\", NOTHING, NOTHING,
                <TypeScriptActionInterface::TsTenantPollOptions>{});
        },
        # a call that the caller makes itself, with the function of the app and the name of the other one
        \"dispatch\": auto sub () {
            return TypeScriptActionInterface::TenantActionRunner::dispatch(
                new RestClient::RestConnection({\"name\": \"own\", \"url\": \"rest://app.example.com\"}),
                <TypeScriptActionInterface::AsyncCallInfo>{
                    \"key\": \"app-\" + app + \"-action1-api_function\",
                    \"app\": other,
                    \"type\": \"api_function\",
                    \"label\": \"own call\",
                    \"async_call\": auto sub () {},
                });
        },
    };
    hash<auto> h = {};
    foreach hash<auto> i in (todo.pairIterator()) {
        try {
            h{i.key} = i.value();
        } catch (hash<ExceptionInfo> ex) {
            h{i.key} = ex.err;
            h.text{i.key} = ex.desc;
        }
    }
    return h;
}
auto sub summary(AbstractConnection conn) {
    try {
        return (map 1, conn.getDataProvider().getChildProviderSummaryInfo(), $1.name =~ /^(action|incomplete)/).size();
    } catch (hash<ExceptionInfo> ex) {
        return ex.err;
    }
}
";
    }

    private {
        Program sandboxed;
        Program trusted;
    }

    constructor() {
        string scenario = shift ARGV;
        # the only apps of the process, if they are given
        *string app = shift ARGV;
        *string other = shift ARGV;
        *string another = shift ARGV;
        # the apps are in the data index before the module is loaded
        list<string> apps = app ? (app,) + (other ? (other,) : ()) + (another ? (another,) : ())
            : ("FirstUse", "FirstUseIncomplete") + (map "FirstUse" + ($1 + 1), xrange(6));
        map ProviderIndexUtil::addAppToCache({
            "name": $1,
            "scheme": "tsrest-" + $1.lwr(),
            "display_name": $1,
            "short_desc": $1,
            "desc": $1,
        }), apps;
        load_module("TypeScriptActionInterface");

        trusted = new Program(PO_NEW_STYLE | PO_NO_CHILD_PO_RESTRICTIONS);
        trusted.parse(Source, "trusted");
        sandboxed = new Program(PO_NEW_STYLE | PO_NO_CHILD_PO_RESTRICTIONS);
        sandboxed.parse(Source, "sandboxed");
        SandboxManager sm();
        # with a Qore that has isolation domains, the sandbox has its own, as a host gives it
        if (V8::SandboxCapture::hasIsolationDomains()) {
            call_object_method(sm, "setIsolationDomain", "first-use");
        }
        sandboxed.setSandboxManager(sm);

        # assigned member by member: a literal's inferred value type would refuse the later members
        hash<auto> rv = {};
        rv.before = 0;
        map rv.before += registered($1), apps;
        switch (scenario) {
            case "open": {
                AbstractConnection conn = connection("FirstUse");
                rv.first = sandboxed.callFunction("open", conn, "action1");
                rv.second = sandboxed.callFunction("open", conn, "action25");
                rv.trusted = trusted.callFunction("open", conn, "action1");
                break;
            }
            case "names":
            case "summary": {
                AbstractConnection conn = connection("FirstUse");
                rv.first = sandboxed.callFunction(scenario, conn);
                rv.trusted = trusted.callFunction(scenario, conn);
                break;
            }
            case "trusted-open":
            case "trusted-catalogue":
            case "trusted-init":
            case "trusted-init-action":
            case "trusted-check": {
                AbstractConnection conn = connection("FirstUse");
                Class tsai = Class::forName("TypeScriptActionInterface::TypeScriptActionInterface");
                switch (scenario) {
                    case "trusted-catalogue": DataProviderActionCatalog::getAppEx("FirstUse"); break;
                    case "trusted-init": call_static_method_args(tsai.getName(), "initApp", ("FirstUse", True)); break;
                    case "trusted-init-action":
                        call_static_method_args(tsai.getName(), "initAppAction", ("FirstUse", "action7"));
                        break;
                    case "trusted-check": call_static_method_args(tsai.getName(), "checkAppActions", ("FirstUse",));
                        break;
                }
                rv.first = trusted.callFunction("open", conn, "action1");
                rv.sandboxed = sandboxed.callFunction("open", conn, "action1");
                break;
            }
            case "concurrent-mixed": rv.rounds = concurrent(4); break;
            case "concurrent-sandboxed": rv.rounds = concurrent(8); break;
            case "concurrent-trusted": rv.rounds = concurrent(0); break;
            case =~ /^named-/:
                rv += named(scenario =~ /^named-sandboxed/ ? sandboxed : trusted,
                    scenario =~ /-sandboxed$/ ? sandboxed : trusted);
                break;
            case "failed": rv += failed(); break;
            case "uncontrolled": rv += uncontrolled(app); break;
            case "neighbor": {
                # the catalogue starts the app that declares uncontrolled I/O; the other app declares that it checks it
                rv.started = DataProviderActionCatalog::getAppEx(app).name;
                rv += uncontrolled(other);
                break;
            }
            case "replaced": rv += replaced(); break;
            case "unstarted": rv += unstarted(app, other); break;
            case "direct": rv += direct(app, other); break;
            case "handed": rv += handed(app, other, another); break;
            case "listing":
            case "runner": {
                setResolver();
                list<auto!> args = (app,);
                if (scenario == "listing") {
                    # the factory refuses sandboxed code the root provider: trusted code gives it to the callers
                    args += DataProvider::getFactoryObjectFromString("ts-actions{}");
                } else {
                    # the lookup starts the other app
                    connection(other);
                    args += other;
                }
                # the sandboxed call starts the app
                rv.started_before = registered(app);
                rv.sandboxed = sandboxed.callFunctionArgs(scenario, args);
                rv.trusted = trusted.callFunctionArgs(scenario, args);
                rv.sandboxed_again = sandboxed.callFunctionArgs(scenario, args);
                break;
            }
        }
        if (!rv.registered) {
            rv.registered = registered("FirstUse");
        }
        # initializes every app, also the one with the action that the catalogue refuses
        rv.failures = (map 1, DataProviderActionCatalog::getInitializationFailures(),
            $1.app != "FirstUseIncomplete").size();
        printf("%s\n", make_json(rv));
    }

    private AbstractConnection connection(string app, *hash<auto> opts) {
        string scheme = "tsrest-" + app.lwr();
        return ConnectionSchemeCache::getSchemeEx(scheme).cls.newObject({
            "name": "first-use",
            "url": scheme + "://app.example.com",
        } + (opts ? {"opts": opts} : {}));
    }

    #! the number of actions of the app in the catalogue; initializes nothing
    private int registered(string app) {
        return (map $1, DataProviderActionCatalog::getActionsNoInit(app), $1.action =~ /^(action|incomplete)/).size();
    }

    #! eight callers, some of them sandboxed, each open an action of an app at the same time; a new app in each round
    private list<auto> concurrent(int sandboxed_count) {
        list<auto> rounds = ();
        for (int round = 1; round <= 6; ++round) {
            string app = "FirstUse" + round;
            AbstractConnection conn = connection(app);
            Counter start(1);
            Counter done(8);
            Mutex lck();
            hash<string, int> calls;
            for (int i = 0; i < 8; ++i) {
                string action = i % 2 ? "action25" : "action1";
                background sub (Program p) {
                    on_exit done.dec();
                    start.waitForZero();
                    auto result = p.callFunction("open", conn, action);
                    AutoLock al(lck);
                    ++calls{result == action ? "found" : result.toString()};
                }(i < sandboxed_count ? sandboxed : trusted);
            }
            start.dec();
            done.waitForZero();
            rounds += {
                "app": app,
                "calls": calls,
                "trusted": trusted.callFunction("open", conn, "action1"),
                "registered": registered(app),
            };
        }
        return rounds;
    }

    #! two actions of an app are named one after the other, and the app is used then
    /** For one pair of callers in each process: see namedTest() in ts-app-first-use.qtest
    */
    private hash<auto> named(Program first, Program second) {
        string app = "FirstUse1";
        hash<auto> h = {};
        h.before = registered(app);
        h.first = first.callFunction("info", app, "action7");
        h.count = registered(app);
        h.second = second.callFunction("info", app, "action3");
        h.unknown = second.callFunction("info", app, "action99");
        AbstractConnection conn = connection(app);
        h.opened = second.callFunction("open", conn, "action25");
        h.names = first.callFunction("names", conn);
        h.registered = registered(app);
        return h;
    }

    #! an app that declares I/O that a sandbox does not control
    private hash<auto> uncontrolled(string app) {
        setResolver();
        AbstractConnection conn = connection(app);
        return {
            "sandboxed": sandboxed.callFunction("uses", conn),
            "trusted": trusted.callFunction("uses", conn),
            "registered": registered(app),
        };
    }

    #! the sandboxed calls run for this tenant, which has the isolation domain of the sandbox
    private setResolver() {
        call_static_method("TypeScriptActionInterface::TenantActionRunner", "setTenantContextResolver",
            *hash<auto> sub (AbstractConnection conn) {
                if (SandboxManager::isRestricted()) {
                    return {"tenant": "first-use", "connection": conn.name, "conn_opts": conn.getRealOptions()};
                }
            });
    }

    #! the functions of the module that return a provider, called directly by both callers
    private hash<auto> direct(string app, string how) {
        setResolver();
        # assigned member by member: a literal's inferred value type would refuse the later members
        hash<auto> rv = {};
        # the sandboxed call starts the app
        rv.started_before = registered(app);
        rv.sandboxed = sandboxed.callFunction("direct", app, how);
        rv.trusted = trusted.callFunction("direct", app, how);
        # the app has started
        rv.sandboxed_again = sandboxed.callFunction("direct", app, how);
        return rv;
    }

    #! providers that trusted code gives to sandboxed code; the app has a REST schema and a service in this process
    /** @param app the app
        @param how the connection of the providers: "own": one of the app, "rest": a REST connection, which does not
        check the app itself
        @param other another app, which sandboxed code may use
    */
    private hash<auto> handed(string app, string how, *string other) {
        HttpServer server();
        on_exit server.stop();
        server.setDefaultHandler("path", new PathHandler());
        # the connections of the apps use HTTPS; the test has made the key and the certificate
        string dir = dirname(getenv("QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT"));
        SSLPrivateKey key(ReadOnlyFile::readTextFile(dir + "/key.pem"));
        SSLCertificate cert(ReadOnlyFile::readTextFile(dir + "/cert.pem"));
        int port = server.addListener(<HttpListenerOptionInfo>{"node": "127.0.0.1", "service": 0, "key": key,
            "cert": cert, "enable_h3": False}).port;
        # the catalogue reads it when it loads the app
        setenv("FIRST_USE_URL", sprintf("https://127.0.0.1:%d", port));
        setResolver();
        SandboxManager sm = sandboxed.getSandboxManager();
        sm.setNetworkDefaultPolicy(True);
        AbstractConnection conn = connection(app, {"ssl_verify_cert": False});
        AbstractDataProvider prov = how == "own"
            ? conn.getDataProvider()
            : call_static_method("TypeScriptActionInterface::TypeScriptActionInterface", "getDataProvider", app.lwr(),
                new RestConnection({
                    "name": "rest",
                    "url": sprintf("rests://127.0.0.1:%d", port),
                    "opts": {"ssl_verify_cert": False},
                }));
        hash<auto> actions = {};
        map actions{$1} = prov.getChildProviderEx($1), ("action1", "list", "pick");
        hash<auto> rv = {};
        rv.sandboxed = sandboxed.callFunction("handed", prov, actions);
        rv.trusted = trusted.callFunction("handed", prov, actions);
        if (!other) {
            return rv;
        }
        # another name in the public member does not make it another app; the sandboxed code uses the other app before:
        # one that is not started is refused, too.  It uses the app's provider without a connection: its connections can
        # be refused with those of all apps of the module, as an app with uncontrolled I/O is started
        rv.other = sandboxed.callFunction("direct", other, "app");
        actions.list.app = other;
        hash<auto> renamed = sandboxed.callFunction("handed", prov, actions);
        rv.renamed = renamed.schema;
        rv.renamed_text = renamed.text.schema;
        return rv;
    }

    #! an app that is removed and registered again with another declaration
    private hash<auto> replaced() {
        string app = "FirstUseReplaced";
        string cls = "TypeScriptActionInterface::TypeScriptActionInterface";
        list<AbstractConnection> conns = ();
        code add = sub (bool external_io) {
            object pool = Class::forName("JavaScriptProgramPool").newObject("var exports = {};", app + ".js",
                sub (V8::JavaScriptProgram pgm) {});
            call_static_method_args(cls, "registerApp", ({
                "name": app, "display_name": app, "short_desc": app, "desc": app, "groups": ("Other",),
                "logo": make_base64_string("<svg/>"), "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
                "dynamic": True, "rest": {"data": "json", "url": "tsrest-" + app.lwr() + "://app.example.com"},
            } + (external_io ? {"external_io": True} : {}), pool));
            conns += connection(app);
        };
        code uses = list<auto> sub () {
            return map $1{"check", "client"}, (map sandboxed.callFunction("uses", $1), conns);
        };
        hash<auto> rv = {};
        add(True);
        rv.declared = uses();
        call_static_method_args(cls, "deregisterDynamicApp", (app,));
        rv.removed = map $1.request, (map sandboxed.callFunction("uses", $1), conns);
        add(False);
        rv.not_declared = uses();
        call_static_method_args(cls, "deregisterDynamicApp", (app,));
        add(True);
        # a connection of the app that was registered first; nothing else has used the app that is registered now
        rv.first_provider = sandboxed.callFunction("provider", conns[0]);
        rv.declared_again = uses();
        return rv;
    }

    #! a deserialized connection of an app that was not started; the names of both apps have the same length
    private hash<auto> unstarted(string app, string other) {
        string data = Serializable::serialize(connection(app)).toHex();
        foreach hash<auto> i in ({app: other, app.lwr(): other.lwr()}.pairIterator()) {
            data = replace(data, binary(i.key).toHex(), binary(i.value).toHex());
        }
        AbstractConnection conn = Serializable::deserialize(parse_hex_string(data));
        # assigned member by member: a literal's inferred value type would refuse the later members
        hash<auto> rv = {};
        rv.other_before = registered(other);
        rv.sandboxed = sandboxed.callFunction("provider", conn);
        rv.trusted = trusted.callFunction("provider", conn);
        rv.names = trusted.callFunction("names", conn);
        return rv;
    }

    #! an app with an action that the catalogue refuses
    private hash<auto> failed() {
        hash<auto> rv = {};
        AbstractConnection conn = connection("FirstUseIncomplete");
        rv.sandboxed_other = sandboxed.callFunction("open", conn, "action1");
        rv.sandboxed_names = sandboxed.callFunction("names", conn);
        rv.sandboxed_failed = sandboxed.callFunction("open", conn, "incomplete");
        rv.trusted_first = trusted.callFunction("open", conn, "action1");
        rv.trusted_second = trusted.callFunction("open", conn, "action1");
        # the complete definition of the action
        try {
            Class pool = Class::forName("JavaScriptProgramPool");
            pool.newObject("exports = {'fix': (api) => api.registerAction({"
                "'app': 'FirstUseIncomplete', 'action': 'incomplete', 'display_name': 'incomplete', "
                "'short_desc': 'incomplete', 'desc': 'incomplete', 'action_code': 2, "
                "'api_function': async () => ({})})};", "fix.js", sub (V8::JavaScriptProgram pgm) {
                    pgm.getGlobal().exports.fix(call_static_method(
                        "TypeScriptActionInterface::TypeScriptActionInterface", "getInterface"));
                });
            rv.corrected = "ok";
        } catch (hash<ExceptionInfo> ex) {
            rv.corrected = ex.err + ": " + ex.desc;
        }
        rv.trusted_corrected = trusted.callFunction("open", conn, "incomplete");
        rv.sandboxed_corrected = sandboxed.callFunction("open", conn, "incomplete");
        rv.registered = registered("FirstUseIncomplete");
        return rv;
    }
}
