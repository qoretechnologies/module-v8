Copyright 2026 Qore Technologies, s.r.o.

# In-Process JavaScript Program Pool

## Overview
`JavaScriptInProcessPool` manages a pool of identical `JavaScriptProgram` instances
for concurrent thread access **without IPC overhead**. Unlike the out-of-process
`JavaScriptThreadProcessPool` (which spawns `ts-proxy` child processes and
communicates over UNIX sockets with YAML serialization), the in-process pool runs
JavaScript directly in the Qore process via V8 isolates.

Each pool program is a full clone of the original: same source, same init code,
same closures. The pool creates programs on demand when all existing ones are busy,
up to an optional maximum size. When the maximum is reached, requesting threads
block until a program becomes available.

## Architecture

```
                    ┌─────────────────────────┐
                    │ TypeScriptActionInterface│
                    │                         │
                    │  checkInProcessServer()──┼──► returns JavaScriptInProcessPool
                    └─────────────┬───────────┘
                                  │
                    ┌─────────────▼───────────┐
                    │ JavaScriptInProcessPool  │
                    │                         │
                    │  get() ──► InProcessProgramInfo (per-thread)
                    │  release()              │
                    │  execCall() ── get/call/release
                    │  shutdown()             │
                    │                         │
                    │  imap: idle programs    │
                    │  amap: active programs  │
                    │  tmap: thread→program   │
                    └─────────────────────────┘
                                  │
                    ┌─────────────▼───────────┐
                    │ JavaScriptProgramPool    │
                    │  createProgramForPool()  │
                    │  (clone source + init)   │
                    └─────────────────────────┘
```

### Dispatch Priority
When a data provider executes an async call, the dispatch order is:
1. **In-process pool** (`checkInProcessServer()`) — lowest latency
2. **Out-of-process pool** (`checkServer()`) — IPC via ts-proxy
3. **Single-program direct** — serialized on one program

In direct mode an event function does not run in the catalogue's program: it holds its program for as long as it runs,
so every other call of the catalogue would wait for it. `execAsyncValueArgs()` gives it a program of its own
(`execInOwnProgram()`), made with `createProgramForPool()` in clone mode as a pooled program is. When the event
function ends, also by an error or a cancellation of the thread, the program is terminated, which ends a thread that
still waits for it, and removed from the program map. Each running event function costs one program of its catalogue.

The start of an event function waits until the function has been called, so that it can raise an error of the function.
It never waits for a program that another thread can have, as its own caller can be that thread: the thread of the
event function ends the start (`endEventStart()`) before it waits for a place in the in-process pool, with the lock of
the pool held that decides that there is none, and before it runs the function in the catalogue's program. The maximum
size of the pool counts for such a function as for any other, as it holds its program until it is stopped.

A stop waits for the thread of the event function, so it ends the wait of this thread for a place: the caller of the
stop can have the program. The waiting thread calls `_ts_event_stopped` with the lock of the pool held, which notes the
pool in the provider and returns the stop flag, both under the lock of the provider. The stop sets the flag under the
lock of the provider, gives this lock up, and wakes the threads that wait in the noted pool (`wake()`), for which it
acquires the lock of the pool. So either the waiting thread sees the flag, or the stop finds the pool; and as the
thread holds the lock of the pool from its check to its wait, the wake cannot come in between. Every woken thread
checks its own condition again, so only the stopped one ends its wait. It takes no program, also if one is free at that
moment, and wakes another waiting thread for it.

In a direct call, an event function that waits for the catalogue's program is not woken by a stop: its wait ends when the
program is free, normally when the function that has it waits for a promise. Only a function that does not give the
program free, for example while it waits for code that it has called, makes this wait longer, up to the time limit of a
call (30 minutes by default).

Lock order: the lock of an in-process pool (`JavaScriptInProcessPool::m`) is acquired before that of a provider
(`TypeScriptActionEventDataProvider::m`), as in `endEventStart()` and `_ts_event_stopped`. Code that holds the lock of a
provider must give it up before it acquires that of a pool (`endProgramWait()`). `programs_lock` comes after the lock of
a pool.

Code that the function of an app calls keeps the program of this function until it returns, so it must not wait for a
thread that can need the program. The updates and starts of a webhook trigger run one after the other (`update_lock`),
and each can call a function of the app: such code gets `UPDATE-CONNECTION-ERROR` at once if another one is running
(`lockForUpdate()`, `isCalledByApp()`), and nothing is changed.

The function that removes a webhook at the service (`webhook_deregister`) gets such a program as well, until its call
ends: the stop of a trigger does not wait for another call of the catalogue, such as the registration of an update that
waits for the service. If no program can be made for it, or the pool's new programs do not have it, the call is made in
the catalogue's program, with a warning, and waits there.

An event function still runs in the catalogue's program, as before, if the pool's new programs cannot have it: its app
was registered in the pool's program after the pool's initialization, and the pool is not the master catalogue's, or
the master catalogue loaded the app without a recorded load path (`TsaiProcessState::app_load_paths`). This is noted,
and logged once, by the pool, the app's load path and the call, so that no program is made for it again; a load path
that is recorded later gives the next start a program of its own.

## Usage

### On-Demand Pool (Recommended)
The simplest approach: configure on-demand creation and let the pool be lazily
created on first use.

```qore
# Enable on-demand with a pool size limit of 8 programs
TypeScriptActionInterface::startInProcessServerOnDemand(NOTHING, 8);

# The pool is created automatically on first checkInProcessServer() call.
# All data provider dispatch (execAsyncValueArgs, getDynamicDataType, etc.)
# will use the in-process pool transparently.

# To shut down:
TypeScriptActionInterface::shutdownInProcessServer();
TypeScriptActionInterface::disableInProcessServerOnDemand();
```

### On-Demand with Specific Pool
If you have a specific `JavaScriptProgramPool` to use (e.g., from a particular
script), pass it explicitly:

```qore
JavaScriptProgramPool my_pool(source, path, init_callback);

# Use this specific pool for in-process server creation
TypeScriptActionInterface::startInProcessServerOnDemand(my_pool, 4);
```

### Direct Pool Injection
For full control, create the pool yourself and inject it:

```qore
JavaScriptProgramPool pool(source, path, init_callback);
JavaScriptInProcessPool ip(pool, 16);  # max 16 concurrent programs

TypeScriptActionInterface::setInProcessServer(ip);

# Later:
TypeScriptActionInterface::shutdownInProcessServer();
```

### Via DataProvider Options
In a server environment, set the `DPO_EnableInProcessServers` option before
initialization:

```qore
DataProvider::addOptions(DPO_EnableInProcessServers);
```

This causes `TypeScriptActionInterface::init()` to set `in_process_on_demand = True`,
so the pool is lazily created on first use.

### Direct Pool API
You can also use the pool directly without the `TypeScriptActionInterface` wrapper:

```qore
JavaScriptProgramPool pool(source, path, init_callback);
JavaScriptInProcessPool ip(pool, 4);

# Acquire a program for this thread
hash<InProcessProgramInfo> info = ip.get();
on_exit ip.release(info);

# Use info.pgm (the JavaScriptProgram) directly
# Or use info.call_map to look up closures by key

# For dispatching via the standard async call path:
auto result = ip.execCall(api_info, args);
```

## Pool Sizing

- **`NOTHING` (unlimited)**: Pool grows without bound. Each program is a V8
  isolate with its own heap, so unbounded growth can consume significant memory.
  Use only when the number of concurrent threads is naturally limited.

- **Fixed `max_size`**: Threads beyond the limit block in `get()` until a program
  is released. Choose based on expected concurrency and available memory.
  A reasonable starting point is the number of CPU cores.

## Clone Mode (Internals)

When the pool creates a new program, it must capture the JavaScript closures
(API functions, option resolvers, event handlers, etc.) that get registered
during `init()`. These closures are program-specific — each V8 isolate has its
own function objects.

The **clone mode** mechanism uses thread-local state to capture closures without
modifying the global `acmap`:

1. `PoolCloneModeHelper` sets `_pool_clone_mode = True` (thread-local)
2. `JavaScriptProgramPool::createProgramForPool()` creates the program and
   runs `init(pgm)`
3. During init, `registerAppActions()` triggers the normal registration path
4. `registerAsyncCall()` checks `_pool_clone_mode` and writes to
   `_pool_clone_closures` instead of `acmap`
5. `captureAppClosures()` and `captureActionClosures()` handle app-level and
   action-level closures respectively, including REST modifier closures
   (`post_auth`, `conn_update`) and dependent option closures
6. `PoolCloneModeHelper`'s destructor restores the thread-local state
7. The captured closures become the program's `call_map`

At dispatch time, `execCall()` looks up the original `acmap` key in the
program's `call_map` to find the equivalent closure for that program.

The master catalogue's `registerAppActions()` registers no app: it loads each app on demand with `loadAppFromPath()`,
so a new program has none of them. If the key is not in the `call_map`, the app of the call is loaded into the program
in clone mode (`TypeScriptActionInterfacePriv::loadAppIntoPoolProgram()`, as `TenantActionRunner::buildProgram()` does
for a tenant's program), when the pool is the master's and the app has a load path. Its closures are added to the
program's `call_map`, so each program loads an app once. A failed load leaves the map as it was, and the next call
tries again.

## Thread Safety

- **Pool mutex**: All pool state (imap, amap, tmap) is protected by a single
  mutex. The mutex is released during program creation to avoid blocking other
  threads.

- **Creating counter**: Tracks in-flight program creations so `max_size` is
  enforced even when multiple threads are creating programs concurrently.

- **Condition variable**: Threads waiting for a program at `max_size` block on
  a condition variable. They are woken by `release()`, failed creation
  (`cond.signal()`), or `shutdown()` (`cond.broadcast()`).

- **chdir mutex**: `JavaScriptProgramPool::createProgramForPool()` uses a
  static mutex to serialize `chdir()` calls, since `chdir()` is process-global.

- **Shutdown**: `shutdown()` sets a flag and broadcasts to all waiters. It can
  be called while threads are still executing methods on the pool. After
  shutdown, `get()` throws `POOL-SHUTDOWN`.
