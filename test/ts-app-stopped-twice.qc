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

#! Starts of an app that are stopped one after the other: the next start completes the app
class AppStoppedTwiceTest inherits AppStoppedStartTestBase {
    #! Creates the test
    /** @param part the part of the cases that is run, from 1 to 4: each part takes a few minutes
    */
    constructor(int part) : AppStoppedStartTestBase("App stopped twice " + part, {
        "Plain": part < 3 ? 4000 : 1,
        "Many": part > 2 ? 2000 : 1,
        "Big": part == 4 ? 10 : 1,
        "Tables": part == 3 ? 1500 : 1,
    }) {
        switch (part) {
            case 1:
                addTestCase("two starts that are stopped, at each pair of places", \pairsTest());
                break;
            case 2:
                addTestCase("three starts that are stopped, at each pair of places", \threeTest());
                break;
            case 3:
                addTestCase("two starts of an app with tables that are stopped", \tablesTest());
                addTestCase("two starts of an app with more actions that are stopped", \manyTest());
                break;
            case 4:
                addTestCase("a start that is stopped, and one whose load fails", \faultTest());
                addTestCase("a load that fails after fewer and after more actions than the one before", \bigTest());
                break;
        }
        set_return_value(main());
    }

    #! Runs a start that is stopped at a place; returns False if the start has no such place
    private bool stopStart(string app, int place) {
        StopPlace stop(place, \cancel());
        runStopped(stop, auto sub () { return AppStoppedTwiceTest::start(app); });
        return stop.reached;
    }

    #! What is registered of an app
    private static string getState(string app) {
        return sprintf("%y %y %y", (select DataProviderActionCatalog::getAllAppsNoInit(), $1.name == app).size(),
            sort(map $1.action, DataProviderActionCatalog::getActionsNoInit(app)),
            sort(keys AppStoppedTwiceTest::getMember("actionmap"){app}));
    }

    #! Stops the first start at each place, and each time the second one at each place
    /** @param kind the kind of the apps
        @param last the places of a third start that is stopped, given the first two; no third start if not set
        @param states the first start is stopped only once for each state of the registries that it leaves
    */
    private stopPairs(string kind, *code<int(int, int)> last, *bool states) {
        hash<string, list<string>> wrong = {};
        hash<string, bool> seen = {};
        int count = 0;
        for (int first = 1; ; ++first) {
            bool reached = True;
            for (int second = 1; ; ++second) {
                string app = nextApp(kind);
                if (!stopStart(app, first)) {
                    reached = False;
                    break;
                }
                if (states && second == 1) {
                    string state = replace(AppStoppedTwiceTest::getState(app), app, "APP");
                    if (seen{state}) {
                        break;
                    }
                    seen{state} = True;
                }
                if (!stopStart(app, second)) {
                    break;
                }
                ++count;
                if (last) {
                    stopStart(app, last(first, second));
                }
                if (string text = checkApp(app, NOTHING, True)) {
                    text = replace(text, app, "APP");
                    wrong{text} = (wrong{text} ?? ()) + sprintf("%d %d", first, second);
                }
            }
            if (!reached) {
                break;
            }
        }
        if (m_options.verbose > 2) {
            printf("%s: %d pairs, %d states\n", kind, count, seen.size());
        }
        assertEq({}, wrong, sprintf("%s: %d pairs", kind, count));
        assertGt(100, count, kind);
    }

    pairsTest() {
        stopPairs("Plain");
    }

    threeTest() {
        # the third one is stopped where the second one was, and where the first one was
        stopPairs("Plain", int sub (int first, int second) { return second % 2 ? first : second; });
    }

    manyTest() {
        # the first start is stopped once for each state that it leaves
        stopPairs("Many", NOTHING, True);
    }

    #! Runs a start whose load of the app fails after a number of actions; returns the error, if any
    private *hash<ExceptionInfo> failLoad(string app, int actions) {
        string bad = tmp.path + "/cat/apps/" + app + "/bad";
        File f();
        f.open2(bad, O_CREAT | O_WRONLY | O_TRUNC, 0644);
        f.write(actions.toString());
        f.close();
        on_exit unlink(bad);
        try {
            AppStoppedTwiceTest::start(app);
        } catch (hash<ExceptionInfo> ex) {
            return ex;
        }
    }

    #! Returns an empty string if an error is the one of the app alone, or the errors
    private static string getOtherErrors(hash<ExceptionInfo> ex) {
        list<string> errors = ();
        *hash<ExceptionInfo> e = ex;
        while (e) {
            errors += e.err + ": " + e.desc;
            e = e.next;
        }
        return errors[0] =~ /made-up fault/ && !(select errors, $1 =~ /RUNTIME-TYPE-ERROR/) ? "" : errors.join("; ");
    }

    faultTest() {
        hash<string, list<string>> wrong = {};
        int count = 0;
        for (int place = 1; ; ++place) {
            bool reached = True;
            foreach int actions in (xrange(4)) {
                string app = nextApp("Many");
                if (!stopStart(app, place)) {
                    reached = False;
                    break;
                }
                string text;
                # an app that is loaded is not loaded again
                if (*hash<ExceptionInfo> ex = failLoad(app, actions)) {
                    ++count;
                    text = AppStoppedTwiceTest::getOtherErrors(ex);
                }
                text += checkApp(app, NOTHING, True);
                if (text) {
                    text = replace(text, app, "APP");
                    wrong{text} = (wrong{text} ?? ()) + sprintf("%d %d", place, actions);
                }
            }
            if (!reached) {
                break;
            }
        }
        if (m_options.verbose > 2) {
            printf("%d loads that failed after a stop\n", count);
        }
        assertEq({}, wrong);
        assertGt(20, count);
    }

    bigTest() {
        foreach int actions in (0, 1, 3, 10) {
            string app = nextApp("Big");
            StopPlace stop(NOTHING, \cancel(), bool sub () {
                return (AppStoppedTwiceTest::getMember("actionmap"){app} ?? {}).size() == 3;
            });
            hash<auto> rv = runStopped(stop, auto sub () { return AppStoppedTwiceTest::start(app); });
            assertTrue(stop.reached);
            assertTrue(exists rv.error);
            *hash<ExceptionInfo> ex = failLoad(app, actions);
            assertTrue(exists ex, "the app was loaded again");
            assertEq("", ex ? AppStoppedTwiceTest::getOtherErrors(ex) : "", "error after " + actions);
            # one start registers all
            assertEq("", checkApp(app), sprintf("stopped after 3, then failed after %d", actions));
            assertEq(41, DataProviderActionCatalog::getActionsEx(app).size());
        }
        # without a stop before
        string app = nextApp("Big");
        *hash<ExceptionInfo> ex = failLoad(app, 0);
        assertTrue(exists ex);
        assertEq("", ex ? AppStoppedTwiceTest::getOtherErrors(ex) : "");
        assertEq("", checkApp(app));
    }

    tablesTest() {
        stopPairs("Tables", NOTHING, True);
    }
}
