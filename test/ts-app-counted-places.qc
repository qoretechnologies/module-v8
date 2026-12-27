# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT

%include ts-app-stopped-start.qc

#! Starts that are stopped at each place, with as many apps as the places need
/** The places are counted on apps of their own, which nobody stops.  Then further apps are added, also while the test
    runs, so that no number in a test has to be larger than the number of places
*/
class AppCountedPlacesTestBase inherits AppStoppedStartTestBase {
    private {
        #! the number of catalogue directories that were added
        int added = 0;
    }

    #! Creates the test
    /** @param name the name of the test
        @param counts the number of apps of each kind that the test begins with; two for each kind that is counted
    */
    constructor(string name, hash<string, int> counts) : AppStoppedStartTestBase(name, counts) {
    }

    #! Counts the places of a start that nobody stops
    /** The first app of a process has one place more than all others.  So the number is that of the second one, and the
        third one must have the same: places that a later app has more would not be stopped

        @param kind the kind of the app
        @param use starts an app
        @param counted decides if a place counts; all places if not set

        @return the number of places
    */
    private int countPlaces(string kind, code<auto(string)> use, *code<bool()> counted) {
        supplyApps(kind, 3);
        list<int> rv = ();
        for (int i = 0; i < 3; ++i) {
            string app = nextApp(kind);
            int count = 0;
            StopPlace stop(NOTHING, sub (int tid) {}, bool sub () {
                if (!counted || counted()) {
                    ++count;
                }
                return False;
            });
            hash<auto> h = runStopped(stop, auto sub () { return use(app); });
            if (h.error) {
                throw "TEST-ERROR", sprintf("app %y: %s: %s", app, h.error, h.desc);
            }
            rv += count;
        }
        assertEq(rv[1], rv[2], kind + ": all apps after the first one have the same number of places");
        return rv[1];
    }

    #! Adds apps until a number of them has not been used
    private supplyApps(string kind, int unused) {
        int more = unused - (counts{kind} - used{kind});
        if (more <= 0) {
            return;
        }
        # the module registers all apps of a map: this one has only the new ones; they are also in the catalogue, where
        # a new process finds them
        string dir = sprintf("%s/more%d", tmp.path, ++added);
        list<string> apps = map kind + (counts{kind} + $1 + 1), xrange(more);
        mkdir(dir);
        symlink(tmp.path + "/cat/apps", dir + "/apps");
        map mkdir(dir + "/apps/" + $1), apps;
        foreach string catalogue in (dir, tmp.path + "/cat") {
            File f();
            f.open2(catalogue + "/ts-app-dirs.yaml", O_CREAT | O_WRONLY | O_APPEND, 0644);
            f.write((map $1 + ": " + $1, apps).join("\n") + "\n");
            f.close();
        }
        map ProviderIndexUtil::addAppToCache({
            "name": $1,
            "scheme": "tsrest-" + $1.lwr(),
            "display_name": $1,
            "short_desc": $1,
            "desc": $1,
        }), apps;
        int registered = call_static_method(Interface, "registerPendingAppsFromIndex", dir + "/apps");
        if (registered != more) {
            throw "TEST-ERROR", sprintf("%d of %d apps were added", registered, more);
        }
        counts{kind} += more;
    }
}
