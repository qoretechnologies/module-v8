# -*- mode: qore; indent-tabs-mode: nil -*-
#! Qore TypeScriptActionInterface module: the status of the apps for tenants

/*  Copyright (C) 2026 Qore Technologies, s.r.o.

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in
    all copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.
*/

#! contains all public definitions in the TypeScriptActionInterface module
public namespace TypeScriptActionInterface {
#! What an action needs that tenants do not get
/** Empty while a sandbox governs the code that asks: then only the names of the actions are given

    @since TypeScriptActionInterface 1.5.3
*/
public hashdecl TsTenantUnavailableAction {
    #! the builtin of Node.js
    *string builtin;

    #! the package that needs it; not set for the app's own code
    *string package;
}

#! A refusal of a builtin while a function of an app ran for a tenant
/** @since TypeScriptActionInterface 1.5.3
*/
public hashdecl TsTenantRuntimeRefusal {
    #! the action; not set for a function that belongs to the app and to no action
    *string action;

    #! the builtin of Node.js; not set if a file was refused
    *string builtin;

    #! when it was refused for the first time
    date time;
}

#! The status of an app for tenants (see TenantActionRunner::getAppStatus())
/** @since TypeScriptActionInterface 1.5.3
*/
public hashdecl TsTenantAppStatus {
    #! the name of the app in DataProvider::DataProviderActionCatalog
    string app;

    #! the directory of the app in the catalogue; not set for an app of a script
    *string id;

    #! @ref TenantActionRunner::AppUnprobed "AppUnprobed", @ref TenantActionRunner::AppPending "AppPending",
    #! @ref TenantActionRunner::AppAvailable "AppAvailable" or @ref TenantActionRunner::AppUnavailable "AppUnavailable"
    string state;

    #! the generation of the last change of this status (see TenantActionRunner::getAppStatusGeneration()); 0 if it
    #! never changed
    int generation;

    #! where the status is from: \c "none", \c "probe" (TenantActionRunner::probeApps()) or \c "call" (the app of a
    #! call did not load)
    string source;

    #! when the app was probed or refused; set if \c source is \c "probe" or \c "call"; not set for \c "call" while a
    #! sandbox governs the code that asks
    *date probed;

    #! why the app is unavailable: \c "builtin" (it needs a builtin that tenants do not get while it loads), \c "load"
    #! (another error while it loads) or \c "scan" (its files cannot be read); why it is unprobed: \c "unlisted"
    *string reason;

    #! the builtin that the app needs, if that is the reason; not set while a sandbox governs the code that asks
    *string builtin;

    #! the package that needs the builtin, if it is known; not set while a sandbox governs the code that asks
    *string package;

    #! the error for the host, which can have paths of the host; not set while a sandbox governs the code that asks
    *string error;

    #! reserved for actions that tenants cannot run, by name; always empty in this version
    hash<string, hash<TsTenantUnavailableAction>> unavailable_actions = {};

    #! the actions whose sources name a builtin that tenants do not get, by name: a hint, no call is refused for it
    hash<string, hash<TsTenantUnavailableAction>> possibly_unavailable = {};

    #! the calls that were refused while a function of the app ran
    /** Since the app was registered, moved, invalidated or probed.  A hint, no later call is refused for it.  Each
        action and builtin is there once, with at most 100 entries for an app and 10 for an action: a list with so many
        entries can be incomplete.  A refusal that the app handles, or whose error it replaces by its own, is not there;
        an error of the app that has the text of a refusal is there.  Empty while a sandbox governs the code that asks
    */
    list<hash<TsTenantRuntimeRefusal>> refused_at_runtime = ();
}
}

#! contains all private definitions in the TypeScriptActionInterface module
namespace Priv {
#! A probe of an app that runs: the threads that ask for the same app wait for it
class TenantAppProbe {
    public {
        #! if the probe has ended, with or without a result
        bool done = False;

        #! what TenantActionRunner::probeApps() returns for the app; not set if the probe failed
        *hash<auto> result;
    }
}

#! The entry of an app
hashdecl TsAppEntry {
    #! the status as it is given to host code; while the app is probed, that from before the probe
    hash<TsTenantAppStatus> status;

    #! the probe that runs; removed by a registration or an invalidation, so that its result is discarded
    *TenantAppProbe probe;

    #! new with each registration, invalidation, directory and result of a probe, also without a result before; see
    #! TenantAppStatuses::getMark()
    int mark;
}

#! The table of the statuses
/** Every app that the module knows has its entry from its registration on, so that a read needs nothing else.  The lock
    is held for the table only: nothing is loaded or read, no other lock is taken and no other code is called under it.
    So it can be taken while any other lock of the module is held
*/
class TenantAppStatuses {
    private:internal {
        static Mutex lock();

        #! for the threads that wait for a probe
        static Condition cond();

        static hash<string, hash<TsAppEntry>> entries = {};

        #! the apps that were removed: a new registration of one of them is a change
        static hash<string, bool> removed = {};

        #! grows with every change of a status
        static int generation = 0;

        #! the maximum number of entries in \c refused_at_runtime of an app
        const MaxRuntimeRefusals = 100;

        #! the maximum number of entries of one action, or of the functions that belong to none
        const MaxActionRefusals = 10;

        #! the last mark that was given; see getMark()
        static int last_mark = 0;
    }

    #! Makes an app known that is registered from the index or that is completed; an entry that exists stays
    /** @param app the app
        @param id the directory of the app in the catalogue
        @param moved if the app is loaded from another directory from now on: what is known of the files of the old one
        is forgotten, and what a call or a probe finds out about them is not recorded any more
    */
    static note(string app, *string id, bool moved = False) {
        AutoLock al(lock);
        bool known = exists entries{app};
        if (!known) {
            TenantAppStatuses::addLocked(app);
        } else if (moved) {
            TenantAppStatuses::resetLocked(app);
        }
        if (id && entries{app}.status.id != id) {
            entries{app}.status.id = id;
            if (known) {
                # the directory is a part of the status
                TenantAppStatuses::changedLocked(app);
            }
        }
    }

    #! Records a new registration of an app: what was known of another one with its name is not valid for it
    static register(string app) {
        AutoLock al(lock);
        if (entries{app}) {
            TenantAppStatuses::resetLocked(app);
        } else {
            TenantAppStatuses::addLocked(app);
        }
    }

    #! Removes an app
    static forget(string app) {
        AutoLock al(lock);
        if (*hash<TsAppEntry> e = remove entries{app}) {
            removed{app} = True;
            ++generation;
            if (e.probe) {
                # those that wait for the probe see that the app is gone
                e.probe.done = True;
                cond.broadcast();
            }
        }
    }

    #! Forgets the results of apps
    /** @param apps the apps; names without an entry are ignored

        @return the generation
    */
    static int reset(list<string> apps) {
        AutoLock al(lock);
        map TenantAppStatuses::resetLocked($1), apps, entries{$1};
        return generation;
    }

    static list<string> getNames() {
        AutoLock al(lock);
        return keys entries;
    }

    static int getGeneration() {
        AutoLock al(lock);
        return generation;
    }

    #! Returns the status of an app as host code gets it
    static *hash<TsTenantAppStatus> get(string app) {
        AutoLock al(lock);
        return entries{app} ? TenantAppStatuses::getLocked(entries{app}) : NOTHING;
    }

    #! Returns the statuses of all apps, all of the same moment
    static hash<string, hash<TsTenantAppStatus>> getAll() {
        AutoLock al(lock);
        hash<string, hash<TsTenantAppStatus>> rv = {};
        map rv{$1.key} = TenantAppStatuses::getLocked($1.value), entries.pairIterator();
        return rv;
    }

    #! Returns the entry by which calls are judged: during a probe, the one from before
    static *hash<TsTenantAppStatus> getJudged(string app) {
        AutoLock al(lock);
        return entries{app}.status;
    }

    #! Returns the mark of an app, which changes when the app is registered again, invalidated, moved or probed
    /** Taken before the source of the app is read: what a call finds out about this source is recorded only if the mark
        is still the same then, so that it is not recorded for another app with the name

        @return the mark; 0 if the app is not known
    */
    static int getMark(string app) {
        AutoLock al(lock);
        return entries{app}.mark ?? 0;
    }

    #! Records that the program of a call could not be built, as the app needs a builtin
    /** @param app the app
        @param mark the mark of the app from before the build; see getMark()
        @param builtin the builtin
    */
    static noteBuild(string app, int mark, string builtin) {
        AutoLock al(lock);
        *hash<TsTenantAppStatus> old = entries{app}.status;
        if (!old || entries{app}.mark != mark
            || (old.state == TenantActionRunner::AppUnavailable && old.builtin == builtin)) {
            return;
        }
        hash<TsTenantAppStatus> status = TenantAppStatuses::newStatus(app, old.id);
        status.state = TenantActionRunner::AppUnavailable;
        status.source = "call";
        status.probed = now_us();
        status.reason = "builtin";
        status.builtin = builtin;
        status.refused_at_runtime = old.refused_at_runtime;
        entries{app}.status = status;
        TenantAppStatuses::changedLocked(app);
    }

    #! Records that something was refused while a function of an app ran; each action and builtin once
    /** @param app the app
        @param mark the mark of the app from before the build of the program that ran the function; see getMark(); not
        given if the program is not known (see TenantActionRunner::mapError())
        @param action the action, if the function belongs to one
        @param builtin the builtin that was refused, if any
    */
    static noteRefusal(string app, *int mark, *string action, *string builtin) {
        AutoLock al(lock);
        if (!entries{app} || (exists mark && entries{app}.mark != mark)
            || entries{app}.status.refused_at_runtime.size() >= MaxRuntimeRefusals
            || (select entries{app}.status.refused_at_runtime, $1.action == action && $1.builtin == builtin)
            || (select entries{app}.status.refused_at_runtime, $1.action == action).size() >= MaxActionRefusals) {
            return;
        }
        hash<TsTenantRuntimeRefusal> refusal({"time": now_us()});
        if (action) {
            refusal.action = action;
        }
        if (builtin) {
            refusal.builtin = builtin;
        }
        push entries{app}.status.refused_at_runtime, refusal;
        TenantAppStatuses::changedLocked(app);
    }

    #! Begins a probe
    /** @param app the app
        @param other set to the probe that another thread makes of the app, if any; see wait()

        @return the probe to end with end(); @ref nothing if another thread probes the app, or if the app is not known:
        it has no status then
    */
    static *TenantAppProbe begin(string app, reference<*TenantAppProbe> other) {
        AutoLock al(lock);
        if (!entries{app}) {
            return;
        }
        if (entries{app}.probe) {
            other = entries{app}.probe;
            return;
        }
        TenantAppProbe probe();
        entries{app}.probe = probe;
        TenantAppStatuses::changedLocked(app);
        return probe;
    }

    #! Waits for the end of a probe that another thread makes, and returns its result, if it has one
    static *hash<auto> wait(TenantAppProbe other) {
        AutoLock al(lock);
        while (!other.done) {
            cond.wait(lock);
        }
        return other.result;
    }

    #! Ends a probe
    /** Called with the cancellation of the thread deferred.  Without a status the one from before is valid again; also
        if the app was registered again or invalidated meanwhile, as the result is not one of the present app

        @param app the app
        @param probe the probe
        @param status the new status; replaces the old one as a whole
        @param result what the threads get that wait for the probe
    */
    static end(string app, TenantAppProbe probe, *hash<TsTenantAppStatus> status, *hash<auto> result) {
        AutoLock al(lock);
        if (probe.done) {
            # the app was removed, registered again or invalidated
            return;
        }
        probe.done = True;
        probe.result = result;
        remove entries{app}.probe;
        if (status) {
            if (*string id = entries{app}.status.id) {
                status.id = id;
            }
            entries{app}.status = status;
            # what an older program finds out is not valid after the probe: the files can have been repaired before it
            entries{app}.mark = ++last_mark;
        }
        TenantAppStatuses::changedLocked(app);
        cond.broadcast();
    }

    #! Returns a status without a result
    static hash<TsTenantAppStatus> newStatus(string app, *string id) {
        hash<TsTenantAppStatus> rv({
            "app": app,
            "state": TenantActionRunner::AppUnprobed,
            "generation": 0,
            "source": "none",
            "reason": "unlisted",
        });
        if (id) {
            rv.id = id;
        }
        return rv;
    }

    private:internal static addLocked(string app) {
        entries{app} = <TsAppEntry>{"status": TenantAppStatuses::newStatus(app), "mark": ++last_mark};
        if (remove removed{app}) {
            TenantAppStatuses::changedLocked(app);
        }
    }

    private:internal static resetLocked(string app) {
        *TenantAppProbe probe = remove entries{app}.probe;
        if (probe) {
            probe.done = True;
            cond.broadcast();
        }
        entries{app}.mark = ++last_mark;
        hash<TsTenantAppStatus> old = entries{app}.status;
        # an app without any result stays as it is
        if (probe || old.source != "none" || old.refused_at_runtime) {
            entries{app}.status = TenantAppStatuses::newStatus(app, old.id);
            TenantAppStatuses::changedLocked(app);
        }
    }

    private:internal static changedLocked(string app) {
        entries{app}.status.generation = ++generation;
    }

    private:internal static hash<TsTenantAppStatus> getLocked(hash<TsAppEntry> entry) {
        hash<TsTenantAppStatus> rv = entry.status;
        if (entry.probe) {
            rv.state = TenantActionRunner::AppPending;
            remove rv.reason;
            remove rv.builtin;
            remove rv.package;
            remove rv.error;
        }
        return rv;
    }
}

#! Marks the time in which the module can have logged in for a call: it has made a client of the connection
/** A refusal of an app's function does not say then that nothing happened (see TenantActionRunner)
*/
class TenantClientScope {
    private:internal {
        *bool before = _tenant_client_made;
    }

    constructor() {
        _tenant_client_made = True;
    }

    destructor() {
        _tenant_client_made = before;
    }

    #! Returns @ref True if the calling thread is in such a time
    static bool isActive() {
        return _tenant_client_made ?? False;
    }
}
}

#! if the module has made a client of the connection for the call that this thread makes (see TenantClientScope)
thread_local *bool _tenant_client_made;
