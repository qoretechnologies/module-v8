# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
#
# Every shipped app makes a request for a workspace: one action of each app runs in the restricted program of a tenant,
# and a local server takes the place of all services.  An app without a row in tenant-app-calls.yaml fails the test, so
# that a new app gets one.  The cases are divided into parts, each with a file of its own.
# A row has: action and request (without an action: the general API call, which Qore makes), login (what this app needs
# in addition), answer (what this app reads from an answer in addition), sent (the requests), error (an app that wants
# more than this server's answers ends with an error after its request) and probe (see tenant-app-probe.qtest).
# Run with QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT set to the built catalogue (ts/dist/index.js).

%requires QUnit
%requires FsUtil
%requires HttpServer
%requires Mime
%requires Util
%requires json
%requires yaml
%requires v8
%requires ConnectionProvider
%requires DataProvider
%requires TypeScriptActionInterface

#! Stands in for all services: one answer has what the apps read
class AllServices inherits AbstractHttpRequestHandler {
    private {
        Mutex m();
        list<string> requests = ();
        #! what the answers of the app that is being tested have in addition
        *hash<auto> answer;

        const Item = {"id": "7", "name": "n1", "title": "t", "type": "t", "status": "ok", "key": "k", "value": "v",
            "url": "https://x.example.com", "email": "a@example.com", "token": "tk", "properties": {}};
        const Answer = Item + {"formId": "f1", "info": {"title": "t"}, "items": (Item,), "data": (Item,),
            "results": (Item,), "records": (Item,), "values": (("a",), ("1",)), "sheets": (), "contactGroups": (),
            "ok": True, "success": True, "access_token": "at", "expires_in": 3600, "token_type": "Bearer"};
        const XmlAnswer = "<Response xmlns=\"http://x.amazonaws.com/\"><ResponseMetadata><RequestId>r</RequestId>"
            "</ResponseMetadata></Response>";
    }

    hash<HttpResponseInfo> handleRequest(hash<auto> cx, hash<auto> hdr, *data body) {
        # the path starts with the name of the service (see TenantAppCallsTest::Catalogue)
        string request = hdr.method + " " + (cx.raw_path =~ x/^\/?([^?]*)/)[0];
        *hash<auto> add;
        {
            AutoLock al(m);
            push requests, request;
            add = answer;
        }
        # Amazon's services answer in JSON only to a request in JSON
        if (request =~ /amazonaws/ && hdr."content-type" !~ /json/) {
            return makeResponse(200, XmlAnswer, {"Content-Type": "text/xml", "Connection": "close"});
        }
        return makeResponse(200, make_json(Answer + add), {"Content-Type": MimeTypeJson, "Connection": "close"});
    }

    #! Starts the test of another app
    start(*hash<auto> answer) {
        AutoLock al(m);
        requests = ();
        self.answer = answer;
    }

    #! Returns the requests that arrived since the last call
    list<string> take() {
        AutoLock al(m);
        on_exit requests = ();
        return requests;
    }
}

class TenantAppCallsTest inherits QUnit::Test {
    public {
        #! the number of parts that the cases are divided into
        const Parts = 4;
    }

    private {
        #! the app with another name, as the catalogue has the app too
        const AppCode = "
const app_function = require(%s).default;
exports.default = (locale) => {
    const app = app_function(locale);
    const name = %s;
    // the file of the schemas is named relative to the built catalogue
    const swagger = (o) => o.swagger && {swagger: require('path').resolve(%s, o.swagger)};
    // Qore makes the general API call: it goes to the test's server, whatever address the app gives after the login
    const url = 'https://127.0.0.1:%d';
    const modifiers = {...app.rest_modifiers};
    const post_auth = modifiers.set_options_post_auth;
    if (post_auth) {
        const fix = (options) => options && options.url ? {...options, url} : options;
        modifiers.set_options_post_auth = (...args) => {
            const options = post_auth(...args);
            return options instanceof Promise ? options.then(fix) : fix(options);
        };
    }
    return {...app, ...swagger(app), name, rest: {...app.rest, ...swagger(app.rest), url},
        ...(app.rest_modifiers && {rest_modifiers: modifiers}),
        actions: app.actions.map((action) => ({...action, app: name}))};
};
";

        #! the catalogue of one app; the test's server takes the place of all services, whose names it gets in the path
        const Catalogue = "
(() => {
    // a library can give an address a second time, when it repeats the request
    const local = (url) => String(url).replace(/^https?:\\/\\/(?!127\\.0\\.0\\.1[:/])/, 'http://127.0.0.1:%d/');
    const send = globalThis.fetch;
    globalThis.fetch = (url, opts) => {
        return send(url instanceof Request ? new Request(local(url.url), url) : local(url), opts);
    };
    // the http and https modules of a restricted program cannot be changed: the libraries that use them are
    const modules = %s;
    const {Axios} = require(modules + '/axios');
    const axios_request = Axios.prototype.request;
    Axios.prototype.request = function (url, config) {
        const c = typeof url === 'string' ? {...config, url} : {...url};
        if (/^https?:/.test(c.url)) {
            c.url = local(c.url);
        } else {
            c.baseURL = local(c.baseURL || this.defaults.baseURL);
        }
        return axios_request.call(this, c);
    };
    const node_fetch = require(modules + '/node-fetch');
    const node_send = node_fetch.default;
    node_fetch.default = (url, opts) => node_send(local(url), opts);
    const amazon = require(modules + '/@smithy/node-http-handler').NodeHttpHandler.prototype;
    const {handle} = amazon;
    amazon.handle = function (request, options) {
        request.path = '/' + request.hostname + request.path;
        Object.assign(request, {protocol: 'http:', hostname: '127.0.0.1', port: %d});
        return handle.call(this, request, options);
    };
    const azure = require(modules + '/typed-rest-client/HttpClient').HttpClient.prototype;
    const prepare = azure._prepareRequest;
    azure._prepareRequest = function (method, url, headers) {
        return prepare.call(this, method, require('url').parse(local(url.href)), headers);
    };
    const telegram = require(modules + '/@cypress/request').Request.prototype;
    const {init} = telegram;
    telegram.init = function (options) {
        if (this.uri || this.url) {
            const url = this.uri || this.url;
            this.uri = local(url.href || url);
            delete this.url;
        }
        return init.call(this, options);
    };
    const catalogue = require(%s).actionsCatalogue;
    exports.actionsCatalogue = {
        registerAppActions(api) {
            catalogue.loadAppFromPath(api, %s);
        },
    };
})();
";

        #! the invented login of every app; the row of an app has what only this app needs
        const Login = {
            "token": "invented", "url": "https://tenant.example.com", "username": "u", "password": "p",
            "api_key": "k", "access_key_id": "AKIAINVENTED", "secret_access_key": "S", "region": "us-east-1",
            "domain": "tenant", "subdomain": "tenant", "customer_id": "1234567890", "developer_token": "d",
            "oauth2_client_id": "c", "oauth2_client_secret": "s", "client_id": "c", "client_secret": "s",
            "refresh_token": "r", "account_id": "a1", "cloud_id": "cl1", "instance_url": "https://tenant.example.com",
            "realm_id": "1", "shop": "tenant", "data_center": "us1", "server": "us1", "company_domain": "tenant",
            "instance_type": "sandbox", "environment": "sandbox",
        };

        #! the part of the cases that this file runs, from 1
        int part;
        *string dist;
        TmpDir tmp();
        AllServices services();
        HttpServer server;
        int port;
        int tls_port;
        Program governing;
        #! directory -> name
        hash<auto> apps;
        #! name -> row
        hash<auto> rows;
    }

    constructor(int part) : QUnit::Test(sprintf("tenant-app-calls-%d", part), "1.0", \ARGV) {
        self.part = part;
        dist = ENV.QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT ? dirname(ENV.QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT) : NOTHING;
        rows = parse_yaml(ReadOnlyFile::readTextFile(get_script_dir() + "/tenant-app-calls.yaml"));
        if (dist && is_file(dist + "/ts-app-dirs.yaml")) {
            apps = parse_yaml(ReadOnlyFile::readTextFile(dist + "/ts-app-dirs.yaml"));
            addTestCase("each app has a row", \rowsTest());
            addTestCase("the server is started", \setUpTest());
            foreach hash<auto> i in (apps.pairIterator()) {
                if ($# % Parts == part - 1 && rows{i.value}) {
                    addTestCase(i.value, \appTest(), (i.key, i.value));
                }
            }
        } else {
            addTestCase("the catalogue is built", sub () {
                testSkip("QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT does not name a built catalogue");
            });
        }
        set_return_value(main());
    }

    globalTearDown() {
        delete server;
    }

    private static writeFile(string file, string content) {
        File f();
        f.open2(file, O_CREAT | O_WRONLY | O_TRUNC, 0600);
        f.write(content);
    }

    rowsTest() {
        assertGt(0, apps.size());
        assertEq(sort(apps.values()), sort(keys rows));
    }

    setUpTest() {
        server = new HttpServer(<HttpServerOptionInfo>{});
        server.setDefaultHandler("services", services);
        port = server.addListener(<HttpListenerOptionInfo>{"node": "127.0.0.1", "service": 0}).port;
        # Qore makes the request of an app that has only the general API call, always with TLS
        string key = tmp.path + "/key.pem";
        string cert = tmp.path + "/cert.pem";
        writeFile(tmp.path + "/openssl.cnf", "[req]\ndistinguished_name = dn\n[dn]\n");
        assertEq(0, system(sprintf("openssl req -config %s/openssl.cnf -x509 -newkey rsa:2048 -keyout %s -out %s "
            "-days 1 -nodes -subj /CN=localhost 2>/dev/null", tmp.path, key, cert)), "openssl creates the certificate");
        tls_port = server.addListener(<HttpListenerOptionInfo>{
            "service": 0,
            "node": "127.0.0.1",
            "key": new SSLPrivateKey(ReadOnlyFile::readTextFile(key)),
            "cert": new SSLCertificate(ReadOnlyFile::readTextFile(cert)),
            "enable_h3": False,
        }).port;
        TenantActionRunner::setTenantContextResolver(*hash<auto> sub (AbstractConnection conn) {
            return {"tenant": "a", "connection": conn.name, "conn_opts": conn.getRealOptions()};
        });
%ifdef HAVE_SANDBOX_CALL_GOVERNED
        # the limits of a workspace, but the test's server has a private address
        governing = new Program(PO_NEW_STYLE | PO_NO_CHILD_PO_RESTRICTIONS | PO_NO_UNCONTROLLED_APIS
            | (PO_LOCKDOWN & ~(PO_NO_THREAD_CLASSES | PO_NO_NETWORK | PO_NO_DATABASE)));
        governing.parse("sub empty() {}", "governing");
        SandboxManager sm();
        sm.setEnforcementLevel(QSEL_TENANT_ISOLATION);
        sm.setFilesystemDefaultPolicy(False);
        sm.setNetworkDefaultPolicy(True);
        sm.setIsolationDomain("a");
        governing.setSandboxManager(sm);
%endif
    }

    #! Returns the call of a row; static, as a closure of a call holds nothing of the test
    private static code getCall(string app, hash<auto> row) {
        hash<auto> login = Login + row.login;
        return auto sub () {
            if (row.action) {
                hash<TsTenantContext> ctx({"tenant": "a", "connection": "workspace", "conn_opts": login});
                return TenantActionRunner::exec(ctx, app, row.action, row.request ?? {});
            }
            # an app without a function of its own: the general API call, which Qore makes
            TypeScriptAppRestConnection conn({
                "name": "workspace",
                "url": sprintf("tsrest-%s://", app.lwr()),
                "opts": {"token": "invented", "ssl_verify_cert": False} + row.login,
            });
            return conn.getDataProvider().getChildProviderEx(AbstractDataProvider::GenericApiCallChildName)
                .doRequest({"method": "GET", "path": "/general"});
        };
    }

    appTest(string dir, string name) {
        string app = "Test" + name;
        string base = tmp.path + "/" + dir;
        mkdir(base, 0700);
        writeFile(base + "/app.js", sprintf(AppCode, make_json(dist + "/apps/" + dir), make_json(app),
            make_json(dist), tls_port));
        string script = base + "/catalogue.js";
        string source = sprintf(Catalogue, port, make_json(realpath(dirname(dist) + "/node_modules")), port,
            make_json(dist + "/index.js"), make_json(base + "/app.js"));
        writeFile(script, source);
        JavaScriptProgramPool pool("var exports = {};\n" + source, script, sub (JavaScriptProgram pgm) {
            pgm.getGlobal().exports.actionsCatalogue.registerAppActions(TypeScriptActionInterface::getInterface());
        });
        TenantActionRunner::setCatalogue(script, (base, dist, realpath(dirname(dist) + "/node_modules")), pool);
        TypeScriptActionInterface::initApp(app, True);
        hash<auto> row = rows{name};
        # an app that is not started has no actions; the actions of some apps come only from the schemas of their
        # service, which are not part of the module
        assertEq((), (map $1.error + ": " + $1.description,
            DataProviderActionCatalog::getInitializationFailures((app,)),
            row.action || $1.error !~ /SCHEMAS-UNAVAILABLE$/) ?? (), "the app is registered");

        services.start(row.answer);
        *string error;
        try {
            code call = getCall(app, row);
%ifdef HAVE_SANDBOX_CALL_GOVERNED
            SandboxManager::callGoverned(call, governing);
%else
            call();
%endif
        } catch (hash<ExceptionInfo> ex) {
            error = ex.err + ": " + ex.desc;
        }
        list<string> requests = services.take();
        assertEq(row.sent ?? ("GET general",), requests, error);
        assertEq(row.error, error);
    }
}
