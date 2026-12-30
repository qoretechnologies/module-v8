# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT

#! Counts the locks, unlocks and log messages of a thread that starts an app, and stops the thread at one of them
class StopPlace {
    public {
        #! the thread
        *int tid;
        #! the number of locks, unlocks and messages of the thread
        int count = 0;
        #! if the thread was stopped
        bool reached = False;
        #! if the module had used its own lock before the thread was stopped
        bool in_module = False;
        #! if the thread is also stopped where it asks for the owner of a lock, as the catalogue does in its stores
        bool at_owner = False;
    }

    private {
        #! the lock, unlock or message where the thread is stopped
        *int place;
        #! decides if the thread is stopped here, instead of a place
        *code<bool()> here;
        #! stops the thread
        code stop;
        bool busy = False;
    }

    constructor(*int place, code stop, *code<bool()> here) {
        self.place = place;
        self.stop = stop;
        self.here = here;
    }

    check(bool module) {
        if (!tid || tid != gettid() || busy) {
            return;
        }
        if (module && !reached) {
            in_module = True;
        }
        busy = True;
        on_exit busy = False;
        ++count;
        if (!reached && (here ? here() : count == place)) {
            reached = True;
            call_function(stop, tid);
        }
    }
}

#! A lock of a registry that reports its use to a @ref StopPlace
class PlaceMutex inherits Mutex {
    public {
        *StopPlace place;
        #! if it is a lock of the module, and not of Qore's registries
        bool module = False;
        #! called after each unlock
        *code notify;
    }

    lock() {
        if (*StopPlace p = place) {
            p.check(module);
        }
        Mutex::lock();
    }

    bool lockOwner() {
        *StopPlace p = place;
        if (p && p.at_owner) {
            p.check(module);
        }
        return Mutex::lockOwner();
    }

    unlock() {
        Mutex::unlock();
        if (*code c = notify) {
            c();
        }
        if (*StopPlace p = place) {
            p.check(module);
        }
    }
}

#! A logger that reports each message to a @ref StopPlace: there are steps of a start that use no lock
class PlaceLogger inherits Logger {
    public {
        #! not a member of the object: a logger is registered for the process, with everything that it refers to
        static *StopPlace place;
        #! called with the text of each message
        static *code notify;
    }

    constructor() : Logger("stop places", LoggerLevel::getLevelAll()) {
    }

    logArgs(LoggerLevel level, string fmt, auto args) {
        if (*code c = PlaceLogger::notify) {
            c(vsprintf(fmt, args));
        }
        if (*StopPlace p = PlaceLogger::place) {
            p.check(False);
        }
    }
}

#! What a mark belongs to, as in the module
class MarkOwner {
    public {
        bool valid = True;
    }
}

#! Reports each thread that waits
class WaitCondition inherits Condition {
    public {
        Queue waiting();
    }

    int wait(Mutex m) {
        waiting.push(gettid());
        return Condition::wait(m);
    }

    int wait(Mutex m, timeout t) {
        waiting.push(gettid());
        return Condition::wait(m, t);
    }
}

#! A start of an app can be repeated after a stop: the next start completes the app
/** The apps are known only from the data index and are started when they are first used, as in a server.  Each start
    that is stopped is the first one of an app of its own; all apps of a kind have the same definition
*/
class AppStoppedStartTestBase inherits QUnit::Test {
    public {
        #! more places than a start of an app of the kind "Plain" or "Tables" has where it can be stopped
        /** Each lock and each unlock is a place.  Measured: 137 for "Plain" and 149 for "Tables", one more for the
            first app of a process.  Each further action of an app takes at least 18 places.

            It was 117 and 123 before these changes:
            - a mark belongs to the call that set it: 12 more for "Plain" and 18 for "Tables".  A change of an app
              looks for the marks of ended calls first, a start checks if the app has started, and the end of a start
              runs once before it begins, with nothing to do
            - a caller that waits looks for the marks of ended calls each time: 8 more for both, where an action is
              registered and where it has been handed over

            Raise the number only when it is known what adds the places
        */
        const StartPlaces = 156;

        #! the names of the actions of an app of each kind
        const Actions = {
            "Plain": ("action1", "action2", "make-api-call"),
            "Many": ("action1", "action2", "action3", "action4", "make-api-call"),
            "Big": sort((map "action" + ($1 + 1), xrange(40)) + "make-api-call"),
            "Slow": ("action1", "action2", "make-api-call"),
            "Tables": ("action1", "action2", "create", "delete", "make-api-call", "search", "search-single", "update",
                "upsert"),
        };

        #! a master catalogue that loads the app of a directory on demand
        const Master = "const fs = require('fs');
const text = (n) => ({'display_name': n, 'short_desc': n, 'desc': n});
const action = (app, name) => ({'app': app, 'action': name, ...text(name), 'action_code': 2,
    'api_function': async (obj) => ({'action': name})});
const records = async () => ({'records': []});
const tables = {'get_table_list': async () => ['t'], 'search_records': records, 'create_records': records,
    'update_records': records, 'upsert_records': records, 'delete_records': records,
    'get_record_type': async () => ({'id': {'type': 'string', 'name': 'id', 'desc': 'id'}}),
    'search_options': {'orderBy': {...text('orderBy'), 'type': {'type': 'hash', 'fields': {
        'column': {'type': 'string', 'required': true}, 'ascending': {'type': 'bool', 'required': false}}}}},
    'expressions': {'==': {...text('=='), 'name': '==', 'symbol': '==', 'type': 'operator',
        'subtype': 'logic-operator', 'roles': ['search', 'field'], 'return_type': 'bool',
        'args': [{'type_code': 'any', 'type': 'any'}, {'type_code': 'any', 'type': 'any'}]}}};
exports.actionsCatalogue = {
    registerAppActions: function(api) {},
    getNewAppDirs: function() { return []; },
    // registers the app of an uploaded file and its actions one by one, as the real catalogue does
    registerCustomApp: function(api, dir) {
        const { actions, ...app } = require(dir + '/index.js').default;
        api.registerApp(app);
        actions.forEach((i) => api.registerAction(i));
    },
    loadAppFromPath: function(api, path) {
        const app = path.split('/').pop();
        if (app.startsWith('Slow')) {
            fs.writeFileSync(path + '/started', '');
            while (!fs.existsSync(path + '/go')) {
                Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
            }
        }
        if (app.startsWith('Broken')) {
            fs.appendFileSync(path + '/started', '.');
            throw new Error('made-up fault');
        }
        api.registerApp({'name': app, ...text(app), 'groups': ['Other'], 'logo': 'PHN2Zy8+',
            'logo_file_name': 'test.svg', 'logo_mime_type': 'image/svg+xml',
            ...(app.startsWith('Tables') ? tables : {}),
            ...(fs.existsSync(path + '/bad-app') ? {'processing': {'unknown': 1}} : {}),
            'rest': {'data': 'json', 'url': 'tsrest-' + app.toLowerCase() + '://app.example.com'}});
        // a file in the directory of the app lets the load fail after a number of actions
        const bad = fs.existsSync(path + '/bad')
            ? Number(fs.readFileSync(path + '/bad', 'utf8')) : -1;
        for (let n = 0; n < (app.startsWith('Big') ? 40 : app.startsWith('Many') ? 4 : 2); ++n) {
            if (n === bad) {
                throw new Error('made-up fault');
            }
            // the catalogue has this action, and it fails when it is registered
            const bad_action = n === 1 && app.startsWith('Odd') ? {'processing': {'unknown': 1}} : {};
            api.registerAction({...action(app, 'action' + (n + 1)), ...bad_action});
        }
        if (bad === 1000) {
            throw new Error('made-up fault');
        }
        return app;
    },
};
";

        const Interface = "TypeScriptActionInterface::TypeScriptActionInterface";

        #! the longest time that an answer can take
        const AnswerTime = 60s;

        #! the locks of the registries that a start uses
        const Locks = (
            ("DataProvider::DataProviderActionCatalog", "lck"),
            ("ConnectionProvider::ConnectionSchemeCache", "lck"),
            (Interface, "app_init_lock"),
            (Interface, "discovery_inventory_lock"),
        );

        #! the code of a workspace
        const Source = "
public string sub scheme(string app) {
    try {
        return ConnectionSchemeCache::getSchemeEx('tsrest-' + app.lwr()).display_name;
    } catch (hash<ExceptionInfo> ex) {
        return ex.err + ': ' + ex.desc;
    }
}
string sub text(code c) {
    try {
        return sprintf('%y', c());
    } catch (hash<ExceptionInfo> ex) {
        return ex.err + ': ' + ex.desc;
    }
}
public string sub list_actions(string app) {
    return text(auto sub () { return sort(map $1.action, DataProviderActionCatalog::getActionsEx(app)); });
}
public string sub list_type_actions(string app) {
    return text(auto sub () {
        return sort(map $1.action, DataProviderActionCatalog::getActionsForScheme('tsrest-' + app.lwr()));
    });
}
public string sub get_action(string app) {
    return text(auto sub () { return DataProviderActionCatalog::getAppActionEx(app, 'action1').action; });
}
# what a workspace gets if it is the first one that uses an app
public hash<string, string> sub use_app(string app, list<string> actions) {
    return {
        'type': scheme(app),
        'list': list_actions(app),
    } + map {'action ' + $1: get_named_action(app, $1)}, actions;
}
string sub get_named_action(string app, string action) {
    return text(auto sub () { return DataProviderActionCatalog::getAppActionEx(app, action).action; });
}
# all that a workspace can see of an app
public hash<string, string> sub describe(string app, list<string> actions) {
    hash<string, string> rv = {
        'app': text(auto sub () { return DataProviderActionCatalog::getAppEx(app); }),
        # in the order of the names: the catalogue lists the action first that was used first
        'actions': text(auto sub () {
            return sort(DataProviderActionCatalog::getActionsEx(app), int sub (hash<auto> l, hash<auto> r) {
                return l.action <=> r.action;
            });
        }),
        'type': text(auto sub () { return ConnectionSchemeCache::getSchemeEx('tsrest-' + app.lwr()) - 'cls'; }),
    };
    foreach string action in (actions) {
        rv{'action ' + action} = text(auto sub () {
            return DataProviderActionCatalog::getAppActionEx(app, action);
        });
    }
    return rv;
}
# what a workspace can do with a connection of the app
public hash<string, string> sub connection(object conn) {
    return {
        'children': text(auto sub () { return sort(conn.getDataProvider().getChildProviderNames()); }),
        'info': text(auto sub () { return conn.getDataProvider().getChildProviderEx('action1').getInfo(); }),
        'request': text(auto sub () { return conn.getDataProvider().getChildProviderEx('action1').doRequest({}); }),
    };
}
";
    }

    private {
        #! the number of apps of each kind
        hash<string, int> counts;
        TmpDir tmp();
        #! the next app of each kind
        hash<string, int> used;
        list<PlaceMutex> locks;
        PlaceLogger logger();
        #! a thread of the host: it stops the thread with an ID, as a thread cannot cancel itself, and tells how far the
        #! start of the app with a name is, as a thread that a sandbox governs cannot read it
        Queue to_stop();
        Queue stopped();
        Queue phases();
    }

    #! Creates the test
    /** @param name the name of the test
        @param counts the number of apps of each kind that the test uses
    */
    constructor(string name, hash<string, int> counts) : QUnit::Test(name, "1.0", \ARGV) {
        self.counts = counts;
    }

    globalSetUp() {
        string cat = tmp.path + "/cat";
        map mkdir($1), (cat, cat + "/apps");
        File f();
        f.open2(cat + "/index.js", O_CREAT | O_WRONLY | O_TRUNC, 0644);
        f.write(Master);
        list<string> apps = ();
        foreach hash<auto> i in (counts.pairIterator()) {
            used{i.key} = 0;
            for (int n = 1; n <= i.value; ++n) {
                apps += i.key + n;
            }
        }
        map mkdir(cat + "/apps/" + $1), apps;
        f.open2(cat + "/ts-app-dirs.yaml", O_CREAT | O_WRONLY | O_TRUNC, 0644);
        f.write((map $1 + ": " + $1, apps).join("\n") + "\n");
        f.close();
        map unsetenv($1), ("QORE_TYPESCRIPT_ACTION_SCRIPTS", "QORE_TYPESCRIPT_ACTION_TEST_SCRIPTS",
            "QORE_DATA_PROVIDERS", "QORE_CONNECTION_PROVIDERS", "QORE_DATASOURCE_PROVIDERS",
            "QORE_PROVIDER_INDEX_DIR", "QORE_V8_CACHE_DIR");
        setenv("QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT", cat + "/index.js");
        map ProviderIndexUtil::addAppToCache({
            "name": $1,
            "scheme": "tsrest-" + $1.lwr(),
            "display_name": $1,
            "short_desc": $1,
            "desc": $1,
        }), apps;
        loadInterface();
        DataProvider::setGlobalLogger(logger);
        foreach list<string> l in (Locks) {
            PlaceMutex m();
            m.module = l[0] == Interface;
            locks += m;
            Class::forName(l[0]).getStaticMember(l[1]).setValue(m);
        }
        background sub () {
            while (exists (auto i = to_stop.get())) {
                if (i.typeCode() == NT_STRING) {
                    phases.push(AppStoppedStartTestBase::getMember("app_changes"){i} ? "in"
                        : AppStoppedStartTestBase::getMember("initmap"){i} ? "after" : "before");
                    continue;
                }
                cancel_thread(i, "the run was stopped");
                stopped.push(True);
            }
        }();
    }

    #! Loads the module of the apps
    private loadInterface() {
        load_module("TypeScriptActionInterface");
    }

    globalTearDown() {
        to_stop.push(NOTHING);
    }

    #! Returns an app that has not been used
    private string nextApp(string kind) {
        if (++used{kind} > counts{kind}) {
            throw "TEST-ERROR", sprintf("no app %y is left", kind);
        }
        return kind + used{kind};
    }

    private static auto getMember(string name) {
        return Class::forName(Interface).getStaticMember(name).getValue();
    }

    #! The host starts an app
    private static auto start(string app) {
        return call_static_method(Interface, "initApp", app, True);
    }

    #! Returns a Program of a workspace
    /** @param full with the parse options that a host gives the code of its users; otherwise with a sandbox only
        @param more more code of the workspace
        @param restrictions more parse options of a workspace that has not the full ones
        @param domain the isolation domain of the workspace
    */
    private static Program getWorkspace(bool full = False, string more = "", int restrictions = 0,
            string domain = "stopped-start") {
        Program p(full
            ? PO_MODERN | PO_REQUIRE_OUR | PO_NO_TOP_LEVEL_STATEMENTS | PO_NO_THREAD_CONTROL | PO_NO_PROCESS_CONTROL
                | PO_NO_INHERIT_USER_FUNC_VARIANTS | PO_NO_INHERIT_GLOBAL_VARS | PO_NO_INHERIT_USER_CLASSES
                | PO_NO_INHERIT_USER_HASHDECLS | PO_ALLOW_WEAK_REFERENCES | PO_NO_INHERIT_PROGRAM_DATA
                | (PO_LOCKDOWN & ~(PO_NO_MODULES | PO_NO_THREAD_CLASSES | PO_NO_NETWORK | PO_NO_DATABASE))
                | PO_NO_UNCONTROLLED_APIS | PO_NO_EMBEDDED_LOGIC | PO_NO_CHILD_PO_RESTRICTIONS
            : PO_NEW_STYLE | PO_NO_CHILD_PO_RESTRICTIONS | restrictions);
        SandboxManager sm();
        if (full) {
            sm.setEnforcementLevel(QSEL_TENANT_ISOLATION);
            sm.setRawDatasourcePolicy(False);
            sm.setNetworkDefaultPolicy(True);
            sm.blockPrivateNetworks();
        }
        sm.setFilesystemDefaultPolicy(False);
        sm.setIsolationDomain(domain);
        p.setSandboxManager(sm);
        map p.loadModule($1), ("ConnectionProvider", "DataProvider");
        p.parse(Source + more, "workspace");
        return p;
    }

    #! The code of a workspace looks up the connection type of an app, which starts the app
    private static string lookup(Program p, string app) {
        return SandboxManager::callGoverned(string sub () { return p.callFunction("scheme", app); }, p);
    }

    #! The host's code looks up the connection type for a workspace, governed by the workspace's sandbox
    private static string governedLookup(Program p, string app) {
        return SandboxManager::callGoverned(string sub () {
            return ConnectionSchemeCache::getSchemeEx("tsrest-" + app.lwr()).display_name;
        }, p);
    }

    #! The host looks up the connection scheme of an app
    private static string hostLookup(string app) {
        return ConnectionSchemeCache::getSchemeEx("tsrest-" + app.lwr()).display_name;
    }

    #! Returns what everybody gets of an app that is complete
    private static hash<auto> getExpected(string app) {
        list<string> actions = Actions{(app =~ x/^([A-Za-z]+)/)[0]};
        return {
            "type": app,
            "list": sprintf("%y", actions),
        } + map {"action " + $1: sprintf("%y", $1)}, actions;
    }

    #! Returns an answer, or tells that it did not come in time
    private static hash<auto> getAnswer(code<hash<auto>()> ask) {
        Queue result();
        background sub () {
            try {
                result.push(ask());
            } catch (hash<ExceptionInfo> ex) {
                result.push({"error": ex.err + ": " + ex.desc});
            }
        }();
        try {
            return result.get(AnswerTime);
        } catch (hash<ExceptionInfo> ex) {
            return {"error": "no answer"};
        }
    }

    #! What a new workspace gets if it uses an app
    private static hash<auto> askWorkspace(string app) {
        Program p = AppStoppedStartTestBase::getWorkspace();
        list<string> actions = Actions{(app =~ x/^([A-Za-z]+)/)[0]};
        return SandboxManager::callGoverned(hash<auto> sub () {
            return p.callFunction("use_app", app, actions);
        }, p);
    }

    #! What the host gets if it starts and uses an app, and what is wrong otherwise
    private hash<auto> askHost(string app) {
        string errors = checkApp(app, NOTHING, True);
        list<string> actions = Actions{(app =~ x/^([A-Za-z]+)/)[0]};
        return {
            "type": AppStoppedStartTestBase::hostLookup(app),
            "list": sprintf("%y", sort(map $1.action, DataProviderActionCatalog::getActionsEx(app))),
        } + (map {
            "action " + $1: sprintf("%y", DataProviderActionCatalog::getAppActionEx(app, $1).action),
        }, actions)
        + (errors ? {"errors": errors} : {});
    }

    #! Cancels a thread and returns when it is cancelled
    private cancel(int tid) {
        defer_thread_cancel(sub () {
            to_stop.push(tid);
            stopped.get(60s);
        });
    }

    #! Returns how far the start of an app is: "before" its last step, "in" it, or "after" it
    private string getPhase(string app) {
        string rv;
        defer_thread_cancel(sub () {
            to_stop.push(app);
            rv = phases.get(60s);
        });
        return rv;
    }

    #! Runs a start in a thread of its own that is stopped at a place; returns the result of the start
    private hash<auto> runStopped(StopPlace place, code<auto()> start) {
        Queue result();
        foreach PlaceMutex m in (locks) {
            m.place = place;
        }
        PlaceLogger::place = place;
        on_exit {
            foreach PlaceMutex m in (locks) {
                m.place = NOTHING;
            }
            PlaceLogger::place = NOTHING;
        }
        background sub () {
            hash<auto> rv;
            place.tid = gettid();
            try {
                auto val = start();
                # a stop that did not take effect in the start waits for the next statement that looks for one
                rv = {"result": val, "pending": thread_cancelled()};
            } catch (hash<ExceptionInfo> ex) {
                rv = {"error": ex.err, "desc": ex.desc};
            }
            remove place.tid;
            defer_thread_cancel(sub () { result.push(rv); });
        }();
        return result.get(120s);
    }

    #! Checks that an app is complete for everybody after a start that nobody stops
    /** @param app the app
        @param first if set, the first use is a lookup of the app's connection scheme by the "host" or a "workspace"
        @param host_only do not check a workspace, which takes most of the time

        @return an empty string, or what is wrong
    */
    private string checkApp(string app, *string first, *bool host_only) {
        list<string> errors = ();
        if (first) {
            string text;
            try {
                text = first == "host" ? AppStoppedStartTestBase::hostLookup(app)
                    : AppStoppedStartTestBase::lookup(AppStoppedStartTestBase::getWorkspace(), app);
            } catch (hash<ExceptionInfo> ex) {
                text = ex.err + ": " + ex.desc;
            }
            if (text != app) {
                errors += "scheme: " + text;
            }
        }
        string kind = (app =~ x/^([A-Za-z]+)/)[0];
        try {
            AppStoppedStartTestBase::start(app);
        } catch (hash<ExceptionInfo> ex) {
            errors += sprintf("start: %s: %s", ex.err, ex.desc);
        }
        try {
            list<string> actions = sort(map $1.action, DataProviderActionCatalog::getActionsEx(app));
            if (actions != Actions{kind}) {
                errors += sprintf("actions: %y", actions);
            }
            # the catalogue keeps the actions of a connection type in a list of its own
            actions = sort(map $1.action, DataProviderActionCatalog::getActionsForScheme("tsrest-" + app.lwr()));
            if (actions != Actions{kind}) {
                errors += sprintf("actions of the scheme: %y", actions);
            }
            if (list<auto> failures = DataProviderActionCatalog::getInitializationFailures((app,))) {
                errors += sprintf("failures: %y", failures);
            }
            if ((select ConnectionSchemeCache::listSchemes(), $1 == "tsrest-" + app.lwr()).size() != 1) {
                errors += "the scheme is not registered once";
            }
            AbstractConnection conn = ConnectionSchemeCache::getSchemeEx("tsrest-" + app.lwr()).cls.newObject({
                "name": app,
                "url": "tsrest-" + app.lwr() + "://app.example.com",
            });
            # the provider of an app has its actions, and its tables if it has any
            list<string> children = sort(conn.getDataProvider().getChildProviderNames());
            list<string> expected = (select Actions{kind}, $1 =~ /^action/) + (kind == "Tables" ? ("tables",) : ());
            if ((select children, $1 !~ /^__/) != expected) {
                errors += sprintf("children: %y", children);
            }
        } catch (hash<ExceptionInfo> ex) {
            errors += sprintf("use: %s: %s", ex.err, ex.desc);
        }
        if (host_only) {
            return errors.join("; ");
        }
        # a workspace that has not used the app yet
        Program p = AppStoppedStartTestBase::getWorkspace();
        string text = AppStoppedStartTestBase::lookup(p, app);
        if (text != app) {
            errors += "workspace: " + text;
        }
        foreach string list_function in ("list_actions", "list_type_actions") {
            text = SandboxManager::callGoverned(string sub () { return p.callFunction(list_function, app); }, p);
            if (text != sprintf("%y", Actions{kind})) {
                errors += sprintf("workspace: %s: %s", list_function, text);
            }
        }
        return errors.join("; ");
    }

    #! Stops the first start of an app at each place of a @ref StopPlace, one after the other
    /** @param kind the kind of the apps
        @param err a regular expression for the error of a start that is stopped
        @param makeStart returns the code that starts an app, and the code that stops it, called with its thread
        @param late_only the stop ends only the code of the caller, and not the start, which is completed

        Each stop takes effect: before the last step the start ends with the error, and in the last step, or when it
        begins, the start is completed first, and the stop ends the caller then or is still pending when the start
        returns
        @param first who uses the app next with a lookup of its connection scheme, if set
    */
    private sweep(string kind, string err, code<hash<auto>(string)> makeStart, bool late_only = False,
            *string first) {
        hash<string, list<string>> wrong = {};
        hash<string, int> results = {};
        # the stops by their place: before the last step, in it, and after it
        hash<string, int> places = {"before": 0, "in": 0, "after": 0};
        list<string> lost = ();
        int stops = 0;
        int half = 0;
        int place = 0;
        while (True) {
            string app = nextApp(kind);
            hash<auto> h = makeStart(app);
            string phase;
            StopPlace stop(++place, sub (int tid) {
                phase = getPhase(app);
                call_function(h.stop, tid);
            });
            hash<auto> rv = runStopped(stop, h.start);
            if (!stop.reached) {
                break;
            }
            ++places{phase};
            bool stopped_start = rv.error && regex(rv.error, err);
            if (stopped_start) {
                ++stops;
            } else if (!late_only && !rv.pending) {
                lost += sprintf("%d, %s the last step: %s", place, phase, rv.error ?? "started");
            }
            ++results{rv.error ?? "started"};
            if (AppStoppedStartTestBase::getMember("app_connection_registered"){app}
                    && !AppStoppedStartTestBase::getMember("initmap"){app}) {
                ++half;
            }
            # the module's part of a lookup starts when the scheme cache calls it
            if (string text = checkApp(app, stop.in_module ? first : NOTHING)) {
                text = replace(text, app, "APP");
                wrong{text} = (wrong{text} ?? ()) + (place + " " + (rv.error ?? "started"));
            }
        }
        if (m_options.verbose > 2) {
            printf("%s: %d places: %y, results: %y, half registered: %d\n", kind, place - 1, places, results, half);
        }
        assertEq({}, wrong, sprintf("%s: %d places", kind, place - 1));
        assertEq((), lost, kind + ": stops without effect");
        assertGe(1, stops, sprintf("%s: starts that were stopped: %y", kind, results));
        # the stops reached each part of a start
        assertEq((), (map $1.key, places.pairIterator(), !$1.value), kind + ": parts without a stop");
        # an app is registered completely or not at all
        assertEq(0, half, kind + ": apps that are registered without some of their actions");
    }
}
