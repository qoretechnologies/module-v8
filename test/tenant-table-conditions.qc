# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
#
# The records of the shipped apps with tables, for a tenant and for the host: an update and a delete are refused before
# the app's function for it is called, with and without a condition; a search, a create and an upsert reach the app.
# Each tenant-table-conditions-<n>.qtest runs a part of the apps.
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

#! Stands in for all services and keeps the requests; it also gets a request for each call of a record function
class TableService inherits AbstractHttpRequestHandler {
    private {
        Mutex m();
        list<string> requests = ();
    }

    hash<HttpResponseInfo> handleRequest(hash<auto> cx, hash<auto> hdr, *data body) {
        {
            AutoLock al(m);
            requests += sprintf("%s %s %s", hdr.method, cx.raw_path,
                body ? binary_to_string(binary(body), "UTF-8") : "");
        }
        # a client that takes a connection again while the server closes it would get an error
        return makeResponse(200, "{}", {"Content-Type": MimeTypeJson, "Connection": "close"});
    }

    #! returns the requests that arrived since the last call
    list<string> take() {
        AutoLock al(m);
        on_exit requests = ();
        return requests;
    }
}

public class TenantTableConditionsTest inherits QUnit::Test {
    private {
        #! the directories of the shipped apps with tables
        const Apps = ("active-campaign", "airtable", "asana", "attio", "bamboohr", "baserow", "clickup", "freshdesk",
            "google-sheets", "hubspot", "jira", "mailchimp", "monday", "netsuite", "nocodb", "notion", "pipedrive",
            "quickbooks", "seatable", "shopify", "supabase", "trello", "zendesk", "zohocrm");

        #! the number of the parts
        const Parts = 4;

        #! the apps that support conditions in an update and a delete, by directory; their own tests cover them
        const ConditionApps = {};

        #! apps whose own search conditions do not include a comparison of a field with a value
        const OwnConditions = {
            "google-sheets": True,
        };

        #! the options that an app requires for an upsert
        const UpsertOptions = {
            "attio": {"matching_attribute": "name"},
            "hubspot": {"idProperty": "name"},
        };

        #! the search options that an app requires
        const SearchOptions = {
            "google-sheets": {"sheet_id": "made-up"},
        };

        #! an app of the catalogue, with a name of its own as the catalogue has the app too, whose table has a fixed
        #! name and fixed fields; each record function tells the service that it was called and then runs
        const App = "
const app_function = require('%s/apps/%s').default;
exports.default = (locale) => {
    const app = app_function(locale);
    const name = '%s';
    const rv = {...app, name,
        rest: {...app.rest, url: 'http://127.0.0.1:%d'},
        // single actions with the names of the record functions
        actions: ['update_records', 'delete_records'].map((action) => ({app: name, action, action_code: 2,
            display_name: action, short_desc: action, desc: action, options: {}, api_function: async () => {
                await fetch('http://127.0.0.1:%d/action/' + action, {method: 'POST'});
                return 'done';
            }})),
        // the test gives a value for each option of the app itself
        rest_modifiers: {...app.rest_modifiers, set_options_post_auth: undefined,
            set_options_post_auth_code: undefined},
        get_table_list: async () => ['items'],
        get_record_type: async () => ({type: 'hash', fields: Object.fromEntries(['id', 'name'].map((n) => [n,
            {type: '*string', display_name: n, short_desc: n, desc: n}]))}),
    };
    for (const f of ['search_records', 'create_records', 'update_records', 'upsert_records', 'delete_records']) {
        if (app[f]) {
            rv[f] = async (...args) => {
                await fetch('http://127.0.0.1:%d/called/' + f, {method: 'POST', body: JSON.stringify(args.slice(1))});
                return app[f](...args);
            };
        }
    }
    // the tables do not need the schemas
    for (const key of ['initialization_error', 'schema_metadata', 'swagger', 'swagger_schema_map', 'openapi',
        'openapi_schema_map']) {
        delete rv[key];
    }
    return rv;
};
";

        #! the catalogue of the apps; the test's server takes the place of all services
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
            for (const app of %s) {
                catalogue.loadAppFromPath(api, '%s/' + app + '.js');
            }
        },
    };
})();
";

        #! the time limit of the host's calls, as in the module's own code: a promise that is ready does not wait for
        #! the timer
        const HostCode = "var exports = {};
async function runWithTimeout(call, delay) {
    const promise = typeof call === 'function' ? call() : call;
    if (!(promise instanceof Promise)) {
        return promise;
    }
    await Promise.race([promise, null]).catch(() => null);
    let timer;
    const limit = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('time limit')), delay);
    });
    return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}
";

        #! the code of the callers
        const CallerCode = "
%requires DataProvider
%requires TypeScriptActionInterface
auto sub call(object conn, string op, auto cond, auto opts) {
    object prov = conn.getDataProvider().getChildProviderEx('tables').getChildProviderEx('items');
    hash<auto> rec = {'id': '1', 'name': 'new'};
    hash<auto> set = {'name': 'new'};
    hash<auto> all_opts = (exists cond ? {'where_cond': cond} : {}) + (opts ?? {});
    switch (op) {
        case 'update': return exists cond || opts ? prov.updateRecords(set, cond, opts) : prov.updateRecords(set);
        case 'delete': return exists cond || opts ? prov.deleteRecords(cond, opts) : prov.deleteRecords();
        case 'update options': return prov.updateRecordsWithOptions({'set': set} + all_opts);
        case 'delete options': return prov.deleteRecordsWithOptions(all_opts);
        case 'update async': return prov.updateRecordsAsync(set, cond, opts).get(1m);
        case 'delete async': return prov.deleteRecordsAsync(cond, opts).get(1m);
        case 'search': return map $1, prov.searchRecords(cond, opts);
        case 'create': return prov.createRecord(rec, opts);
        case 'upsert': return prov.upsertRecord(rec, opts);
    }
}
auto sub action(object conn, string name) {
    return conn.getDataProvider().getChildProviderEx(name).doRequest();
}
auto sub run(auto ctx, string app, string action, auto cond, auto opts) {
    return TypeScriptActionInterface::TenantActionRunner::exec(ctx, app, action, {'table': 'items'}
        + (action == 'update' ? {'set': {'name': 'new'}} : {}) + (exists cond ? {'where': cond} : {})
        + (action =~ /^(create|upsert)$/ ? {'records': {'id': '1', 'name': 'new'}} : {})
        + (opts ? {'options': opts} : {}));
}
";

        #! the code of the callers that make the module's internal call of an app's function themselves
        const RawCode = "
auto sub raw(object conn, string app, string form, string type, softlist<auto> args) {
    object prov = conn.getDataProvider().getChildProviderEx('tables').getChildProviderEx('items');
    string key = sprintf('app-%s-%s', app, type);
    hash<AsyncCallInfo> own = <AsyncCallInfo>{'key': key, 'app': app, 'type': type, 'label': 'own',
        'async_call': auto sub () { return 'own function'; }};
    switch (form) {
        case 'own': break;
        case 'type': own.type = 'other'; break;
        case 'search': own.type = 'search_records'; break;
        case 'action': own.action = type; own.type = 'api_function'; break;
        case 'get': return TypeScriptActionDataProviderBase::getAsyncValueArgs(NOTHING,
            TypeScriptActionInterface::getCall(key), args);
        case 'exec': return TypeScriptActionDataProviderBase::execAsyncValueArgs(NOTHING,
            TypeScriptActionInterface::getCall(key), args);
        case 'direct': return TypeScriptActionDataProviderBase::execAsyncValueDirect(NOTHING,
            TypeScriptActionInterface::getCall(key), args);
        case 'function': {
            auto rv = call_function_args(TypeScriptActionInterface::getCall(key).async_call, args);
            return rv instanceof JavaScriptPromise ? rv.wait() : rv;
        }
    }
    return TypeScriptActionDataProviderBase::getAsyncValueArgs(prov, own, args);
}
";

        #! the forms of a call that only the host can make, and those that the caller builds alone
        const HostForms = ("get", "exec", "direct", "function");
        const OwnForms = ("own", "type", "search", "action");

        const Operations = ("update", "delete");

        #! host code, a tenant's code with its connection, and a tenant's code that calls the runner directly
        const Callers = ("host", "7-a", "runner");

        #! the apps of this part
        list<string> apps;
        *string dist;
        TmpDir tmp();
        HttpServer server;
        TableService service();
        JavaScriptProgramPool pool;
        #! the names of the apps by directory
        hash<string, string> names;
        hash<string, hash<string, TypeScriptAppRestConnection>> conns;
        Program host_code;
        Program tenant_code;
    }

    #! @param part the part of the apps to run, from 1 to @ref Parts
    constructor(int part) : QUnit::Test(sprintf("TenantTableConditions, part %d", part), "1.0", \ARGV) {
        apps = map $1, Apps, $# % Parts == part - 1;
        dist = ENV.QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT ? dirname(ENV.QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT) : NOTHING;
        if (!dist || !is_dir(dist + "/apps/jira")) {
            dist = NOTHING;
        }
        addTestCase("the apps with tables", \appsTest());
        addTestCase("the apps are set up", \setUpTest());
        foreach string app in (apps) {
            addTestCase(app + ": with a condition", \conditionTest(), app);
            addTestCase(app + ": without a condition", \noConditionTest(), app);
            addTestCase(app + ": own calls of the app's functions", \ownCallTest(), app);
            addTestCase(app + ": other calls", \otherTest(), app);
        }
        addTestCase("own calls through the in-process pool", \poolTest());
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

    private checkCatalogue() {
        if (!dist) {
            testSkip("QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT is not set to a built catalogue");
        }
    }

    #! an app that gets tables must be added here
    appsTest() {
        checkCatalogue();
        Dir d();
        d.chdir(dist + "/apps");
        assertEq(Apps, sort(select d.listDirs(), is_file(sprintf("%s/apps/%s/index.js", dist, $1))
            && ReadOnlyFile::readTextFile(sprintf("%s/apps/%s/index.js", dist, $1)) =~ /\b(update|delete)_records\b/));
    }

    setUpTest() {
        checkCatalogue();
        server = new HttpServer(<HttpServerOptionInfo>{});
        server.setDefaultHandler("service", service);
        int port = server.addListener(<HttpListenerOptionInfo>{"node": "127.0.0.1", "service": 0}).port;
        string script = tmp.path + "/catalogue.js";
        string source = sprintf(Catalogue, port, port, dist, make_json(apps), tmp.path);
        writeFile(script, source);
        map writeFile(sprintf("%s/%s.js", tmp.path, $1), sprintf(App, dist, $1, getName($1), port, port, port)), apps;
        list<string> registered = ();
        pool = new JavaScriptProgramPool(HostCode + source,
            script, sub (JavaScriptProgram pgm) {
                pgm.getGlobal().exports.actionsCatalogue.registerAppActions(TypeScriptActionInterface::getInterface());
            });
        TenantActionRunner::setCatalogue(script, (tmp.path, dist, realpath(dirname(dist) + "/node_modules")), pool);
        TenantActionRunner::setTenantContextResolver(*hash<auto> sub (AbstractConnection conn) {
            return conn.name == "host" ? NOTHING : TenantTableConditionsTest::getContext(conn);
        });
        foreach string dir in (apps) {
            string name = getName(dir);
            names{dir} = name;
            TypeScriptActionInterface::initApp(name, True);
            foreach string conn in ("host", "7-a") {
                conns{dir}{conn} = getConnection(name, conn, port);
            }
        }
        host_code = new Program(PO_NEW_STYLE | PO_NO_CHILD_PO_RESTRICTIONS);
        host_code.parse(CallerCode + RawCode, "host");
        tenant_code = new Program(PO_NEW_STYLE | PO_NO_CHILD_PO_RESTRICTIONS);
        tenant_code.parse(CallerCode + RawCode, "tenant");
        SandboxManager sm();
        sm.setNetworkDefaultPolicy(True);
        if (V8::SandboxCapture::hasIsolationDomains()) {
            call_object_method(sm, "setIsolationDomain", "7");
        }
        tenant_code.setSandboxManager(sm);
    }

    #! the name of an app in the test, by its directory
    private static string getName(string dir) {
        return "Test" + replace(dir, "-", "");
    }

    #! a connection with a value for each option that the app declares
    private static TypeScriptAppRestConnection getConnection(string app, string name, int port) {
        string scheme = "tsrest-" + app.lwr();
        # the options that the app adds to those of any REST connection
        # post_auth_due is set by the module, not by the user
        hash<auto> own = ConnectionSchemeCache::getSchemeEx(scheme).options
            - keys ConnectionSchemeCache::getSchemeEx("rest").options - "post_auth_due";
        string url = sprintf("http://127.0.0.1:%d", port);
        hash<auto> opts = map {$1.key: $1.value.allowed_values[0].value ?? ($1.key =~ /url/ ? url : "made-up")},
            own.pairIterator();
        return new TypeScriptAppRestConnection({
            "name": name,
            "url": sprintf("%s://127.0.0.1:%d", scheme, port),
            "opts": opts + {"token": "made-up"},
        } + (name == "host" ? {"sandboxed": False} : {}));
    }

    static hash<auto> getContext(AbstractConnection conn) {
        return {"tenant": "7", "connection": conn.name, "conn_opts": {"url": conn.real_url} + conn.getRealOptions()};
    }

    #! makes the internal call of a record function; returns the result or the error, and the requests
    private hash<auto> runRaw(string dir, string caller, string form, string type, list<auto> args) {
        service.take();
        hash<auto> rv;
        try {
            rv.result = (caller == "host" ? host_code : tenant_code).callFunction("raw", conns{dir}{caller}, names{dir},
                form, type, args);
        } catch (hash<ExceptionInfo> ex) {
            rv.error = ex.err + ": " + ex.desc;
        }
        rv.requests = service.take();
        if (m_options.verbose > 3) {
            printf("RAW %s %s %s %s -> %y\n", dir, caller, form, type, rv);
            flush();
        }
        return rv;
    }

    #! runs a call of an app; returns the result or the error, and the requests
    private hash<auto> run(string dir, string caller, string op, auto cond) {
        service.take();
        *hash<auto> opts = op == "upsert" ? UpsertOptions{dir} : SearchOptions{dir};
        hash<auto> rv;
        try {
            if (caller == "runner") {
                rv.result = tenant_code.callFunction("run", cast<hash<TsTenantContext>>(getContext(conns{dir}."7-a")),
                    names{dir}, op, cond, opts);
            } else {
                rv.result = (caller == "host" ? host_code : tenant_code).callFunction("call", conns{dir}{caller}, op,
                    cond, opts);
            }
        } catch (hash<ExceptionInfo> ex) {
            rv.error = ex.err + ": " + ex.desc;
        }
        rv.requests = service.take();
        if (m_options.verbose > 3) {
            printf("CALL %s %s %s %y -> %y\n", dir, caller, op, cond, rv);
            flush();
        }
        return rv;
    }

    #! the operation is refused and nothing is sent; the error has no value of the condition
    private checkRefused(string dir, string caller, string op, auto cond) {
        hash<auto> h = run(dir, caller, op, cond);
        # the public methods of the provider, and the runner for the tenant's direct call, wrap the error
        string prefix = caller == "runner" ? "TS-TENANT-ACTION-ERROR: "
            : (op =~ /^update/ ? "UPDATE" : "DELETE") + "-RECORDS-ERROR: ";
        assertEq({
            "error": sprintf("%sAPP-TABLE-CONDITION-UNSUPPORTED: App \"%s\", table \"items\": records can't be updated "
                "or deleted through the table yet, because a condition could be lost on the way and other records "
                "changed. Nothing was changed. Use one of the app's single actions instead, if it has one.", prefix,
                names{dir}),
            "requests": (),
        }, h, sprintf("%s %s %s %y", dir, caller, op, cond));
    }

    conditionTest(string dir) {
        checkCatalogue();
        if (ConditionApps{dir}) {
            testSkip(dir + " supports conditions");
        }
        hash<DataProviderExpression> exp = <DataProviderExpression>{
            "exp": DP_SEARCH_OP_EQ,
            "args": (<DataProviderFieldReference>{"field": "name"}, "secret"),
        };
        hash<DataProviderExpression> nested = <DataProviderExpression>{"exp": DP_OP_AND, "args": (exp, exp)};
        *hash<string, hash<DataProviderExpressionInfo>> known = conns{dir}.host.getDataProvider()
            .getChildProviderEx("tables").getChildProviderEx("items").getInfo().expressions;
        list<auto> conds = OwnConditions{dir} ? () : ({"name": "secret"}, exp);
        if (known{DP_OP_AND}) {
            conds += ({"id": "secret", "name": "secret"}, nested);
        }
        if (OwnConditions{dir}) {
            # a list of row numbers
            conds = map <DataProviderExpression>{"exp": known.firstKey(), "args": ($1,)}, ((1, 5), (3,));
        }
        foreach string op in (Operations) {
            if (!supports(dir, op)) {
                continue;
            }
            foreach auto cond in (conds) {
                # the runner takes the plain form
                map checkRefused(dir, $1, op, cond), (select Callers, $1 != "runner" || !cond.exp);
            }
            foreach string call in (op + " options", op + " async") {
                map checkRefused(dir, $1, call, conds[0]), ("host", "7-a");
            }
        }
    }

    #! no condition and an empty one are refused for every app, also for one that supports conditions
    noConditionTest(string dir) {
        checkCatalogue();
        foreach string op in (Operations) {
            if (!supports(dir, op)) {
                continue;
            }
            foreach auto cond in ((NOTHING, {})) {
                checkRefused(dir, "runner", op, cond);
                foreach string call in (op, op + " options", op + " async") {
                    map checkRefused(dir, $1, call, cond), ("host", "7-a");
                }
            }
        }
    }

    #! a caller that makes the internal call itself is refused in the same way; the other functions are called
    ownCallTest(string dir) {
        checkCatalogue();
        hash<auto> ctx = getContext(conns{dir}.host);
        hash<auto> opts = {"table": "items"} + (SearchOptions{dir} ?? {});
        foreach string op in (Operations) {
            if (!supports(dir, op)) {
                continue;
            }
            list<auto> args = (ctx,) + (op == "update" ? ({"name": "new"},) : ());
            # without a condition in each form of the call
            map checkRaw(dir, "host", $1, op, args + (NOTHING, opts)), HostForms;
            map checkRaw(dir, "7-a", $1, op, args + (NOTHING, opts)), OwnForms;
            # an empty condition, a plain one, and a call with no arguments
            foreach list<auto> l in ((args + ({}, opts), args + ({"name": "secret"}, opts), ())) {
                checkRaw(dir, "host", "get", op, l);
                checkRaw(dir, "7-a", "own", op, l);
            }
        }
        hash<auto> h = runRaw(dir, "host", "get", "search_records", (ctx, NOTHING, opts));
        assertRegex("^POST /called/search_records ", h.requests[0] ?? "", h.error);
        # a single action with the name of a record function is not concerned
        foreach string op in (Operations) {
            foreach string caller in ("host", "7-a") {
                service.take();
                assertEq("done", (caller == "host" ? host_code : tenant_code).callFunction("action", conns{dir}{caller},
                    op + "_records"));
                assertEq(("POST /action/" + op + "_records ",), service.take());
            }
        }
    }

    #! the in-process pool looks up the function by the key of the caller's own call
    poolTest() {
        checkCatalogue();
        TypeScriptActionInterface::setInProcessServer(new JavaScriptInProcessPool(pool));
        on_exit TypeScriptActionInterface::shutdownInProcessServer();
        foreach string dir in (apps) {
            hash<auto> opts = {"table": "items"} + (SearchOptions{dir} ?? {});
            foreach string op in (Operations) {
                if (!supports(dir, op)) {
                    continue;
                }
                list<auto> args = (getContext(conns{dir}.host),) + (op == "update" ? ({"name": "new"},) : ())
                    + (NOTHING, opts);
                map checkRaw(dir, "host", $1, op, args), OwnForms;
            }
        }
    }

    #! the internal call is refused and nothing is sent
    private checkRaw(string dir, string caller, string form, string op, list<auto> args) {
        hash<auto> h = runRaw(dir, caller, form, op + "_records", args);
        string label = sprintf("%s %s %s %s: %y", dir, caller, form, op, h);
        # the runner gives the error of an app's function a code of its own
        assertRegex(sprintf("^%s: App \"%s\", table %s: records can't be updated or deleted through the table yet, ",
            caller == "host" ? "APP-TABLE-CONDITION-UNSUPPORTED" : "TS-TENANT-ACTION-ERROR", names{dir},
            args ? "\"items\"" : "null"), h.error ?? "", label);
        assertEq((), h.requests, label);
    }

    #! the calls that are not refused reach the app
    otherTest(string dir) {
        checkCatalogue();
        foreach string op in ("search", "create", "upsert") {
            if (!supports(dir, op)) {
                continue;
            }
            foreach string caller in (Callers) {
                string label = sprintf("%s %s %s", dir, caller, op);
                hash<auto> h = run(dir, caller, op, NOTHING);
                assertRegex("^POST /called/" + op + "_records ", h.requests[0] ?? "", label + ": " + h.error);
                # none of them runs through the refused functions
                assertEq((), (select h.requests, $1 =~ /called\/(update|delete)_records/), label);
                assertFalse(h.error =~ /CONDITION-UNSUPPORTED/, label);
            }
        }
    }

    private bool supports(string dir, string op) {
        hash<DataProviderInfo> info = conns{dir}.host.getDataProvider().getChildProviderEx("tables")
            .getChildProviderEx("items").getInfo();
        return op == "search" ? info.supports_read : info{"supports_" + op};
    }
}
