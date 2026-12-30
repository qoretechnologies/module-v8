# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
#
# The base of the tests of a shipped app through the module: a local server takes the place of the app's service, and the
# calls are made in the main system and in a workspace.
# Run with QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT set to the built catalogue (ts/dist/index.js).

%requires QUnit
%requires FsUtil
%requires HttpServer
%requires Mime
%requires Util
%requires json
%requires v8
%requires ConnectionProvider
%requires DataProvider
%requires TypeScriptActionInterface

#! Stands in for the service and keeps the requests
public class ShippedAppService inherits AbstractHttpRequestHandler {
    private {
        Mutex m();
        list<hash<auto>> requests = ();
    }

    hash<HttpResponseInfo> handleRequest(hash<auto> cx, hash<auto> hdr, *data body) {
        string path = cx.raw_path;
        auto data = body ? parse_json(binary_to_string(binary(body), "UTF-8")) : NOTHING;
        {
            AutoLock al(m);
            push requests, {"path": path, "method": hdr.method, "body": data};
        }
        *hash<auto> rv = getAnswer(hdr.method, path, data);
        # a client that takes a connection again while the server closes it would get an error
        int status = rv ? (remove rv.http_status) ?? 200 : 404;
        return makeResponse(status, make_json(rv ?? {"error": "NOT_FOUND"}),
            {"Content-Type": MimeTypeJson, "Connection": "close"});
    }

    #! Returns the answer to a request, or nothing for an unknown path; "http_status" gives another status than 200
    abstract *hash<auto> getAnswer(string method, string path, auto data);

    #! Returns the requests that arrived since the last call
    list<hash<auto>> take() {
        AutoLock al(m);
        on_exit requests = ();
        return requests;
    }
}

public class ShippedAppTest inherits QUnit::Test {
    private {
        #! the app with another name, as the catalogue has the app too
        const AppCode = "
const app_function = require('%s/apps/%s').default;
%s
exports.default = (locale) => {
    const app = app_function(locale);
    const name = '%s';
    return {...app, name, rest: {...app.rest, url: 'https://127.0.0.1:%d'},
        actions: app.actions.map((action) => ({...action, app: name}))};
};
";

        #! the catalogue of the app; the test's server takes the place of all services
        const Catalogue = "
(() => {
    const local = (url) => String(url).replace(/^https?:\\/\\/[^/]*/, 'http://127.0.0.1:%d');
    const send = globalThis.fetch;
    globalThis.fetch = (url, opts) => send(url instanceof Request ? url : local(url), opts);
    if (!(Symbol.for('qore.restricted.control') in globalThis)) {
        const http = require('http');
        const request = http.request;
        for (const m of [http, require('https')]) {
            m.request = (url, ...args) => {
                if (typeof url === 'string' || url instanceof URL) {
                    return request(local(url), ...args);
                }
                const opts = {...url, protocol: 'http:', host: '127.0.0.1', hostname: '127.0.0.1', port: %d};
                delete opts.agent;
                delete opts.agents;
                return request(opts, ...args);
            };
        }
    }
    const catalogue = require('%s/index.js').actionsCatalogue;
    exports.actionsCatalogue = {
        registerAppActions(api) {
            catalogue.loadAppFromPath(api, '%s/app.js');
        },
    };
})();
";

        #! the time limit of the host's calls, as in the module's own code
        const HostCode = "var exports = {};
async function runWithTimeout(call, delay) {
    const promise = typeof call === 'function' ? call() : call;
    if (!(promise instanceof Promise)) {
        return promise;
    }
    let timer;
    const limit = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('time limit')), delay);
    });
    return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}
";

        #! the directory of the app
        string dir;
        #! the name of the app in the test
        string app;
        ShippedAppService service;
        *string dist;
        TmpDir tmp();
        HttpServer server;
        JavaScriptProgramPool pool;
        Program governing;
        #! the callers: the main system, and a workspace if this Qore can govern a call
        list<string> callers = ("host",);
    }

    constructor(string name, string dir, ShippedAppService service, *string env_var)
            : QUnit::Test(name, "1.0", \ARGV) {
        self.dir = dir;
        self.service = service;
        app = "Test" + replace(dir, "-", "");
        dist = ENV.QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT ? dirname(ENV.QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT) : NOTHING;
        if (!dist || !is_dir(sprintf("%s/apps/%s", dist, dir)) || (env_var && !ENV{env_var})) {
            dist = NOTHING;
        }
%ifdef HAVE_SANDBOX_CALL_GOVERNED
        push callers, "workspace";
%endif
        addTestCase("the app is set up", \setUpTest());
    }

    globalTearDown() {
        delete server;
    }

    private static writeFile(string file, string content) {
        File f();
        f.open2(file, O_CREAT | O_WRONLY | O_TRUNC, 0600);
        f.write(content);
    }

    #! Returns JavaScript code that sends the requests of a library of the app to the server at the given port
    private string getSetupCode(int port) {
        return "";
    }

    private checkCatalogue() {
        if (!dist) {
            testSkip("the built catalogue or the schemas of the app are not set");
        }
    }

    setUpTest() {
        checkCatalogue();
        server = new HttpServer(<HttpServerOptionInfo>{});
        server.setDefaultHandler("service", service);
        int port = server.addListener(<HttpListenerOptionInfo>{"node": "127.0.0.1", "service": 0}).port;
        # a request of a schema's action uses TLS
        string key = tmp.path + "/key.pem";
        string cert = tmp.path + "/cert.pem";
        writeFile(tmp.path + "/openssl.cnf", "[req]\ndistinguished_name = dn\n[dn]\n");
        assertEq(0, system(sprintf("openssl req -config %s/openssl.cnf -x509 -newkey rsa:2048 -keyout %s -out %s "
            "-days 1 -nodes -subj /CN=localhost 2>/dev/null", tmp.path, key, cert)), "openssl creates the certificate");
        int tls_port = server.addListener(<HttpListenerOptionInfo>{
            "service": 0,
            "node": "127.0.0.1",
            "key": new SSLPrivateKey(ReadOnlyFile::readTextFile(key)),
            "cert": new SSLCertificate(ReadOnlyFile::readTextFile(cert)),
            "enable_h3": False,
        }).port;
        string script = tmp.path + "/catalogue.js";
        string source = sprintf(Catalogue, port, port, dist, tmp.path);
        writeFile(script, source);
        writeFile(tmp.path + "/app.js", sprintf(AppCode, dist, dir, getSetupCode(port), app, tls_port));
        pool = new JavaScriptProgramPool(HostCode + source, script, sub (JavaScriptProgram pgm) {
            pgm.getGlobal().exports.actionsCatalogue.registerAppActions(TypeScriptActionInterface::getInterface());
        });
        TenantActionRunner::setCatalogue(script, (tmp.path, dist, realpath(dirname(dist) + "/node_modules")), pool);
        TenantActionRunner::setTenantContextResolver(*hash<auto> sub (AbstractConnection conn) {
            return conn.name == "host" ? NOTHING
                : {"tenant": "a", "connection": conn.name, "conn_opts": conn.getRealOptions()};
        });
        TypeScriptActionInterface::initApp(app, True);
        # an app that is not started has no actions, and the test would check nothing
        assertEq((), keys map {$1.error + ": " + $1.description: True},
            DataProviderActionCatalog::getInitializationFailures((app,)), "the app and its actions are registered");
        assertGt(0, DataProviderActionCatalog::getActions(app).size(), "the app has actions");
%ifdef HAVE_SANDBOX_CALL_GOVERNED
        # the limits of a workspace, but the test's server has a private address
        governing = new Program(PO_NEW_STYLE | PO_NO_CHILD_PO_RESTRICTIONS | PO_NO_UNCONTROLLED_APIS
            | (PO_LOCKDOWN & ~(PO_NO_THREAD_CLASSES | PO_NO_NETWORK | PO_NO_DATABASE)));
        governing.parse("sub empty() {}", "governing");
        SandboxManager sm();
        sm.setEnforcementLevel(QSEL_TENANT_ISOLATION);
%ifdef HAVE_SANDBOX_RAW_DATASOURCE_POLICY
        sm.setRawDatasourcePolicy(False);
%endif
        sm.setFilesystemDefaultPolicy(False);
        sm.setNetworkDefaultPolicy(True);
        sm.setIsolationDomain("a");
        governing.setSandboxManager(sm);
%endif
    }

    #! Returns the provider of the app for a caller; static, as a closure of a call holds nothing of the test
    static AbstractDataProvider getProvider(string app, string caller) {
        TypeScriptAppRestConnection conn({
            "name": caller,
            "url": sprintf("tsrest-%s://", app.lwr()),
            "opts": {"token": "made-up", "ssl_verify_cert": False},
        } + (caller == "host" ? {"sandboxed": False} : {}));
        return conn.getDataProvider();
    }

    #! Makes a call; returns the result or the error, and the requests
    private hash<auto> run(string caller, code call) {
        service.take();
        hash<auto> rv = {};
        try {
%ifdef HAVE_SANDBOX_CALL_GOVERNED
            rv.result = caller == "workspace" ? SandboxManager::callGoverned(call, governing) : call();
%else
            rv.result = call();
%endif
        } catch (hash<ExceptionInfo> ex) {
            rv.error = ex.err + ": " + ex.desc;
        }
        rv.requests = service.take();
        if (m_options.verbose > 3) {
            printf("CALL %s -> %N\n", caller, rv);
            flush();
        }
        return rv;
    }
}
