# Lazy app loading in TypeScriptActionInterface

## Problem

When `TypeScriptActionInterface` is loaded, the master catalogue
(`ts/dist/index.js` → `ActionsCatalogue`) eagerly `require()`s **all ~100
apps**, each pulling in its SDK. Measured peak in the `qorus-alpine` image:

- master catalogue (all apps): **~1.9 GB** in the embedded-V8 ts-proxy
- a single app (Paddle): **~430 MB**

In a memory-constrained CI/k8s pod this OOM-kills the ts-proxy subprocess,
surfacing to Qorus as a Qore `SOCKET-NOT-OPEN` on the ts-proxy IPC socket
(see `design/ts-proxy.md`). It also slows every startup that touches one app.

## Key constraint: transparency

The change must be **transparent to API consumers** — `getDataProvider()`,
`getChildProviderEx()`, the `tsrest-<app>` connection schemes, action schemas
and `doRequest()` must behave identically. Callers must never have to call
`initApp()` themselves.

## The existing model already gives us the vehicle

This is the *within-module* continuation of an existing, already-transparent
**cross-module** lazy model:

1. **Data index** — `qctl update-index` writes `$OMQ_DIR/etc/qore-data-index.yaml`
   (`ProviderIndexUtil`). It holds, per app, the full browse metadata
   (`name`, `display_name`, `desc`, `groups`, `scheme: tsrest-<app>`, `logo`,
   `supports_*`, actions) plus `appmap`/`schememap` (app/scheme → providing
   `.qmod`).
2. **Browse is already lazy** — `ProviderIndexUtil::getCachedApps()` /
   `tryGetAppInfo()` / `tryGetApproximateActionsForApp()` serve the catalogue
   from the index **with no module loaded**.
3. **Access is already lazy** — `DataProviderActionCatalog` calls
   `ProviderIndexUtil::checkAppModule(app)` (and the scheme equivalent) on first
   touch; that loads the *providing module* and the
   `registerPendingApp(app, () => initApp(app))` /
   `registerPendingScheme(...)` closures drive the on-demand init.

So today the laziness stops at the **module** boundary: `checkAppModule("Paddle")`
loads `TypeScriptActionInterface`, which then loads **all** 100 apps.

## Qualified discovery inventory

Provider-index generation is a qualified discovery operation. The lightweight identity inventory described in
[producer-schema-boundary.md](producer-schema-boundary.md) is independent of lazy schema materialization: pending and
eager registrations record exact identities, and a failed materialization cannot silently disappear from the index.

## Design: extend the same model one level down

On load, the module registers **every app it provides as pending** (cheap,
metadata-only) through the *standard* path, and only loads an app's JS+SDK when
its pending closure fires.

### 1. Lightweight catalogue (done)
`ActionsCatalogue` no longer statically imports the ~100 apps. It exposes:
- `loadAppFromPath(api, appDir)` — `require()` one app dir, map it
  (`processNewApp`) and register its actions on demand.
- `initializeCatalogue()` only sets up the small custom/existing sets.
- `registerAppActions()` registers the existing apps (`EXISTING_APPS`) first, so that a custom app with the name of one
  of them is refused, each with `registerOrSkipExistingApp()`: if the module that provides the app is missing or broken,
  only this app is left out (qoretechnologies/qore#10091). What this module keeps of it is removed, so that it is not
  started again and its name is free; the error is logged once and is in `getInitializationFailures()`, and the
  discovery inventory still has the app, so that a qualification finds it missing. If the app is registered and one of its actions
  fails, the app stays. Then come the custom apps, each with `registerOrSkipApp()`: one that cannot be loaded or
  registered is undone as a whole, logged and left out; the others are registered. An app that is registered in one of
  these two ways can register only its own actions, as the undo removes no others. Every later program of the same pool
  leaves out the same apps, as a refused duplicate would otherwise give its functions to the app that has the name. A
  skipped app is not a failed one (see below): nothing is kept for it, and it is not started again. So a stop of the
  registration, which includes a limit of the caller's sandbox (`TsaiProcessState::StopErrors`), is raised and never
  leaves an app out: unlike the start of a lazy app below, where a limit is a failure of the app that is tried again.
  Tests: `test/ts-custom-app-skip.qtest`, `test/ts-existing-app-skip.qtest`, `ts/src/tests/actions-catalogue.test.ts`.

Result: the master is now lightweight (it is loaded only to provide
`loadAppFromPath`).

### 2. Register pending from the index (replaces the manifest)
There is **no bespoke manifest** — the index is the manifest. On module init,
when the data index is available:
- enumerate the module's own `apps/` directories (dir name → `scheme =
  "tsrest-<dir>"`), cross-reference `ProviderIndexUtil::getCachedApps()` by
  `scheme` to get the app `name` (+ any metadata needed for the pending stub),
- register each app pending via the existing primitives:
  - `appmap{name} = <AppInfo>{app: {name, display_name, …}, pending_path: appDir}`
  - `ConnectionSchemeCache::registerPendingScheme("tsrest-"+name, () => initApp(name))`
  - `DataProviderActionCatalog::registerPendingApp(name, () => initApp(name), modulePath)`

These are the exact closures `checkAppModule` already relies on, so catalogue
drill-in and connection resolution trigger `initApp` with **zero caller
changes** — that is what makes it transparent.

The directory of an app cannot be derived from its name, so a complete load writes the names of the apps by directory to
`ts-app-dirs.yaml` next to the catalogue's script. `readAppDirMap()` reads this map for the registration above and for
the programs of tenants. A map that cannot be read or parsed, or that is not a hash of app names, is logged and counts
as no map: every app is loaded, and the map is written anew. A map that is cut off is not mistaken for a whole one: it
is one YAML flow mapping, which cannot be parsed without its closing brace. Any other error is raised, such as the one
of a thread that was cancelled.

### 3. On-demand load completes the pending entry
`initApp(name)` for a pending entry (`AppInfo.pending_path` set) calls
`TypeScriptActionInterfacePriv::loadAppFromPath(path)` → master
`actionsCatalogue.loadAppFromPath(Api, path)`. The load re-enters `registerApp`
with the fully-mapped app; `registerApp` must **complete the existing pending
entry** (fill in the closures/pool, leave the already-correct pending
scheme/catalogue in place) rather than throw "already registered" or
re-register the scheme/catalogue. This is the one careful framework change.

### 4. Dual mode (index build vs runtime)
- **runtime** (index present for this module): register pending (above).
- **`qctl update-index` / no index**: fall back to the current full load (load
  the catalogue and initialize all apps) so the index can be (re)built. The
  index is built once at image-build time; runtime only reads it.

### 5. Phase 3 — dynamic option values (handled by the lazy-init triggers)
Options whose `allowed_values`/`default_value` are functions (e.g.
`getPaddleProductIdAllowedValues`) can't be served from the index. They are
served by the app's action data provider, which is only reachable through
`TypeScriptActionRootDataProvider::getChildProviderImpl()` (→ `initApp`) or
`DataProviderActionCatalog::getAppEx()` (→ `initApp`); both transparently load
the app on access, after which the dynamic values resolve normally. Verified:
accessing a pending app's action request type loads only that app and exposes
the dynamic-allowed-values option. No extra code is required.

## An app that cannot start

An app closes only itself. Qore's check of a sandboxed caller (`DataProviderSandboxCheck`) knows the module of a
connection, not its app, and refuses the whole module while an app of it is pending, because the declarations of that
app (`external_io`, `sandbox_aware`) are not known. A failed start leaves the app pending there. So after a failed start
of the host, the end of `TypeScriptActionInterface::initAppUnchecked()`:
1. records the failure (`app_start_failures`): from then on, restricted code is refused the app by name;
2. clears the marker of the start (`app_init_inprogress`) in the same section of `app_init_lock`;
3. takes the app out of the catalogue with `DataProviderActionCatalog::deregisterDynamicApp()`, which only removes the
   catalogue's records in memory (`TypeScriptActionInterface::deregisterDynamicApp()` also deletes the app's directory),
   if the entry of the catalogue is the one that the module registered (see below). An app that another module registers
   (`registerExistingApp()`) stays, too: this module could not register it again;
4. takes the app's connection scheme out if it is still pending: a caller that loads all schemes
   (`ConnectionSchemeCache::getLoadAll()`) would fail each time;
5. reports the failure again, as the removal also removes it: hosts show the reason from there.

The order matters: with 3 before 1, a connection of the app could be used without a check, as an app's connection scheme
is registered before the app. With 3 before 2, the thread that has the app's place in the catalogue could wait for the
marker while this thread waits for the catalogue. `app_removals` keeps a new start away until 5 is done.

An app whose load did not end is made pending again after 2 (`restorePendingApp()`). What this needs is stored before
the load (`app_loads`), so the next start of the app can do it as well.

Each mark that other threads wait for (`app_init_inprogress`, `app_removals`, `app_changes`) belongs to an object of the
call that sets it (`app_mark_owners`, weak references). A mark whose object is gone counts no more: whoever uses the app
next removes it first (`dropEndedMarks()`), and a thread that waits for a mark does so each time it wakes up
(`dropEndedMarksLocked()`). The end of such a call wakes nobody by itself: the thread goes on with the next wake-up,
which the next use of the app or the start of another one gives. The thread ID in a mark tells a thread its own marks
only; it does not tell whether the thread still runs, as IDs are used again.

Not a failure of the app:
- a start that served restricted code: the restrictions of the caller can be the cause. A lookup of the connection
  scheme runs as deferred module initialization, where no query tells restricted code from the host, so it never counts;
- the end of a thread that was cancelled, or whose program was interrupted. Only `thread_cancelled()` and the code of
  the error tell this, never its text, which the app chooses: an app whose error looks like a stop would stay pending
  and close the module to restricted code. A limit that was reached or a refused access is a failure of the app;
- an error after the app was registered, such as that of one of its actions;
- an error for a name that no app of the module has: any caller can choose it, so nothing is kept or started for it, and
  an app that other code registered with the name stays.

The host starts a failed app again with `initApp()` at any time. The cause can also be temporary, such as a lack of
files or memory, and the use of any other app is enough for the first start, as the catalogue starts all pending apps of
the module. So the module starts the app again itself 10 minutes after its last start (`QORE_TYPESCRIPT_APP_RETRY_SECS`;
monotonic clock). A thread of the module does it (`appRetryMain()`), not the next use of the app: once the app and its
scheme are out of the registries, a lookup of the app, of its actions or of its scheme no longer reaches the module.
- No sandbox governs the thread (`createSystemThreadCall()`), so a start has the rights of the module and its result
  does not depend on a user. Its failure is one of the host's start: steps 1 - 5 run again, and the time begins again.
- Restricted code and lookups of the app do not wait for it: until the app has started, they are refused at once. A
  caller can hold the lock of a module load that the start needs. Only the host's own `initApp()` of the same app waits
  until the start has ended, as for a start by any other thread, and so does a use by the host that makes a client of
  the app (`register_app_functions()`).
- There is one thread, and only while an app has failed; it starts one app after the other. It waits for the time of the
  next app; the end of the process wakes and cancels it (`stopAppRetries()`).
- The same thread starts an app at once after a lookup of its scheme has failed, which can be due to the restrictions of
  the caller: its result says if the app has failed.
- The thread takes the locks in the order of a lookup. A lookup of a pending scheme has a lock of
  `ConnectionSchemeCache` while it starts the app, or waits for another thread that does: before ConnectionProvider 3.10
  this is the lock of the registry, which every start needs to register the scheme. So the thread makes a start at once
  by a lookup of its own (`getScheme()`), and it leaves the app to another thread that starts it already. The scheme of
  a failed app is not pending, and its users do not wait.

The error of a scheme lookup has no reason, as it could have
paths of the host; the pending scheme is registered again, so the next lookup finds it.

## The last step of a start

A start prepares everything first and registers the app in one step (`publishApp()`), so an app is registered
completely or not at all, wherever the thread of the start is stopped. `defer_thread_cancel()` holds a stop back until
the step ends. The step runs no code of the app, makes no request and holds no lock that a start needs:
`RestClientDataProvider`, which gives the catalogue the generic API call action, is loaded at the end of this module's
initialization, and a stop is held back meanwhile: the catalogue would load it at the start of the first app, and a
stop of that start would end the load. Qore does not load a module again whose load failed, so no app of the process
would have the action any more. This module does not require it with `%requires`: if other code's load of it was
stopped before, the apps must still start, without the action. The catalogue then tries the load at each start, also
in this step, and reports the error. If restricted code uses the app first, Qore gives this error no reason, so an
explicit start by the host raises the error of this module's own load. The order in the step:
1. the start is still the current one: an app that was removed since the start began (`app_removal_counts`) can be
   registered again as a newer version. The old start ends with `APP-START-OVERTAKEN` and changes nothing, also not the
   state of the newer app. This is checked again after each change of a registry, as a listener on the step's own
   thread can remove the app;
2. the catalogue has no app of other code with the name;
3. the root provider's child, and the maps that the connections of the app need;
4. the connection scheme: the catalogue adds the generic API call action only if the scheme is registered;
5. the actions that wait for their first use, the app with the generic API call action, and the actions for tables;
6. the maps of the module that say that the app has started.

If the catalogue refuses the app or an action, 3 and 4 are taken back (`unpublishConnection()`): the scheme only if it
is still the one that the step registered, and it is pending again if it was pending before. The catalogue keeps an
app that is not a dynamic one when it refuses an action of it; the app counts as failed, and the next start registers
the rest.

An action can be registered while its app starts in another thread, or in a listener of the catalogue on the same
thread. The entry of the action in `actionmap` says who gives it to the catalogue:
- without a mark, nobody has: the next step does (`registerWaitingAction()`). The start that loads the app's code enters
  its actions like this, and so is one registered while a failed app is taken out of the catalogue. An action that the
  catalogue refused in a step, and those of a failed app that was taken out, get this state again;
- `owner` is the number of the call that is giving the action to the catalogue at the moment (`handOverAction()`). A
  step leaves the action out, and any use of it but the catalogue's own does not see it. The call completes the
  registration, also if the app has started meanwhile: the catalogue takes a waiting action for an app that waits and
  for one that is registered;
- `waiting`: the catalogue got the action. It takes its own entry out before the first use; if that fails, only
  `actionmap` has the action still, and `initApp()` with the app's actions tries it again.

Every change of `actionmap`, with the check for it, is made in one section under `app_init_lock`. The lock is never held
in a call of the catalogue, so its listeners run without this lock. A stop of the thread is held back in the call, also
in what a listener does there, such as a start of the app. The mark goes away however the call ends (`endHandOver()`).

If the app's start fails meanwhile, it is not known if the catalogue has the action: the app is taken out of the
catalogue when the last call with an entry, a new start and another removal of the app have ended
(`app_late_removals`, `removeLateApp()`). The removal belongs to the start that failed (`app_removal_counts`): an app
that started since then, or that was registered with the name since then, stays.

A second registration of an action:
- the app has not started, or the first call has not ended: it gets an error, and the first one stays. The error is not
  recorded as a failure of the action;
- the app has started, and the action was not used yet: it replaces the first one as a whole;
- the action was used: its provider refuses the second one;
- the app's own code has an action with the name of one that other code registered first: the catalogue keeps the one of
  the other code, and the app starts without its own, with a line in the log. An error would end each start of the app.

The functions of an action that the host's own code registered with `registerAction()` exist only in the host's program.
A tenant's program loads the app's own code, which can have an action with the same name. `host_actions` says which
registered actions are the host's (`isHostAction()`), and a tenant's call of one is refused like the call of an action
that the program does not have (`TenantActionRunner::getFunction()`). The record is made before the catalogue stores the
action; while a registration that then fails is made, a tenant's call of the app's own action with the name is refused,
too.

Known limit: all registrations by the code of apps and scripts count as the app's own, also those by the code of another
app. A tenant's call runs the function that the app's own code gives the action when a tenant's program loads it. This
can be another one than the registered function, for example if the code of another app registered the action, if the
code of an app or a script replaced the action, or if an upload replaced the app and a tenant's program still loads the
app's former code. All of this code was loaded by the host.

If the registration ends with an error before the action is stored, the former record comes back, unless the app was
removed since. An error after the store, such as a stop of the thread in the delivery to the listeners, leaves the
action registered: its record and its provider stay. The owner of the registration notes the store (`ActionStoreOwner`).
The name alone does not say it, as other code can have registered an action with the name in the catalogue directly, and
the catalogue refuses the second one. If the catalogue takes no owner, it is asked for the name, unless it had an action
with the name before (`isActionStored()`). Known limit of that case: if other code registers the name in the catalogue
directly between this check and the store, the refused registration counts as stored, and its provider and its record
stay. Known limit: a removal does not wait for a registration by the host in an app that has started. If the app is
removed, registered again and started within such a registration, the action is stored in the newer version without the
record, and without its provider, which was registered in the removed version. If the newer version has an action with
the name that waits for its first use, the catalogue drops that one, while its entry stays in `actionmap`.

The provider of an action is registered before the action is stored. If the registration fails or is overtaken, only the
provider object that this call registered is removed, from the provider object of the app that it was registered in: a
newer version can have an action with the name. A first use compares the count of removals after it has looked up the
provider of the app, so it never registers its provider in a newer version. The list of the children is checked and
changed in one section of `child_lock`, which is held in no other call.

Known limit, older than version 1.4: with a process server or an in-process pool, a call of the host for an action that
host code registered or replaced is looked up in a program that loaded the app's own code. So it runs the app's function
of that name, or fails if there is none. Only a call made in the host's own program runs the registered function.

A removal of the app takes its entries away in the same section that counts the removal. A first use that takes an entry
out remembers the count, so that an action whose registration fails does not come back for a newer version of the app.
The step that stores the action checks the count again, and marks the store in the same section (`beginActionStore()`,
`action_stores`): the action of a removed app is dropped, and one that a newer version registered stays and waits. The
mark goes away however the store ends (`ActionStoreHelper`). A removal and a store of an app never miss each other, as
each sets its mark and reads that of the other in one section under `app_init_lock`:
- the removal has its mark: the store does not wait, as a listener of the removal can wait for the first use. This is
  true for the store only: before it, a first use looks up the app and its provider, and that can wait for a removal
  that runs. So a listener must not wait there for another thread's first use, which the catalogue forbids, too. The
  action is not stored. Known limit: a refused removal, as of an app that is not dynamic, hides the action only from the
  catalogue, and the first call through a connection of the app or `initApp()` with the app's actions brings it back:
  both register all actions that wait. Until then a lookup in the catalogue fails as for an unknown action;
- the store has its mark: the removal waits until the catalogue has the action, which the removal takes out again. It
  does not wait for the listeners that the store calls after that. The registration names an owner (`ActionStoreOwner`,
  `DataProvider::noteRegistrationOwner()`), whose `runPublication()` the catalogue calls: the mark goes away there, when
  the catalogue has the action and no lock of its own is held any more, and before the listeners are called.

The thread of a removal can hold the lock of a JavaScript program while it waits, as an upload that replaces an app
does. So nothing between the mark and the store may need such a lock. With the catalogue's worker, no function of the
app and no listener is called there. A listener can wait for a removal, also for one that waited before the action was
stored.

Users of the app and other stores wait for neither mark of a store.

Known limits, where a listener or a function of the app is called while the mark is set. A removal of the app in another
thread waits for its end then, and the two stand still if it needs the removal, or a lock that the removing thread
holds; that wait has no time limit and cannot be cancelled:
- the thread of the store holds the lock of a REST schema: the catalogue takes no owner then, and calls the listeners on
  this thread before the mark goes away;
- the catalogue has no worker: it calls the `get_dynamic_options` function of an action with `override_options` in the
  registration, and that one can call functions of the app. The catalogue has no worker if the module DataProvider was
  first loaded by restricted code.

A first use by a tenant is no such case. Normally the worker of the catalogue registers the action, in a thread that no
sandbox governs. If the first use has failed, and was not only stopped, the action waits in the module only: the next
call that lists or looks up the app's actions in its provider registers it on the caller's thread, as the module's own
code (`init_action_registration`). The catalogue takes the owner in both cases.

The load of a waiting app on the thread that uploads another one, as by a listener, suspends the context of the upload
(`DynamicAppContextSuspendHelper`): the app is not a part of that upload, and what its load registered stays if the
upload is refused.

A listener that asks for the app on the thread that removes it gets an answer at once, before any wait: a start or a
removal in another thread can wait for the end of this one.

Known limit: if the app is removed while an action is given to the catalogue, or while a first use of the action is
stopped, the action can stay there as waiting without its app, and the catalogue refuses an action with the name for a
newer version of the app. Its entry is gone, so the removal of a newer version that fails does not wait for the end of
such a call.

Known limit: without the catalogue's worker, the catalogue registers a waiting action at once. The actions of the app's
code are given to it in the step before it has the app, so it refuses them and records the errors. They are unknown
after `initApp()` until a call of it with the app's actions registers them.

An action that is registered after the step, when it is first used, is stored by the catalogue without a stop in
between (`registerActions()`), and an error that ends its registration because the caller was stopped keeps its code:
the catalogue tries such a registration again with the next use, and takes another error for a lasting failure of the
action.

`AppChangeHelper` keeps other threads from a step or a removal of the same app meanwhile. The step takes the lock of the
connection schemes and that of the catalogue one after the other and never holds both; the writer of the provider index
takes the first and then the second. A change of the catalogue calls its listeners on the thread of the step, so a stop
is held back while they run.

A connection that is created between 4 and 5 waits for the start at its first use. If the start fails, that use starts
the app again, and gets the error of this start.

The entry of the catalogue is the module's if the module registered it (`app_catalogue_entries`) and the app there has
the same definition (`ownsCatalogueEntry()`). Restricted code cannot register or remove an app, so only code of the host
can take a name. Known limits:
- the comparison and the removal are two calls: an app that other code puts in the place of the module's between them is
  removed;
- the catalogue does not tell who registered an entry that waits for its first use: one that other code puts in the
  place of the module's is taken for the module's.

`deregisterDynamicApp()` of the module, the replacement of a dynamic app and the undoing of a failed dynamic
registration remove the app by its name.

The module checks the app's own declarations, too (`checkAppAccess()`): restricted code
(`SandboxManager::isRestricted()`) is refused an app with `external_io` and without `sandbox_aware`. The checks:
- the app's connections. A connection can be used while another thread completes the start of its app: it is refused if
  the declarations are not known yet, or the app has failed;
- the root provider (`TypeScriptActionRootDataProvider::getChildProviderImpl()`), where every caller gets the provider
  of an app: `getAppDataProvider()`, `getDataProvider()`, a connection and the factory. The call can start the app, or
  wait for its start, so the check comes after it. The module's own code gets the shared provider without a check
  (`getSharedAppDataProvider()`);
- each use of a provider that the caller got from other code, or before the app was registered again: the list and the
  children of the app's provider, `TenantActionRunner::dispatch()` for the app's functions, and the requests that the
  module makes itself for REST schema actions, Google actions, reference data and generic API calls, which do not reach
  `dispatch()`;
- `TenantActionRunner::getAction()`, for the runner's functions that take the name of an app.

The type of a request or a response only describes an action and stays readable.

Tests: `test/ts-failed-app.qtest`, `test/ts-app-first-use.qtest`, `test/ts-app-last-step.qtest`,
`test/ts-app-stopped-start.qtest`, `test/ts-app-stopped-workspace.qtest`, `test/ts-app-stopped-twice-*.qtest`,
`test/ts-app-next-use-*.qtest`, `test/ts-app-first-load.qtest`, `test/ts-app-module-load.qtest`,
`test/ts-app-stored-action.qtest`, `test/ts-app-first-start.qtest`, `test/ts-app-first-start-index.qtest`,
`test/ts-app-second-start.qtest`, `test/ts-app-action-registration.qtest`.

## Transparency acceptance test

Against eager and lazy builds, with the module **unloaded**:
1. browse the catalogue (from the index) — same app list + metadata;
2. open one app's data provider — only that app loads;
3. create its `tsrest-<app>` connection — resolves and works;
4. fetch an action schema and execute it — identical results;
5. resolve a dynamic `allowed_values` — values returned (lazily).
None of these require the caller to call `initApp`.

## Measured (prototype, manifest-based precursor)

- register all 100 apps pending: **~110 MB** (all 100 listed)
- lazy catalogue + load & run Paddle on demand: **590 MB** (vs **1241 MB** all
  eager) — Paddle executes correctly.

The index-driven version above keeps these numbers while removing the manifest
and making the path fully transparent via the standard pending primitives.
