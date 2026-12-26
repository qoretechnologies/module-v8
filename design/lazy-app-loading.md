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
of the host, `TypeScriptActionInterface::finishAppInit()`:
1. records the failure (`app_start_failures`): from then on, restricted code is refused the app by name;
2. clears the marker of the start (`app_init_inprogress`);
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
  until the start has ended, as for a start by any other thread.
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
in this step, and reports the error. The order in the step:
1. the start is still the current one: an app that was removed since the start began (`app_removal_counts`) can be
   registered again as a newer version. The old start ends with `APP-START-OVERTAKEN` and changes nothing, also not the
   state of the newer app;
2. the catalogue has no app of other code with the name;
3. the root provider's child, and the maps that the connections of the app need;
4. the connection scheme: the catalogue adds the generic API call action only if the scheme is registered;
5. the actions that wait for their first use, the app with the generic API call action, and the actions for tables;
6. the maps of the module that say that the app has started.

If the catalogue refuses the app or an action, 3 and 4 are taken back (`unpublishConnection()`): the scheme only if it
is still the one that the step registered, and it is pending again if it was pending before. The catalogue keeps an
app that is not a dynamic one when it refuses an action of it; the app counts as failed, and the next start registers
the rest.

An action that is registered after the step, when it is first used, is stored by the catalogue without a stop in between
(`registerActions()`), and an error that ends its registration because the caller was stopped keeps its code: the
catalogue tries such a registration again with the next use, and takes another error for a lasting failure of the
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
`test/ts-app-second-start.qtest`.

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
