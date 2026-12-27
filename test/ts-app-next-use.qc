# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT

%requires ConnectionProvider
%requires DataProvider
%requires FsUtil
%requires Logger
%requires ProviderIndexUtil
%requires QUnit
%requires reflection

%include ts-app-stopped-start.qc
%include ts-app-registry-entries.qc
%include ts-app-own-start.qc

#! The first use of an app after a start that was stopped or failed gives the same app as an undisturbed start
/** Each kind of use comes first in turn.  Then everything that the host and a workspace can see of the app is compared
    with apps of the same definition that nobody stopped: one that the host started, and one with the same first use.
    Each value must be that of one of them, as a part of the app can be registered before the stop and the rest after it
*/
class AppNextUseTest inherits AppStoppedStartTestBase {
    public {
        #! the ways to use an app
        const Uses = ("host start", "host list", "host type", "host step", "workspace list", "workspace action",
            "workspace type");

        #! where the load of an app fails: in the registration of the app, before an action, or after the last one
        const Faults = ("app", "0", "1", "1000");

        #! what each use gets while the app is refused
        const Refused = {
            "host list": "APP-ERROR: application \"APP\" is not registered",
            "host type": "SCHEME-ERROR: Connection provider scheme \"tsrest-app\" is not registered",
            "host step": "ACTION-ERROR: application \"APP\" has no action \"action1\" (known actions: [])",
            "workspace list": "APP-ERROR: application \"APP\" is not registered",
            "workspace action": "ACTION-ERROR: application \"APP\" has no action \"action1\" (known actions: [])",
            "workspace type": "SCHEME-ERROR: Connection provider scheme \"tsrest-app\" is not registered",
        };

        #! the parts of the test
        /** \c step: only each of so many places is used, beginning with another one for each use, as a comparison of an
            app with tables takes longer; all places with the environment variable \c QORE_TEST_ALL_PLACES
        */
        const Parts = (
            {"kinds": ("Plain",), "uses": ("host start", "host list")},
            {"kinds": ("Plain",), "uses": ("host type", "host step")},
            {"kinds": ("Plain",), "uses": ("workspace list", "workspace action")},
            {"kinds": ("Plain",), "uses": ("workspace type",)},
            {"kinds": ("Tables",), "uses": ("host start", "host list", "host type"), "step": 4},
            {"kinds": ("Tables",), "uses": ("host step", "workspace list", "workspace action", "workspace type"),
                "step": 4},
            {"kinds": ("Plain", "Tables"), "uses": Uses, "failed": True},
        );
    }

    private {
        #! the kinds of apps and the uses of this part
        list<string> kinds;
        list<string> uses;
        #! the distance of the places where a start is stopped
        int step = 1;
        #! the workspace that uses the apps
        Program workspace;
        #! what an undisturbed app looks like: kind -> first use -> description
        hash<string, hash<string, hash<string, string>>> expected;
        #! what the registries hold of an undisturbed app: kind -> first use -> entries
        hash<string, hash<string, hash<string, string>>> entries;
        #! the entries that are different for each app
        hash<string, hash<string, bool>> varying;
        #! the starts of the module's own thread, for the starts that fail
        *OwnStart own;
        #! the apps that were compared
        list<string> done = ();
    }

    #! Creates the test
    /** @param part the part of the cases that is run: one kind of app with some of the uses, or the starts that fail;
        a comparison reads the registries of the process, so that a part has few apps
    */
    constructor(int part) : AppStoppedStartTestBase("App next use " + part, AppNextUseTest::getCounts(part)) {
        kinds = Parts[part - 1].kinds;
        uses = Parts[part - 1].uses;
        if (Parts[part - 1].step && !ENV.QORE_TEST_ALL_PLACES) {
            step = Parts[part - 1].step;
        }
        if (Parts[part - 1].failed) {
            addTestCase("the use of an app after a start that failed late", \failedTest());
            addTestCase("the use of an app after a start that failed once", \retriedTest());
        } else {
            addTestCase(sprintf("%s app, used after a stop: %y", kinds[0], uses), \stoppedTest(), kinds[0]);
        }
        addTestCase("the connections of these apps in a workspace", \connectionTest());
        set_return_value(main());
    }

    #! Returns the number of apps of each kind that a part uses
    private static hash<string, int> getCounts(int part) {
        hash<auto> p = Parts[part - 1];
        # two undisturbed apps for each use and for the start by the host, and one for the result of a use
        int n = 2 + 3 * p.uses.size() + p.uses.size() * (p.failed ? 2 * Faults.size() : StartPlaces);
        return map {$1: n}, p.kinds;
    }

    globalSetUp() {
        AppStoppedStartTestBase::globalSetUp();
        workspace = AppNextUseTest::getWorkspace();
        if (uses.size() == Uses.size()) {
            own = new OwnStart(locks);
        }
        foreach string kind in (kinds) {
            foreach string use in (inlist(Uses[0], uses) ? uses : (Uses[0],) + uses) {
                string label = kind + ", " + use;
                string app = nextApp(kind);
                useApp(use, app);
                expected{kind}{use} = describe(app, kind);
                entries{kind}{use} = AppRegistryEntries::get(app);
                string other = nextApp(kind);
                useApp(use, other);
                # nothing in it depends on the app or the time
                assertEq(expected{kind}{use}, describe(other, kind), label);
                varying{kind} += AppRegistryEntries::getVarying(entries{kind}{use}, AppRegistryEntries::get(other));
                assertGt(100, entries{kind}{use}.size(), label);
                # errors would be equal, too
                assertEq((), (select expected{kind}{use}.iterator(), $1 =~ /^[A-Z]+-[A-Z-]+: /), label);
                # what the first use changes
                if (m_options.verbose > 2) {
                    printf("%s: %d entries, not as after a host start: %y\n", label, entries{kind}{use}.size(),
                        AppRegistryEntries::compare((entries{kind}{Uses[0]},), entries{kind}{use}, varying{kind}));
                }
                done += app;
            }
            if (m_options.verbose > 2) {
                printf("%s: different for each app: %y\n", kind, keys varying{kind});
            }
        }
    }

    globalTearDown() {
        if (own) {
            own.restore();
        }
        AppStoppedStartTestBase::globalTearDown();
    }

    private static auto govern(Program p, string func, list<auto> args) {
        return SandboxManager::callGoverned(auto sub () { return p.callFunctionArgs(func, args); }, p);
    }

    #! Uses an app; returns the result, which is the same for each app, or the error
    private string useApp(string use, string app) {
        string rv;
        try {
            switch (use) {
                case "host start":
                    AppNextUseTest::start(app);
                    rv = "started";
                    break;
                case "host list":
                    rv = sprintf("%y", sort(map $1.action, DataProviderActionCatalog::getActionsEx(app)));
                    break;
                case "host type":
                    rv = AppNextUseTest::hostLookup(app);
                    break;
                case "host step":
                    # as a server does for a step of a flow
                    rv = SandboxManager::callGoverned(string sub () {
                        return DataProviderActionCatalog::getAppActionEx(app, "action1").action;
                    }, workspace);
                    break;
                case "workspace list":
                    rv = AppNextUseTest::govern(workspace, "list_actions", (app,));
                    break;
                case "workspace action":
                    rv = AppNextUseTest::govern(workspace, "get_action", (app,));
                    break;
                case "workspace type":
                    rv = AppNextUseTest::govern(workspace, "scheme", (app,));
                    break;
                default:
                    throw "TEST-ERROR", use;
            }
        } catch (hash<ExceptionInfo> ex) {
            rv = ex.err + ": " + ex.desc;
        }
        return AppNextUseTest::neutral(rv, app);
    }

    #! Removes the name of an app from a text
    private static string neutral(string text, string app) {
        return replace(replace(text, app, "APP"), app.lwr(), "app");
    }

    #! Returns what the host and the workspace can see of an app
    private hash<string, string> describe(string app, string kind) {
        hash<string, string> rv = {};
        # the workspace first: it must not depend on what the host started
        hash<string, string> h = AppNextUseTest::govern(workspace, "describe", (app, Actions{kind}));
        map rv{"workspace: " + $1.key} = $1.value, h.pairIterator();
        rv."app" = sprintf("%y", DataProviderActionCatalog::getAppEx(app));
        # in the order of the names: the catalogue lists the action first that was used first
        rv."actions" = sprintf("%y", sort(DataProviderActionCatalog::getActionsEx(app),
            int sub (hash<auto> l, hash<auto> r) { return l.action <=> r.action; }));
        rv."failures" = sprintf("%y", DataProviderActionCatalog::getInitializationFailures((app,)));
        hash<auto> scheme = ConnectionSchemeCache::getSchemeEx("tsrest-" + app.lwr());
        rv."type" = sprintf("%y", scheme - "cls");
        AbstractDataProvider prov = AppNextUseTest::getConnection(app).getDataProvider();
        rv."children" = sprintf("%y", sort(prov.getChildProviderNames()));
        foreach string name in (prov.getChildProviderNames()) {
            rv{"child " + name} = sprintf("%y", prov.getChildProviderEx(name).getInfo());
        }
        return map {$1.key: AppNextUseTest::neutral($1.value, app)}, rv.pairIterator();
    }

    private static AbstractConnection getConnection(string app) {
        return ConnectionSchemeCache::getSchemeEx("tsrest-" + app.lwr()).cls.newObject({
            "name": "conn",
            "url": "tsrest-" + app.lwr() + "://app.example.com",
        });
    }

    #! Returns the differences between an app and the undisturbed ones
    private string compare(string app, string kind, string use) {
        hash<string, string> now;
        try {
            now = describe(app, kind);
        } catch (hash<ExceptionInfo> ex) {
            return ex.err + ": " + AppNextUseTest::neutral(ex.desc, app);
        }
        done += app;
        list<string> rv = AppRegistryEntries::compare((expected{kind}{Uses[0]}, expected{kind}{use}), now, {});
        rv += AppRegistryEntries::compare((entries{kind}{Uses[0]}, entries{kind}{use}), AppRegistryEntries::get(app),
            varying{kind});
        return rv.join("; ");
    }

    #! The result of a use of an app that nobody stopped
    private string getResult(string use, string kind) {
        return useApp(use, nextApp(kind));
    }

    stoppedTest(string kind) {
        foreach string use in (uses) {
            string result = getResult(use, kind);
            hash<string, list<int>> wrong = {};
            int stopped_starts = 0;
            int count = 0;
            # the first place is below the distance, and another one for each use
            int place = ($# % step) + 1 - step;
            while (True) {
                string app = nextApp(kind);
                place += step;
                StopPlace stop(place, \cancel());
                hash<auto> rv = runStopped(stop, auto sub () { return AppNextUseTest::start(app); });
                if (!stop.reached) {
                    # this start was not stopped, so it has counted all places
                    assertLt(StartPlaces, stop.count, kind + ", " + use + ": the places of a start");
                    assertGt(stop.count, place, kind + ", " + use + ": stopped as far as the last place");
                    break;
                }
                ++count;
                if (rv.error) {
                    ++stopped_starts;
                }
                string text = useApp(use, app);
                text = text == result ? "" : text + "; ";
                text += compare(app, kind, use);
                if (text) {
                    wrong{text} = (wrong{text} ?? ()) + place;
                }
            }
            if (m_options.verbose > 2) {
                printf("%s, %s: %d places, %d starts stopped\n", kind, use, count, stopped_starts);
            }
            assertEq({}, wrong, sprintf("%s, %s: %d places", kind, use, count));
            assertGe(10, stopped_starts, use);
        }
    }

    #! Lets the load of an app fail, or gives it a wrong definition; returns the path of the file that does it
    private string setFault(string app, string fault) {
        string file = tmp.path + "/cat/apps/" + app + (fault == "app" ? "/bad-app" : "/bad");
        File f();
        f.open2(file, O_CREAT | O_WRONLY | O_TRUNC, 0644);
        f.write(fault);
        f.close();
        return file;
    }

    #! An app whose start by the host fails after the app was registered is refused until the host starts it again
    /** An app whose definition is wrong stays refused, also when its file is corrected: the process does not load it
        again
    */
    failedTest() {
        foreach string kind in (kinds) {
            foreach string use in (uses) {
                foreach string fault in (Faults) {
                    string label = sprintf("%s, %s, fault %s", kind, use, fault);
                    string app = nextApp(kind);
                    string file = setFault(app, fault);
                    string reason = fault == "app" ? "^HASHDECL-INIT-ERROR: "
                        : "^JAVASCRIPT-EXCEPTION: .*made-up fault";
                    assertRegex(reason, useApp("host start", app), label);
                    unlink(file);
                    if (use != "host start") {
                        assertEq(Refused{use}, useApp(use, app), label);
                    }
                    if (fault == "app") {
                        assertRegex(reason, useApp("host start", app), label);
                        continue;
                    }
                    assertEq("started", useApp("host start", app), label);
                    assertEq("", compare(app, kind, use), label);
                }
            }
        }
    }

    #! The first use fails, and the cause ends before the module could start the app again
    /** After a lookup of the connection type the module starts the app again at once, and the app is complete.  After
        another first use the app is refused until the host starts it, or the module after some time
    */
    retriedTest() {
        foreach string kind in (kinds) {
            foreach string use in (uses) {
                string result = getResult(use, kind);
                bool again = use =~ / type$/ ? True : False;
                foreach string fault in (Faults) {
                    if (fault == "app") {
                        continue;
                    }
                    string label = sprintf("%s, %s, fault %s", kind, use, fault);
                    string app = nextApp(kind);
                    string file = setFault(app, fault);
                    own.before(sub () { unlink(file); });
                    string first = useApp(use, app);
                    assertRegex(again ? "^JAVASCRIPT-EXCEPTION: app \"APP\" could not be started$"
                        : use == "host start" ? "^JAVASCRIPT-EXCEPTION: .*made-up fault"
                        : "^APP(-ACTION)?-ERROR: application \"APP\" is not registered$", first, label);
                    assertEq(!again, exists OwnStart::getMember("app_start_failures"){app}, label);
                    if (again) {
                        own.ended.get(60s);
                    } else {
                        if (use != "host start") {
                            assertEq(Refused{use}, useApp(use, app), label);
                        }
                        assertEq("started", useApp("host start", app), label);
                    }
                    assertEq(result, useApp(use, app), label);
                    assertEq("", compare(app, kind, use), label);
                }
            }
        }
    }

    #! The first connection that a workspace uses starts all apps of the module, so this comes last
    connectionTest() {
        call_static_method("TypeScriptActionInterface::TenantActionRunner", "setTenantContextResolver",
            *hash<auto> sub (AbstractConnection conn) {
                if (SandboxManager::isRestricted()) {
                    return {"tenant": "stopped-start", "connection": conn.name, "conn_opts": conn.getRealOptions()};
                }
            });
        hash<string, hash<string, string>> good;
        hash<string, list<string>> wrong = {};
        foreach string app in (done) {
            string kind = (app =~ x/^([A-Za-z]+)/)[0];
            hash<string, string> now = AppNextUseTest::govern(workspace, "connection",
                (AppNextUseTest::getConnection(app),));
            now = map {$1.key: AppNextUseTest::neutral($1.value, app)}, now.pairIterator();
            if (!good{kind}) {
                # the undisturbed one
                good{kind} = now;
                assertRegex("action1", now.request, kind);
                assertNRegex("^[A-Z]+-[A-Z-]+: ", now.request, kind);
            } else if (now != good{kind}) {
                string text = sprintf("%y", now);
                wrong{text} = (wrong{text} ?? ()) + app;
            }
        }
        assertEq({}, wrong, done.size() + " apps");
    }
}
