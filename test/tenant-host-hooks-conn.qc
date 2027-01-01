# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
#
# Code for the child processes of tenant-host-hooks.qtest: it is parsed into a Program after the host's hooks are
# registered, so that the module is loaded only then, and sets a hook or uses a connection of the host
%requires v8
%requires TypeScriptActionInterface
%requires ConnectionProvider

#! Calls one setter of a hook for tenants with a value that it takes, or with one that it refuses; returns "ok" or
#! the error
string sub set(string what) {
    try {
        switch (what) {
            case "setConnectionUpdateHandler":
                TenantActionRunner::setConnectionUpdateHandler(sub (object conn, hash<auto> update) {});
                break;
            case "setEgressMeter":
                TenantActionRunner::setEgressMeter(sub (string tenant, *string connection, int bytes_out,
                    int bytes_in) {});
                break;
            case "setEgressPolicy":
                TenantActionRunner::setEgressPolicy(bool sub (string tenant, *string connection, hash<auto> url,
                    list<string> ips) { return True; });
                break;
            case "setTenantLimits":
                TenantActionRunner::setTenantLimits(<TsTenantLimits>{"max_concurrent": 3});
                break;
            case "setTrustedCallSandbox":
                TenantActionRunner::setTrustedCallSandbox(auto sub (hash<TsTenantContext> ctx, code call) {
                    return call();
                });
                break;
            case "setTenantContextResolver":
                TenantActionRunner::setTenantContextResolver(*hash<auto> sub (object conn) { return NOTHING; });
                break;
            # refused: a limit that is not greater than 0
            case "setTenantLimits-refused":
                TenantActionRunner::setTenantLimits(<TsTenantLimits>{"max_concurrent": 0});
                break;
            default:
                throw "TEST-ERROR", what;
        }
        return "ok";
    } catch (hash<ExceptionInfo> ex) {
        return ex.err + ": " + ex.desc;
    }
}

#! Uses a connection of the host, which no tenant marked; returns where the action ran, or the error (also one of
#! the creation of the connection)
string sub use(string dir) {
    init(dir);
    try {
        # it says that it is the host's own, as a host with a resolver must say; without a resolver, this does not
        # count
        TypeScriptAppRestConnection c({"name": "host", "url": "tsrest-tenant-conn://conn.example.com",
            "opts": {"token": "x"}, "sandboxed": False});
        return c.getDataProvider().getChildProviderEx("info").doRequest().where;
    } catch (hash<ExceptionInfo> ex) {
        return sprintf("%s: %s %y", ex.err, ex.desc, ex.arg);
    }
}

#! Creates a connection of the host whose app refuses its marker in its post-auth function; returns "created" or the
#! error of the creation: CONNECTION-OPTION-ERROR shows that the post-auth function was called
string sub createMarked(string dir) {
    init(dir);
    try {
        TypeScriptAppRestConnection c({"name": "host", "url": "tsrest-tenant-conn://conn.example.com",
            "opts": {"marker": "refuse"}, "sandboxed": False});
        return "created " + c.getRealOptions().marker;
    } catch (hash<ExceptionInfo> ex) {
        return sprintf("%s: %s %y", ex.err, ex.desc, ex.arg);
    }
}

#! Asks, in trusted code, for a client of a connection that restricted code made; returns "client" or the error
string sub useMade(string dir) {
    init(dir);
    Program maker(PO_NEW_STYLE | PO_NO_CHILD_PO_RESTRICTIONS);
    maker.parse("sub f() {}", "maker");
    SandboxManager sm();
    sm.setNetworkDefaultPolicy(True);
    sm.setFilesystemDefaultPolicy(True);
    sm.setIsolationDomain("a");
    maker.setSandboxManager(sm);
    try {
        TypeScriptAppRestConnection c = SandboxManager::callGoverned(object sub () {
            return new TypeScriptAppRestConnection({"name": "made", "url": "tsrest-tenant-made://made.example.com"});
        }, maker);
        # the client does not connect
        TenantActionRunner::getConnectionClient(c, False, False);
        return "client";
    } catch (hash<ExceptionInfo> ex) {
        return sprintf("%s: %s %y", ex.err, ex.desc, ex.arg);
    }
}

#! Sets up the catalogue and the app of the connections
sub init(string dir) {
    string script = dir + "/tenant-catalogue.js";
    JavaScriptProgramPool pool("var exports = {};\nasync function runWithTimeout(p, d) { "
        "return await (typeof p === 'function' ? p() : p); }\n" + ReadOnlyFile::readTextFile(script) + MadeApp, script,
        sub (V8::JavaScriptProgram pgm) {
            pgm.getGlobal().exports.actionsCatalogue.registerAppActions(TypeScriptActionInterface::getInterface());
        });
    TenantActionRunner::setCatalogue(script, (dir,), pool);
    TypeScriptActionInterface::initApp("tenant-conn", True);
    TypeScriptActionInterface::initApp("tenant-made", True);
}

#! A REST app without a post-auth function, so that restricted code makes its connection without calling the app
const MadeApp = "
{
    const register = exports.actionsCatalogue.registerAppActions;
    exports.actionsCatalogue.registerAppActions = (api) => {
        register(api);
        api.registerApp({name: 'tenant-made', display_name: 'made', short_desc: 'made', desc: 'made',
            groups: ['Other'], logo: 'PHN2Zy8+', logo_file_name: 'test.svg', logo_mime_type: 'image/svg+xml',
            rest: {url: 'tsrest-tenant-made://made.example.com', oauth2_grant_type: 'none'}});
    };
}
";
