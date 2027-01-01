Copyright 2026 Qore Technologies, s.r.o.

# Qore-JavaScript Integration Design

## Overview

The Qore-JavaScript integration allows JavaScript code running in a `JavaScriptProgram` to
transparently access all Qore APIs — namespaces, classes, functions, constants, and enums — through
a global `qore` object. This is modeled after the Python module's `from qore import` mechanism,
providing seamless interoperability between JavaScript and Qore.

## Architecture

A `qore` global object is injected into every `JavaScriptProgram` V8 context before user code
executes. This object wraps the Qore root namespace and uses V8's named property interceptor
mechanism for lazy, on-demand resolution of Qore symbols. Class wrapping uses V8 `FunctionTemplate`
objects to create proper JavaScript constructor functions with prototype-based method dispatch.

### Injection Point

In `QoreV8Program::init()`, after the V8 context is created but before `LoadEnvironment()` executes
user code, the root namespace is wrapped and set as `globalThis.qore`:

```cpp
const QoreNamespace* rootNS = qpgm->getRootNS();
v8::Local<v8::Object> qoreGlobal = QoreV8NamespaceWrapper::create(isolate, context, this, *rootNS);
global.Get(isolate)->Set(context, v8::String::NewFromUtf8(isolate, "qore"), qoreGlobal);
```

### Program Source

`init()` passes the program's source and its label to the bootstrap script that `LoadEnvironment()`
runs in the program's own context: `setBootstrapData()` defines a non-enumerable global property,
keyed by the registered symbol `Symbol.for('qore.v8.bootstrap')`, holding `{source, filename}`. The
bootstrap script reads the property and deletes it before it runs any other code, then runs the
source (stripping or transpiling it first for a `TypeScriptProgram`) with `vm.runInThisContext()`
under the label.

The source must never be passed in the process environment. The environment is shared by every
program in the process, so a program created in another thread at the same time ran the other
program's source. On musl, `setenv()` is not thread-safe and frees the value it replaces, and Qore's
`SystemEnvironment` did not serialize it on Linux then, so concurrent program creation also corrupted the
heap (a double free of the replaced value) and crashed the process later at random.
`test/js-program-concurrent-init.qtest` creates programs in 8 threads at the same time.

The `TypeScriptActionInterface` module gives each action script's programs the script's own
`__filename` and `__dirname` as literals in their default code, for the same reason.

### Process Environment

Node reads and changes the environment for `process.env` with a lock of its own
(`per_process::env_var_mutex`, `RealEnvStore` in `node_env_var.cc`), not with Qore's environment lock
(`SystemEnvironment`, `QoreEnvironmentReadLock`, `AtomicEnvironmentSetter`), so the two did not exclude
each other: a variable that Qore code replaced in another thread while JavaScript code read it could be
read after it was freed (musl's `setenv()` frees the value it replaces), and a change made by JavaScript
code could do the same to Qore code reading the environment, or copying it for a new process.

The bootstrap script therefore replaces `process.env`, before any code of the program runs, with a
proxy (`QORE_V8_PROCESS_ENV_BOOTSTRAP` in `QoreV8Program.cpp`) whose traps call the functions of the
environment bridge (`qore_v8_create_env_bridge()` in `QoreV8Environment.cpp`, passed in the bootstrap
data as `env`; a restricted program's bootstrap data has neither `env` nor `envCreated`, nor the stdio bridge
`stdio`, as its `process.env` is an empty frozen object made by `restricted-bootstrap.js`). `get`, `has`, `keys` and `descriptor` read Node's original `process.env` object with a
`QoreEnvironmentReadLock` held. `set`, `delete` and `define` change the environment as Node's object does
(`RealEnvStore::Set()` and `Delete()` in `node_env_var.cc`), without calling it (`qore_v8_env_change()`):
the variable is changed with `SystemEnvironment::set()` or `unset()`, which hold Qore's environment lock only
for the change, and for `TZ`, `tzset()` and V8's time zone detection
(`Isolate::DateTimeConfigurationChangeNotification()`, as Node calls it) run afterwards with a
`QoreEnvironmentReadLock` held, since they read `TZ`. Node's own handling of names and values is kept: the
conversion to strings and its errors (`ERR_INVALID_OBJECT_DEFINE_PROPERTY` for a descriptor it refuses), and a
change that the C library refuses (an empty name, or one with `=`) is ignored, as Node ignores it.

- **fork() never waits for V8 code:** fork() waits for Qore's environment lock (the library's fork handlers
  acquire it before the process is copied), and the lock is only held while a variable is changed; the
  detection of the time zone holds the environment change lock, which fork() does not wait for. Called
  through Node's setter inside an `AtomicEnvironmentSetter`, all of it, V8 code included, ran with the
  environment lock held (`test/js-process-env-fork.qtest`).
- **Lock order:** for reads, Qore's lock is acquired first and Node's inside it, by Node's store; Node never
  waits for Qore's lock while it holds its own. Changes do not take Node's lock: Node's own reads of the
  environment that do not go through `process.env` are not serialized with them, as with changes made by
  Qore code.
- **No JavaScript runs while the lock is held:** the operations of the original object are Node's C++
  interceptors; the proxy converts names and values to strings before it calls a function; a variable is
  looked up with `HasOwnProperty()` before `Get()`, so that a name that is not set is not looked up in the
  prototype chain under the lock; the descriptor of `define` is read, and its value converted, before the
  lock is acquired.
- **`define` applies Node's rules itself** (`EnvDefiner()`): a configurable, writable and enumerable data
  descriptor sets the variable as an assignment does, and any other descriptor raises Node's
  `ERR_INVALID_OBJECT_DEFINE_PROPERTY` error. Node's definer is not called through
  `v8::Object::DefineProperty()`: V8 11 (Node 20) does not raise the definer's error there, so a refused
  descriptor was silently ignored.
- **Node's behavior is kept:** a symbol property is `undefined`; a name that is not a variable is looked
  up in `Object.prototype` (`process.env.hasOwnProperty()`); a symbol name or value raises `TypeError`;
  `delete` always returns `true`; `Object.keys()`, the spread operator and `JSON.stringify()` see the
  variables. `util.inspect()` shows the target of a proxy, so the target has a `util.inspect.custom`
  function that shows the variables.
- **Differences:** `util.types.isProxy(process.env)` is `true`; `structuredClone(process.env)`, and
  passing `process.env` itself to `postMessage()` or `v8.serialize()`, raise an error (Node's serializer
  converts only its own `process.env` object to a plain object); a copy made with `{...process.env}` can
  be cloned.

#### Error messages and exceptions never contain the environment

The proxy is a proxy rather than an object with interceptors, as Node's own `process.env` is, because
V8's serializer refuses a proxy at once (`#<Object> could not be cloned.`), while it passes an object with
interceptors to the serializer's delegate as a host object, and Node's `v8.serialize()`
(`DefaultSerializer._writeHostObject()` in `lib/v8.js`) reports a host object that it cannot serialize as
`Unserializable host object: ${inspect(object)}`, which listed every variable of the environment in the
error message (and in the description of the `JAVASCRIPT-EXCEPTION`, and so in logs). Node's own
`process.env` does this as well.

The bootstrap script passes the proxy to the program (`envCreated()`), and the conversion of a JavaScript
exception to a Qore value (`QoreV8Program::checkException()`, `ExceptionConversionHelper`) puts the
string `"<process.env>"` in place of the proxy (`QoreV8Object::toData()`, `isRedactedEnv()`), so that an
exception value that is or contains `process.env` does not carry the variables into the exception
argument. Other conversions are not affected: Qore code that asks for `process.env` gets the variables.

Node also reads the environment when it initializes the process (`node::InitializeOncePerProcess()`) and
when it creates a program's environment (`node::CommonEnvironmentSetup::Create()`); no code of a program
runs in either, and both are called with a `QoreEnvironmentReadLock`.

Not covered, since no lock can be held around them: the variables that Node reads in `LoadEnvironment()`
before the bootstrap script runs (its pre-execution code, which also runs code preloaded with
`NODE_OPTIONS=--require`), reads made by libuv and by third-party libraries inside other calls (for
example `os.homedir()`, OpenSSL and c-ares configuration variables), and `Worker` threads: a worker's
`process.env` is a copy of the environment that Node makes without Qore's lock, or, with `SHARE_ENV`,
Node's original store.

`test/js-process-env.qtest` checks that the proxy behaves as Node's `process.env`, that exceptions do not
contain the environment, and changes the environment in several threads while JavaScript code reads it.

### Property Resolution Flow

When JavaScript accesses `qore.Qore.Thread.Mutex`, resolution proceeds:

1. `qore.Qore` → namespace getter finds `Qore` child namespace → creates wrapper, caches it
2. `.Thread` → namespace getter finds `Thread` child namespace → creates wrapper, caches it
3. `.Mutex` → namespace getter finds `Mutex` class → creates class wrapper via `QoreV8ClassWrapper`

## Namespace Wrapper (`QoreV8NamespaceWrapper`)

### V8 Interceptor Configuration

Each namespace wrapper is a V8 object with an `ObjectTemplate` using
`NamedPropertyHandlerConfiguration`:

- **getter**: Resolves names against the Qore namespace in priority order:
  child namespace → class → function → constant → enum
- **setter**: `nullptr` (read-only — existing properties cannot be overwritten)
- **query**: Returns `ReadOnly | DontDelete` for names that exist in the namespace
- **deleter**: `nullptr` (properties cannot be deleted)
- **enumerator**: Iterates all child namespaces, classes, functions, constants, and enums
- **flags**: `kNonMasking` (V8 checks own properties first, then falls through to interceptor)

### Caching

Each `QoreV8NamespaceData` struct holds a `std::map<std::string, v8::Global<v8::Value>>` cache.
Once a name is resolved, the result is stored in the cache and subsequent accesses return the
cached value directly. This is critical for performance since namespace/class lookups involve
Qore API calls.

### Function Wrapping

Namespace functions are wrapped as V8 `Function` objects via `v8::Function::New()` with a
`call_function` callback. Each function stores a `QoreV8FunctionData` struct containing the
fully qualified function path (e.g., `"Qore::type"`) used for `QoreV8Program::callFunction()`.

Arguments are marshalled from V8 values to Qore values via `getQoreValue()`, the function is
called via `qpgm->callFunction()`, and the return value is marshalled back via `getV8Value()`.

### Enum Wrapping

Enums are wrapped as plain V8 objects with `ReadOnly | DontDelete` properties, one per enum
member. Values are converted to V8 values at wrap time.

## Class Wrapper (`QoreV8ClassWrapper`)

### FunctionTemplate Structure

Each Qore class is represented by a V8 `FunctionTemplate`:

- **Constructor callback** (`constructor_callback`): Called when JS does `new ClassName(...)`.
  Marshals arguments, calls `cls->execConstructor()`, stores the `QoreObject*` in the V8 object's
  internal field (slot 0).
- **Instance methods**: Added to `PrototypeTemplate()` as `FunctionTemplate` entries. Each has a
  `method_callback` that extracts the `QoreObject*` from `info.This()` internal field and calls
  `qobj->evalMethod()`.
- **Static methods**: Added directly to the `FunctionTemplate` (not the prototype) with a
  `static_method_callback` that calls `QoreObject::evalStaticMethod()`.
- **Class constants**: Added as `ReadOnly` properties on the `FunctionTemplate`.
- **Inheritance**: `QoreParentClassIterator` is used to find parent classes, and
  `FunctionTemplate::Inherit()` establishes the prototype chain. V8 only supports single
  inheritance, so only the first accessible parent is linked.

### Template Caching

`QoreV8Program` maintains a `std::map<const QoreClass*, v8::Global<v8::FunctionTemplate>>`
cache (`classTemplateCache`). `getOrCreateTemplate()` checks this cache first, ensuring each
class is only wrapped once per program instance. This is essential when multiple instances of the
same class are created.

### Wrapping Existing Objects

`wrapExistingObject()` handles QoreObjects returned from Qore functions/methods to JavaScript.
It reuses the cached `FunctionTemplate` to create a new V8 instance (via
`InstanceTemplate()->NewInstance()`) without calling the constructor, then stores the existing
`QoreObject*` in the internal field with a `tRef()` for reference counting.

### Member Interceptor (Public Data Members)

Instance templates have a `NamedPropertyHandlerConfiguration` that provides transparent
read/write access to public Qore data members from JavaScript.

#### Configuration

```cpp
v8::NamedPropertyHandlerConfiguration config(
    member_getter,       // getter - reads public members via getReferencedMemberNoMethod()
    member_setter,       // setter - writes public members via setValue()
    member_query,        // query  - reports public members as DontDelete
    nullptr,             // deleter (not supported)
    member_enumerator,   // enumerator - lists public member names
    ext,                 // data: v8::External wrapping QoreV8MemberHandlerData*
    v8::PropertyHandlerFlags::kNonMasking  // prototype methods take precedence
);
tmpl->InstanceTemplate()->SetHandler(config);
```

The `kNonMasking` flag is critical: it ensures that prototype methods (e.g., `lock()`,
`getCount()`) are resolved before the interceptor fires. Without this flag, a member named
the same as a method would shadow the method.

#### QoreV8MemberHandlerData (O(1) Member Lookup Cache)

Rather than iterating `QoreClassMemberIterator` on every property access (O(n) per access),
member metadata is cached once per class template in `QoreV8MemberHandlerData`:

```cpp
struct QoreV8MemberHandlerData {
    QoreV8Program* pgm;
    std::unordered_map<std::string, ClassAccess> members;  // O(1) lookup
    std::vector<std::string> public_member_names;           // for enumerator
};
```

The struct is built in `getOrCreateTemplate()` by iterating `QoreClassMemberIterator` once,
collecting all member names and their access levels. It is passed to all four interceptor
callbacks via a `v8::External` data parameter.

#### Getter Flow

1. Extract `QoreV8MemberHandlerData*` from the callback's `Data()` external.
2. Look up the property name in `mhdata->members` (O(1) hash lookup).
3. If not found → return `kNo` (V8 falls through to prototype chain / undefined).
4. If found but not `Public` → raise V8 exception ("JAVASCRIPT-MEMBER-ACCESS-ERROR: cannot access
   private/internal member").
5. Get `QoreObject*` from internal field 0.
6. Call `qobj->getReferencedMemberNoMethod(name, &xsink)` (access-controlled, no
   memberGate trigger).
7. Convert result to V8 value via `pgm->getV8Value()`.

#### Setter Flow

1. Look up property name in `mhdata->members`.
2. If not found → return `kNo` (allows setting JavaScript-only properties on the object).
3. If found but not `Public` → raise V8 exception.
4. Convert V8 value to Qore value via `pgm->getQoreValue()`.
5. Call `qobj->setValue(name, val, &xsink)`.

#### V8 12+ Intercepted Return Type

V8 12+ changed the interceptor signature to return `v8::Intercepted` (`kYes` or `kNo`)
instead of `void`. When returning `kYes`, V8 **requires** a return value to be set via
`info.GetReturnValue().Set()` — even if an exception is pending. Failure to set a return
value causes a fatal `Check failed: !IsTheHole(*slot, isolate)` crash. All error paths that
return `kYes` set `v8::Null(isolate)` as a placeholder.

### Constructor Guard

If a class constructor function is called without `new` (i.e., `info.IsConstructCall()` is
`false`), a `JAVASCRIPT-CONSTRUCTOR-ERROR` exception is raised.

## Memory Management

### QoreV8ObjectRef (Object Lifecycle)

When a `QoreObject*` is stored in a V8 object's internal field:

1. A `QoreV8ObjectRef` struct is created holding the `QoreObject*` pointer, a persistent V8
   handle, and the owning `QoreV8Program*`.
2. The persistent handle is set as a weak reference with `weak_callback`.
3. When V8's GC collects the JS object, `weak_callback` calls `qobj->tDeref()` to release the
   Qore object reference, then deletes the `QoreV8ObjectRef`.

### QoreV8NamespaceData (Namespace Lifecycle)

Similarly, each namespace wrapper has a `QoreV8NamespaceData` with a weak persistent handle. When
GC collects the wrapper, `weak_callback` cleans up the data and its cache.

### Qore Reference Saving

Qore objects created in JavaScript (via `new`) are saved via `saveQoreReference()` to prevent
premature garbage collection. By default, references are stored in thread-local data under the
`_v8_save` key. Alternatively, a custom save callback can be set via
`JavaScriptProgram::setSaveReferenceCallback()`.

### Deterministic Cleanup (deleteIntern)

When a `QoreV8Program` is destroyed, `deleteIntern()` performs deterministic cleanup of all
tracked resources:

0. **Platform tasks**: the program's end mark is set (see [The End of a Program](#the-end-of-a-program)),
   the node environment is stopped with `node::Stop()`, then `drainPlatformTasks()` calls
   `MultiIsolatePlatform::DrainTasks()` (under the isolate's `Locker`, with JavaScript execution
   disallowed and no context entered). This waits for all concurrent platform tasks, such as an
   async `WebAssembly.compile()`, and takes the foreground tasks they post from the queue without
   running them. It has to happen while the isolate is still registered with the platform.
   The `node::CommonEnvironmentSetup` destructor calls `UnregisterIsolate()` before
   `Isolate::Dispose()`, and only `Dispose()` cancels and joins concurrent tasks. A task that
   finishes in between posts to a per-isolate task runner whose async handle is being torn down
   without synchronization, and crashes in `uv_async_send()`. Node's `FreeEnvironment()` stopped
   draining the platform itself in nodejs/node#51290.
1. **objectRefs**: All tracked `QoreV8ObjectRef` objects are iterated — each `QoreObject*` is
   `tDeref()`'d, the persistent handle is reset, and the struct is deleted.
2. **nsDataRefs**: All tracked `QoreV8NamespaceData` objects are cleaned up (persistent handles
   reset, cache entries destroyed).
3. **classTemplateCache**: Cleared (v8::Global destructors reset handles).
4. **Callback data**: All `QoreV8ClassData`, `QoreV8MethodData`, `QoreV8FunctionData`, and
   `QoreV8MemberHandlerData` structs are deleted.

This ensures no leaks even if V8's GC hasn't run before program destruction.

`finish_garbage_collection()` finishes an open garbage collection of V8 while the environment still exists, with
`CppHeap::CollectStatistics()`. It is an exit function of the environment that `QoreV8SetupDeleter` registers with
`node::AtExit()` directly before it frees the environment, as Node.js can call exit functions earlier. No JavaScript
code runs. **When a new Node.js version is supported, check that `CollectStatistics()` with the detailed level still
finishes the collection**: V8 does so, but its header does not promise it.

### The End of a Program

`terminate()` and `deleteIntern()` end a program for good: it is never used again, and none of its code
runs after that.

- **Foreground tasks of V8**: `QoreV8Platform` (`src/QoreV8Platform.cpp`) wraps Node's
  `MultiIsolatePlatform`. The task runners that it returns wrap each foreground task, and the task checks
  the **end mark** of its isolate (`QoreV8EndMark`) directly before it runs.
  - `terminate()` sets the mark before it requests the termination: a task has either not started,
    and is not run, or it runs, and the termination ends it.
  - Tasks are accepted at any time. Node's platform destroys every task, whether it was run or not: when
    the queue is drained, when the environment is freed, or when the isolate is unregistered, then
    without the isolate's lock. The wrapper adds only the posted task and a reference to the mark, so
    its own part needs neither the isolate nor its lock.
  - Worker isolates are registered through the wrapper too; their mark is never set.
  - **The release task of the page pool** (qoretechnologies/qore#10405): when an isolate is disposed,
    `PagePool::ReleaseOnTearDown()` (V8's `heap/page-pool.cc`) moves the pages that it kept for later use to
    the pool of its isolate group and posts a task that frees them, with a delay of 8 s, to the foreground
    runner of *another* isolate, the group's first live one. Such a task runs only when that program's
    event loop turns, which an idle program never does: each ended program left one task behind.
    - The module disposes of an isolate only in `QoreV8SetupDeleter`, inside a `QoreV8DisposeScope` (a
      thread-local mark of the isolate). A delayed foreground post to another isolate's runner, with the
      delay 8 s, while this thread disposes of an isolate is the release task: in the sources read it is the
      only such post; the others go to their own isolate's runner, or are non-nestable posts of JavaScript
      code (`grep -rnE "Post(NonNestable)?DelayedTask\(" deps/v8/src` in Node's sources).
    - `QoreV8ReleaseTaskKeeper` keeps only the newest one (a later task frees the pages of all earlier
      ones) and runs it in one delayed task of a worker thread. The task needs no isolate scope and runs no
      JavaScript; it is a cancelable task of its target isolate, which cancels it when it is disposed, so a
      task whose target has ended does nothing. A replaced task is destroyed after the keeper's lock is
      released: its destructor takes the lock of its task manager.
    - **Not covered:** an isolate that Node.js disposes of itself, the isolate of a thread of `worker_threads`
      that a program starts. Node disposes of it in the worker's own thread, where no `QoreV8DisposeScope` is set,
      so its release task is forwarded as before, and it stays in an idle first program (about 300 bytes per
      ended worker). `node::MultiIsolatePlatform::DisposeIsolate()` is not virtual, and `UnregisterIsolate()` is
      called only after the heap has been torn down, so the platform cannot mark that disposal.
    - The recognition is limited to the versions of V8 whose sources were read (`QORE_V8_KEEP_RELEASE_TASK`
      in `src/QoreV8Platform.h`); with any other version the task is forwarded as before, and the first row
      of `test/js-release-task.qtest` fails. **When a new Node.js version is supported, read `page-pool.cc`
      and the delayed posts again** before the version is added there. That row needs the debug
      functions, which exist only in debug builds of the module: a new version that is tested only with a
      release build goes back to the old state without a red row (no fault, only the 300 bytes per
      program), so the new version is tested with a debug build too.
  - The wrapper overrides every virtual function of `node::MultiIsolatePlatform` and
    `v8::Platform`, also those with a default implementation, which V8 would use silently instead of
    Node's. **When a new Node.js version is supported, compare both headers** (`node.h`,
    `v8-platform.h`) with `src/QoreV8Platform.h`.
- **Callbacks of Node.js**: `node::Stop()` marks the environment as stopping, and Node.js calls none of
  them from then on.
- **Code that runs**: `node::Stop()` requests its termination, and `terminateAgain()`, an interrupt
  callback of V8, requests it as long as code of the program runs.
- **Threads that wait for the isolate's lock**: each entry that runs code of the program looks at its state
  twice (`checkUsableLocked()`), before it is counted in `opcount` and again with the lock held, before any
  code runs. It then raises the same errors as an entry made after the end. This covers a termination, a
  fatal error, an exceeded heap limit, `process.exit()` and a destruction that was requested. Code that runs
  already is ended by a termination only: a call that runs when the program is destroyed completes, and the
  destruction follows it; `process.exit()` and the heap limit refuse new entries and do not stop the event loop
  that runs.
- **Worker threads** (`worker_threads`) that the program started are stopped when its environment is
  freed, not by `terminate()`: once the program is destroyed and the last value that refers to it, such
  as a `JavaScriptPromise`, is released (see below). A restricted program has no worker threads.

### Handles That Outlive the Program

The isolate is disposed only when the last weak program reference is released
(`QoreV8Program::weakRef()` / `weakDeref()`). Any Qore-side object that holds a `v8::Global` and
can outlive the program therefore holds a weak program reference, and releases the handle with
`QoreV8Program::resetObject()` before releasing that reference. Examples are `QoreV8Object` (the
private data of `JavaScriptObject` and `JavaScriptPromise`) and `QoreV8PromiseCallbackInfo`
(stored as a hidden member of `JavaScriptPromise` objects, and cleaned up after the object's
private data). Once the program is invalid, `resetObject()` forgets the handle instead of
resetting it.

## Process Initialization

`node::InitializeOncePerProcess()` is called with `kEnableStdioInheritance`. Without it, node
marks the embedding process's stdio file descriptors close-on-exec. Every child process Qore
started afterwards (`system()`, `backquote()`, and so on) then ran without stdin, stdout and
stderr unless they were explicitly redirected.

### process.stdout and process.stderr

For a stdout or stderr that is a pipe or a stream socket, Node.js creates `process.stdout` and
`process.stderr` on first use as `net.Socket` streams (`createWritableStdioStream()` in
`lib/internal/bootstrap/switches/is_main_thread.js`), and libuv's `uv_pipe_open()` /
`uv_tcp_open()` put the descriptor in non-blocking mode (`O_NONBLOCK`). That flag belongs to the
open file description, which the descriptor shares with Qore's own output and with every other
process that has the pipe (the parent shell, a CI runner, Qorus's process tree): their writes to
a full pipe failed with `EAGAIN` (Qore's `FILE-WRITE-ERROR: ... Resource temporarily
unavailable` in module-v8 pipeline 61462), and data that libuv had queued when a program was
destroyed was lost. Node.js restores the flag only when the process exits. No process
initialization flag prevents it: `kNoStdioInitialization` only skips Node's checks of the stdio
descriptors at startup and their restoration at exit.

The bootstrap code of every program (`QORE_V8_PROCESS_STDIO_BOOTSTRAP` in `QoreV8Program.cpp`)
therefore replaces the `process.stdout` and `process.stderr` getters. On first use, for a pipe
or a stream socket (`kind()` of the bridge in `QoreV8Stdio.cpp`), the stream is a `Writable`
whose writes call `write()` of the bridge: synchronous and complete, waiting while the pipe is
full as Qore's own writes do. If another process made the description non-blocking, the bridge
waits for the descriptor with `qore_cancellable_poll()` instead of changing the flag; the wait
ends with an exception when the thread is cancelled or its program is interrupted. Write errors
are Node's errno exceptions (`EPIPE`, and so on). For a file, Node's own stream is used: it writes
the file synchronously and does not change the shared description. Terminals are described below.

`process.stdin` for a pipe or a stream socket is replaced the same way: Node's `net.Socket` put fd 0
in non-blocking mode for the parent shell too. The replacement is a `Readable` whose `read()` calls
`read()` of the bridge, which waits for input with `qore_cancellable_poll()` and calls `read(2)` only
when there is data or the end has been reached, so a wait ends when the thread is cancelled or its
program is interrupted, and the descriptor's flags are never changed. Reads are synchronous, like
Qore's own reads of stdin: other callbacks of the program do not run while it waits for input. Its
`highWaterMark` is 0, so it reads only what its consumer asks for: a consumer that pauses after a
chunk is not left waiting for input it did not ask for (Node's own stream, by contrast, kept the event
loop running after such a pause, so `spinEventLoop()` did not return). A file is read by Node's own
`fs.ReadStream` (test: `test/v8-stdio-inheritance.qtest`).

A terminal is handled the same way. Node's `process.stdout` and `process.stderr` for a terminal are
`tty.WriteStream` streams, and `getStdout()` / `getStderr()` add a `SIGWINCH` listener to follow the
window size, so libuv installs a `SIGWINCH` handler with `sigaction()` (`uv_signal_start()`), while
Qore owns the signal handling of the process (it blocks signals and handles them in its signal
thread). `kind()` of the bridge reports a terminal as `"tty"`, and the streams are the same
`Writable` and `Readable` as for a pipe, with the members that code commonly reads: `isTTY`, the
`columns` and `rows` read with `ioctl(TIOCGWINSZ)` (`windowSize()` of the bridge) when the stream is
created, and the `tty.WriteStream` methods that do not use its handle (`getWindowSize()`,
`getColorDepth()`, `hasColors()`, and the cursor functions), so console colors are detected as before.
The size does not follow a resize (no `"resize"` event), and `process.stdin` has `isRaw` (`false`)
but no `setRawMode()`: raw mode changes the terminal for every process that uses it. Whether the
process catches `SIGWINCH` is checked on a pty in `test/v8-stdio-inheritance.qtest`
(`test/v8-stdio-pty.py` reads `SigCgt` from `/proc/PID/status`, so on Linux only).

The process arguments include `--unhandled-rejections=warn`, and every program's environment is
created from them (`QoreV8Program::QoreV8Program()` passes `init_result->args()` and
`exec_args()`). An embedded program has no process of its own to end: Node's default mode raises an
unhandled rejection as an uncaught exception, which reaches the process-exit handler installed by
`QoreV8Program::init()`, and that handler marks the program invalid for good. One promise nobody
waited for - a background network write that timed out - therefore left a long-lived program, and
every TypeScript app loaded into it by `ts-proxy`, failing with "has been destroyed" until the host
process was restarted. In `warn` mode the rejection is reported on stderr as an
`UnhandledPromiseRejectionWarning` with its stack and the program stays usable; handlers a program
registers for `unhandledRejection` still run. Uncaught exceptions and `process.exit()` still end
the program (test: `test/v8.qtest` "unhandled rejection keeps the program usable").

A restricted program is silent, so the host reads its rejections. Listeners for `unhandledRejection` and
`rejectionHandled` on the real process object, which the program never gets, call a C++ function
(`QoreV8Program::recordRejection()`) that copies the class, the first 500 characters of the text and the
time; the text is made without running code of the program. The first 10 are kept until
`JavaScriptProgram::takeUnhandledRejections()` takes them, and the others are only counted. The only handle
that is kept is a weak one to the promise of a kept record, to mark it when the rejection is handled later.
The command line option has precedence over `NODE_OPTIONS`, so its modes change nothing.

Node.js reports rejections when it has processed its queue of ticks. What the loading rejects last is
therefore reported in the first turn of the event loop, and such records have `at_start` set. A call that is the
first turn has its own rejections among them; the TypeScriptActionInterface module makes a pass of the event loop
before each call (`JavaScriptProgram::spinFunctionOnce()`), so that a call's are its own. `TenantActionRunner`
logs these for the app and the others for the action, at most one line in a minute for each (a sum that is
due is written when any program is built or released, or when the runner is closed); it reads them when a
program is released and with each poll of an event source. Tests: `test/restricted-rejections.qtest`,
`test/tenant-rejections.qtest`.

### Child Processes Created With fork()

A child process created with `fork()` runs only the thread that called `fork()`: the platform's worker threads,
the threads that run JavaScript code and the threads that hold the locks of V8, Node.js and the module exist only
in the parent, and on Linux the epoll descriptors of the programs' event loops refer to the parent's event loops.
The module's fork handler (`v8_fork_child()`, registered at `QFR_MODULE_LEAF` in `v8_module_init()`) marks the
child (`qore_v8_forked_child()`) and releases the static platform pointer without destroying the platform. In the
child:

- nothing of V8 or Node.js is torn down: the platform's destructor joined the worker threads at exit (a hang with
  glibc and musl, an abort on macOS); `v8_module_shutdown()` returns at once; `QoreV8Program::deleteIntern()` only
  releases the Qore references of the program (`deleteInForkedChild()`), since stopping the environment waited for
  the parent's platform tasks and freeing it ran the event loop on the parent's descriptors; the environment, the
  isolate and the persistent handles are abandoned (`abandonInForkedChild()`)
- no lock of the module is acquired: the global program set and the program locks could be held by a thread of the
  parent; persistent handles are forgotten (`forgetHandle()`) rather than reset
- no JavaScript code can be run: `QoreV8ProgramHelper`, the event loop calls and `init()` raise
  `JAVASCRIPT-PROGRAM-ERROR`; V8 crashed in `v8::Context::Enter()` when the parent's program was used

The exit-time code of libnode itself is not safe in the child either: libuv's `uv_library_shutdown()` destructor
joins the threads of libuv's thread pool, which the parent starts with asynchronous file system, DNS, crypto and zlib
calls (a hang on Linux, an abort on macOS), and on macOS the destructor of Node's static `SigintWatchdogHelper`
destroys a Mach semaphore of the parent (an abort in every child). The fork handler therefore requests that the child
ends without running exit-time handlers with `qore_fork_child_exit_quickly()` (Qore 3.0,
`_QORE_HAS_FORK_CHILD_QUICK_EXIT`): the child ends with `_exit()` and its exit status after Qore's own cleanup, from
`exit()` and at the end of its main program. With an older Qore, the platform is still not destroyed, but libnode's
exit-time code runs (test: `test/v8-fork.qtest`).

### Tracking Sets

`QoreV8Program` maintains tracking sets for all allocated wrapper data:

- `std::set<QoreV8NamespaceData*> nsDataRefs`
- `std::set<QoreV8ObjectRef*> objectRefs`
- `std::vector<QoreV8ClassData*> classDataRefs`
- `std::vector<QoreV8MethodData*> methodDataRefs`
- `std::vector<QoreV8FunctionData*> funcDataRefs`
- `std::vector<QoreV8MemberHandlerData*> memberHandlerDataRefs`

Objects are added to tracking when created (`trackXxx()`) and removed when GC'd normally
(`untrackXxx()`). On program destruction, remaining tracked objects are cleaned up deterministically.

## Exception Propagation

Qore exceptions raised during function calls, method calls, or constructor execution are
converted to V8 exceptions via `QoreV8Program::raiseV8Exception()`. The error string and
description are formatted as `"ERR_CODE: description"` and thrown as a V8 string exception.
JavaScript code can catch these with standard `try/catch`.

## Thread Safety

All calls into a single `JavaScriptProgram` are serialized via V8's `Locker` mechanism and the
`QoreV8Program::m` mutex. The V8 `Locker` is reentrant within the same thread, which allows
callback chains (Qore → JS → Qore → JS) to work correctly.

### The Gate of a Program's Entries

A thread that enters a program takes its gate (`QoreV8Program::enterGate()`) before the `Locker`: in
`QoreV8ProgramHelper`, after the thread is counted in `opcount`, in `spinOnce()` and `spinEventLoop()`, and in
`initProgram()`, whose thread runs the program's first code (the gate is free then, as no other thread knows the
program; a thread that the first code gives a function to waits at the gate, and the creating thread's entries from
callbacks are nested ones). In a child process created with `fork()`, `leaveGate()` does nothing. The gate
has one owner, which enters it again for its nested entries (a depth), and a queue of the other threads, in the order
in which they came; the outermost exit of the owner hands it to the first of them, after the `Locker` is released.
Each waiting thread is a node on its own stack (`GateWaiter`) with its own condition, in a doubly linked list: the
wait allocates no memory, and a hand-over wakes only the thread that gets the gate.
A thread whose promise wait runs the event loop owns the gate for the whole wait, as it owns the `Locker`.

V8's `Locker` cannot be interrupted, so a thread that waited for it while another thread used the program, for
example one that waits for an event function that never ends, had no end (qoretechnologies/qore#10082). The gate's
wait is `QoreCondition::waitWithInterrupt()` on the gate's own leaf lock (`gate_m`); it ends:

- when the gate is handed to the thread;
- when the thread is cancelled, its Program is interrupted or one of its sandbox limits is reached (the exception of
  the request);
- when the program is terminated (`terminate()` wakes every waiting thread; `JAVASCRIPT-PROGRAM-ERROR`);
- at the earliest end of the thread's `JavaScriptEntryLimit` objects (`JAVASCRIPT-PROGRAM-BUSY`).

A thread that leaves the wait leaves the queue, and passes the gate on if it was handed to it meanwhile. The waiting
thread holds no lock of the program; a caller that holds a lock of its own while it enters a program can still keep
the owner's callbacks from it, but the wait then ends as above. The limits of a thread are in a thread-local list
(`QoreV8EntryLimit`), which only the thread itself changes; a limit destroyed in another thread is only marked, and the
thread drops it at its next wait.

The paths that take the `Locker` without the gate run no JavaScript code and hold it briefly: the program's
destruction (`deleteIntern()`, `drainPlatformTasks()`, `QoreV8SetupDeleter`, when `opcount` is 0, so that no thread
owns or waits for the gate), the resets of the handles of destroyed objects (`decrementOpcount()`,
`waitForResetsLocked()`) and the debug probe `qore_v8_dbg_cleanup_probe()`.

TypeScriptActionInterface limits the waits of a direct call with the call's time limit; a call of an event function
only while it starts, and the thread that waits for the result of a call with a time limit within it too
(`TypeScriptActionDataProviderBase::execAsyncValueDirectUnchecked()`). An end of such a wait after the app's function
was called is `JAVASCRIPT-CALL-BUSY`, as the action can have begun. A call that has its result does not enter the
program again: the waiting thread converts the values in the promise's callbacks, while it has the program, keeps
the first one and gives it to the caller when `v.wait()` has returned, when it has left the gate (the result comes
when the turn of the loop in which it came has ended; a time limit does not interrupt that turn). A callback that runs
in another thread, such as one of another call that runs the loop while this call's waiting thread is queued at the
gate, gives the result at once. The pass of the loop after the call waits at most 1 ms for the
gate and is skipped if another thread has it. The node of a waiting thread is unlinked on every way out of
`enterGate()`, also by an exception (`GateWaitGuard`).

## Files

| File | Description |
|------|-------------|
| `src/QoreV8NamespaceWrapper.h` | Namespace wrapper declarations and data structs |
| `src/QoreV8NamespaceWrapper.cpp` | Namespace wrapper implementation (interceptors, function/enum wrapping) |
| `src/QoreV8ClassWrapper.h` | Class wrapper declarations and data structs |
| `src/QoreV8ClassWrapper.cpp` | Class wrapper implementation (constructor, methods, inheritance) |
| `src/QoreV8Program.h` | Program class with template cache and tracking sets |
| `src/QoreV8Program.cpp` | Program init (qore global injection), cleanup, value conversion |
| `src/QoreV8Environment.h` | Access to the process environment under Qore's environment lock |
| `src/QoreV8Environment.cpp` | Atomic copy of the environment (`JavaScriptProgram::getEnvironment()`), environment bridge of `process.env` |
| `src/QoreV8Stdio.h` | Output of programs to the stdout and stderr of the process |
| `src/QC_JavaScriptEntryLimit.qpp` | `JavaScriptEntryLimit`: the limits of a thread's waits for the gate of a program |
| `src/QoreV8Stdio.cpp` | Stdio bridge of `process.stdin`, `process.stdout` and `process.stderr` for terminals, pipes and sockets (`kind()`, `read()`, `windowSize()`, `write()`) |
| `CMakeLists.txt` | Build configuration (new source files added) |
