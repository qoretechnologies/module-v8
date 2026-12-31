#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
# the child of ts-failed-app.qtest: runs the steps given as arguments and prints their results as JSON; see step()

%modern
%no-child-restrictions

%requires v8
%requires ProviderIndexUtil
%requires ConnectionProvider
%requires DataProvider
%requires Logger
%requires json
%requires reflection
%try-module process
%define NO_PROCESS
%endtry

%exec-class FailedAppChild

#! Runs code when the module logs that an app could not start: the app is not yet taken out of the catalogue then
class HookLogger inherits Logger {
    private {
        *code hook;
    }

    constructor(code hook) : Logger("failed-app", LoggerLevel::getLevelError()) {
        self.hook = hook;
    }

    logArgs(LoggerLevel level, string fmt, auto args) {
        if (hook && vsprintf(fmt, args) =~ /could not be started/) {
            call_function(remove hook);
        }
    }
}

#! Runs code when a connection type is registered: directly before the cache of the connection types has it
/** From this moment on, other threads can make connections of the type.  The cache asks each time whether the thread has
    its lock; it can take the lock without a call of a method of this class
*/
class HookMutex inherits Mutex {
    private {
        *code hook;
    }

    constructor(code hook) {
        self.hook = hook;
    }

    bool lockOwner() {
        if (hook && (select get_thread_call_stack(), $1.function =~ /registerScheme$/)) {
            call_function(remove hook);
        }
        return Mutex::lockOwner();
    }
}

#! Runs code after a change of the catalogue
class HookListener inherits DataProviderCatalogChangeListener {
    private {
        code hook;
    }

    constructor(code hook) {
        self.hook = hook;
    }

    catalogChanged(int revision) {
        call_function(hook);
    }
}

#! Reports when a given thread waits
class WaitingCondition inherits Condition {
    public {
        #! the thread
        *int tid;
    }

    private {
        Queue result;
        string text;
    }

    constructor(Queue result, string text = "waits for the removal") {
        self.result = result;
        self.text = text;
    }

    int wait(Mutex m) {
        if (tid && tid == gettid()) {
            remove tid;
            result.push(text);
        }
        return Condition::wait(m);
    }
}

#! Stops a thread before it takes the lock, until the gate is opened
class GateMutex inherits Mutex {
    private {
        #! the thread
        *int tid;
        #! gets an entry when the thread is at the gate
        Queue arrived();
        #! gets an entry when the gate is opened
        Queue opened();
    }

    #! The calling thread is the one that the gate stops
    stopHere() {
        tid = gettid();
    }

    #! Waits until the thread is at the gate
    waitArrived() {
        arrived.get(60s);
    }

    open() {
        opened.push(True);
    }

    lock() {
        if (tid && tid == gettid()) {
            remove tid;
            arrived.push(True);
            opened.get();
        }
        Mutex::lock();
    }
}

class FailedAppChild {
    public {
        #! the longest time that the steps can take
        const TimeLimit = 5m;

        #! the code of the callers: each function returns the result, or the error and its text
        const Source = "
string sub text(hash<ExceptionInfo> ex) {
    return ex.err + ': ' + ex.desc;
}
public auto sub open(AbstractConnection conn, string action) {
    try {
        return conn.getDataProvider().getChildProviderEx(action).getName();
    } catch (hash<ExceptionInfo> ex) {
        return text(ex);
    }
}
public auto sub provider(AbstractConnection conn) {
    try {
        conn.getDataProvider();
        return 'provider';
    } catch (hash<ExceptionInfo> ex) {
        return text(ex);
    }
}
public auto sub client(AbstractConnection conn) {
    try {
        conn.get(False);
        return 'client';
    } catch (hash<ExceptionInfo> ex) {
        return text(ex);
    }
}
public auto sub async(AbstractConnection conn) {
    try {
        conn.getAsync(False);
        return 'client';
    } catch (hash<ExceptionInfo> ex) {
        return text(ex);
    }
}
public auto sub pollclient(AbstractConnection conn) {
    try {
        conn.getPollImpl();
        return 'client';
    } catch (hash<ExceptionInfo> ex) {
        return text(ex);
    }
}
public auto sub pollping(AbstractConnection conn) {
    try {
        return conn.startPollConnect() ? 'operation' : 'none';
    } catch (hash<ExceptionInfo> ex) {
        return text(ex);
    }
}
public auto sub pollrequest(AbstractConnection conn) {
    try {
        return conn.startPollRequest('GET', '/x') ? 'operation' : 'none';
    } catch (hash<ExceptionInfo> ex) {
        return text(ex);
    }
}
public auto sub ping(AbstractConnection conn) {
    try {
        return conn.ping().info;
    } catch (hash<ExceptionInfo> ex) {
        return text(ex);
    }
}
public auto sub scheme(string app) {
    try {
        return ConnectionSchemeCache::getSchemeEx('tsrest-' + app.lwr()).display_name;
    } catch (hash<ExceptionInfo> ex) {
        return text(ex);
    }
}
public auto sub catalogue(string app) {
    try {
        return DataProviderActionCatalog::getAppEx(app).name;
    } catch (hash<ExceptionInfo> ex) {
        return text(ex);
    }
}
";

        const Interface = "TypeScriptActionInterface::TypeScriptActionInterface";

        #! the apps of the catalogue
        const Apps = ("GoodOne", "GoodTwo", "Broken", "Late");
    }

    private {
        string dir = dirname(ENV.QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT);
        hash<string, Program> programs;
        hash<string, AbstractConnection> conns;
        #! if the module has the owner of the connections
        bool has_owner = False;
        #! the step that runs now
        string current = "start";
        #! set in the child process of the step "fork"
        bool fork_child = False;
        #! gets an entry when the steps are done
        Queue done();
    }

    constructor() {
        # the test ends this process if it does not end by itself
        {
            File f();
            f.open2(dirname(dir) + "/child-pid", O_CREAT | O_WRONLY | O_TRUNC, 0644);
            f.write(string(getpid()));
        }
        # a step that hangs must not hang the test; this shows where it hangs
        background sub () {
            if (FailedAppChild::getResult(done, TimeLimit) == "waits") {
                FailedAppChild::endProcess(sprintf("step %y did not end", current));
            }
        }();
        on_exit defer_thread_cancel(sub () { done.push("done"); });

        # the apps are in the data index before the module is loaded
        map ProviderIndexUtil::addAppToCache({
            "name": $1,
            "scheme": "tsrest-" + $1.lwr(),
            "display_name": $1,
            "short_desc": $1,
            "desc": $1,
        }), Apps;
        load_module("TypeScriptActionInterface");

        programs.host = new Program(PO_NEW_STYLE | PO_NO_CHILD_PO_RESTRICTIONS);
        map programs.host.loadModule($1), ("ConnectionProvider", "DataProvider");
        programs.host.parse(Source, "host");
        programs.restricted = FailedAppChild::getRestrictedProgram();
        # code that only a sandbox restricts
        programs.sandboxed = new Program(PO_NEW_STYLE | PO_NO_CHILD_PO_RESTRICTIONS);
        SandboxManager sm();
        sm.setFilesystemDefaultPolicy(False);
        sm.setIsolationDomain("failed-app-sandboxed");
        programs.sandboxed.setSandboxManager(sm);
        map programs.sandboxed.loadModule($1), ("ConnectionProvider", "DataProvider");
        programs.sandboxed.parse(Source, "sandboxed");
        # code that only parse options restrict: no sandbox governs it
        programs.options = new Program(PO_NEW_STYLE | PO_NO_FILESYSTEM | PO_NO_PROCESS_CONTROL | PO_NO_UNCONTROLLED_APIS
            | PO_NO_CHILD_PO_RESTRICTIONS);
        map programs.options.loadModule($1), ("ConnectionProvider", "DataProvider");
        programs.options.parse(Source, "options");

        list<auto> rv = ();
        foreach string arg in (ARGV) {
            auto result;
            current = arg;
            try {
                result = step(arg.split(":"));
            } catch (hash<ExceptionInfo> ex) {
                result = ex.err + ": " + ex.desc;
            }
            if (fork_child) {
                # the child process of the step "fork" ends here
                return;
            }
            rv += {"step": arg, "result": result};
        }
        printf("%s\n", make_json(rv));
        flush();
        if (ARGV.last() == "end:cancelled") {
            FailedAppChild::cancelThis();
        }
    }

    #! Another thread cancels this one; the cancellation stays pending until the thread ends
    private static cancelThis() {
        int tid = gettid();
        Queue q();
        background sub () { cancel_thread(tid); }();
        try {
            q.get();
        } catch () {
        }
    }

%ifndef NO_PROCESS
    #! Creates a child process with fork(), and waits for its end
    /** @param how "waits": the child ends at once; "held": the same, and a thread of this process has the lock of the
        starts while the child is created; "starts": an app cannot start in the child, which then has a thread of its
        own that starts failed apps

        @return the exit status of the child
    */
    private int forkStep(string how) {
        Queue go();
        Counter ended();
        on_exit if (!fork_child) {
            go.push(True);
            ended.waitForZero();
        }
        if (how == "held") {
            Mutex lock = FailedAppChild::getMember("app_init_lock");
            Counter ready(1);
            ended.inc();
            background sub () {
                on_exit ended.dec();
                lock.lock();
                on_exit lock.unlock();
                printf("lock held\n");
                flush();
                ready.dec();
                go.get();
            }();
            ready.waitForZero();
        }
        int pid = fork();
        if (!pid) {
            fork_child = True;
            printf("child runs\n");
            if (how == "starts") {
                try {
                    step(("init", "Broken"));
                } catch () {
                }
                if (FailedAppChild::hasRetryThread()) {
                    printf("own thread\n");
                }
            }
            flush();
            return 0;
        }
        Process p(pid);
        if (!p.wait(1m)) {
            p.terminate();
            throw "TEST-ERROR", "the child process of fork() did not end";
        }
        return p.exitCode();
    }
%endif

    #! Ends the process with an error; it cannot end by itself when threads wait for each other
    private static endProcess(string reason) {
        on_exit kill(getpid(), SIGKILL);
        printf("TEST-ERROR: %s\n%Y\n", reason, get_all_thread_call_stacks());
        flush();
    }

    #! Returns a Program with the restrictions that a host gives the code of its users
    static Program getRestrictedProgram() {
        Program p(PO_MODERN | PO_REQUIRE_OUR | PO_NO_TOP_LEVEL_STATEMENTS | PO_NO_THREAD_CONTROL
            | PO_NO_PROCESS_CONTROL | PO_NO_INHERIT_USER_FUNC_VARIANTS | PO_NO_INHERIT_GLOBAL_VARS
            | PO_NO_INHERIT_USER_CLASSES | PO_NO_INHERIT_USER_HASHDECLS | PO_ALLOW_WEAK_REFERENCES
            | PO_NO_INHERIT_PROGRAM_DATA
            | (PO_LOCKDOWN & ~(PO_NO_MODULES | PO_NO_THREAD_CLASSES | PO_NO_NETWORK | PO_NO_DATABASE))
            | PO_NO_UNCONTROLLED_APIS | PO_NO_EMBEDDED_LOGIC | PO_NO_CHILD_PO_RESTRICTIONS);
        SandboxManager sm();
        sm.setEnforcementLevel(QSEL_TENANT_ISOLATION);
        sm.setRawDatasourcePolicy(False);
        sm.setFilesystemDefaultPolicy(False);
        sm.setNetworkDefaultPolicy(True);
        sm.blockPrivateNetworks();
        sm.setIsolationDomain("failed-app");
        p.setSandboxManager(sm);
        map p.loadModule($1), ("ConnectionProvider", "DataProvider");
        p.setParseOptions(PO_NO_MODULES);
        p.disableParseOptions(PO_NO_CHILD_PO_RESTRICTIONS);
        p.parse(Source, "restricted");
        return p;
    }

    #! Runs a step
    /** "host", "options", "sandboxed" or "restricted" with a function of the source and an app, "flow" with "sandboxed" or
        "restricted" and an app, or one of the others below
    */
    private auto step(list<string> args) {
        string app = args[1] ?? "";
        switch (args[0]) {
            case "host":
            case "options":
            case "sandboxed":
            case "restricted": {
                app = args[2];
                Program p = programs{args[0]};
                switch (args[1]) {
                    case "open": return p.callFunction("open", connection(app), "action1");
                    case "provider":
                    case "client":
                    case "async":
                    case "pollclient":
                    case "pollping":
                    case "pollrequest":
                    case "ping": return p.callFunction(args[1], connection(app));
                    default: return p.callFunction(args[1], app);
                }
            }
            # a step of a flow of the restricted code's owner
            case "flow": return flowStep(args[1], args[2]);
            # the host makes the connection that the later steps use
            case "connect": connection(app); return "connected";
            # the same when the type is about to be registered: the cache has it for this connection only
            case "make": {
                StaticMember cache
                    = Class::forName("ConnectionProvider::ConnectionSchemeCache").getStaticMember("cache");
                hash<string, hash<ConnectionSchemeInfo>> old = cache.getValue();
                Class cls = Class::forName("TypeScriptAppRestConnection");
                cache.setValue(old + {
                    "tsrest-" + app.lwr(): <ConnectionSchemeInfo>{
                        "cls": cls,
                        "options": Class::forName(Interface).getConstant("TypeScriptAppRestConnectionOptions")
                            .getValue(),
                    },
                });
                on_exit cache.setValue(old);
                conns{app} = newConnection(cls, app);
                return "connected";
            }
            # the names of the app's post-auth functions that a new client of the host has
            case "functions": {
                object client = connection(app).get(False);
                Class cls = Class::forName("TypeScriptAppRestClient");
                return (map $1, ("post_auth", "post_auth_code"), cls.getNormalMember($1).getValue(client)) ?? ();
            }
            case "tree": return FailedAppChild::getTree(dir);
            # if the restrictions of the code that looks up a connection type first reach the start that a module makes
            case "restrictions": {
                load_module("LazyStart");
                string rv = programs.restricted.callFunction("scheme", "LazyStart");
                if (rv == "LAZY-START: the call was made") {
                    return False;
                }
                if (rv !~ /^INVALID-FUNCTION-ACCESS: /) {
                    throw "TEST-ERROR", rv;
                }
                return True;
            }
            case "init": return call_static_method(Interface, "initApp", app, True);
            # another app has the name in the catalogue: the start of the app fails in its last step, and the other app
            # stays, until the step "free" removes it
            case "conflict": DataProviderActionCatalog::registerApp(<DataProviderAppInfo>{
                "name": app,
                "display_name": app,
                "short_desc": app,
                "desc": app,
                "groups": ("Other",),
                "logo": "<svg/>",
                "logo_file_name": "test.svg",
                "logo_mime_type": "image/svg+xml",
                "dynamic": True,
            }); return "registered";
            # a connection of an app that failed: it is made at the moment when the type is registered; then another app
            # takes the name, so that the start fails
            case "taken": {
                StaticMember lock = Class::forName("ConnectionProvider::ConnectionSchemeCache").getStaticMember("lck");
                auto old = lock.getValue();
                on_exit lock.setValue(old);
                hash<auto> rv;
                lock.setValue(new HookMutex(sub () {
                    rv.during = result(("make", app));
                    step(("conflict", app));
                }));
                rv.started = result(("init", app));
                return rv;
            }
            case "free": DataProviderActionCatalog::deregisterDynamicApp(app); return "free";
            # a start on a thread that is cancelled before, or with "running" while the code of the app runs
            case "cancelled": {
                Queue result();
                Counter ready(1);
                if (args[2] == "running") {
                    string hold = dirname(dir) + "/hold-" + app;
                    File f();
                    f.open2(hold, O_CREAT | O_WRONLY | O_TRUNC, 0644);
                    on_exit if (is_file(hold)) {
                        unlink(hold);
                    }
                    int tid = background sub () {
                        try {
                            call_static_method(Interface, "initApp", app, True);
                            result.push("started");
                        } catch (hash<ExceptionInfo> ex) {
                            defer_thread_cancel(sub () { result.push(ex.err); });
                        }
                    }();
                    date end = now_us() + 60s;
                    while (!starts(app)) {
                        if (now_us() > end) {
                            throw "TEST-ERROR", sprintf("%y: the app was not started", args);
                        }
                        usleep(5ms);
                    }
                    cancel_thread(tid);
                    unlink(hold);
                    return result.get(60s);
                }
                int tid = background sub () {
                    try {
                        ready.waitForZero();
                        call_static_method(Interface, "initApp", app, True);
                        result.push("started");
                    } catch (hash<ExceptionInfo> ex) {
                        defer_thread_cancel(sub () { result.push(ex.err); });
                    }
                }();
                cancel_thread(tid);
                ready.dec();
                return result.get();
            }
            case "lookup": return lookup(args[1], args[2]);
            case "busy": return busy(app, args[2]);
            case "race": return race();
            case "removal": return removal(app);
            case "failing": return failing(args[1], args[2]);
            case "overtaken": return overtaken(args[1], args[2], args[3] == "failed");
            # the host starts the app; a connection and its client are made at the moment when its type is registered
            case "published": {
                StaticMember lock = Class::forName("ConnectionProvider::ConnectionSchemeCache").getStaticMember("lck");
                auto old = lock.getValue();
                on_exit lock.setValue(old);
                hash<auto> rv;
                lock.setValue(new HookMutex(sub () {
                    rv.during = result(("make", app));
                    # the client of the thread that starts the app
                    rv.client = result(("host", "client", app));
                    rv.functions = result(("functions", app));
                }));
                rv.started = call_static_method(Interface, "initApp", app, True);
                return rv;
            }
            # the host starts the app; at the moment when its type is registered, another thread asks a new connection
            # for the provider, and the start goes on when that thread waits for it
            case "awaited": return awaited(args[1], args[2]);
            # the host starts the app; restricted code uses a connection of it as soon as the catalogue has the app
            case "registered": {
                StaticMember lock = Class::forName("ConnectionProvider::ConnectionSchemeCache").getStaticMember("lck");
                auto old = lock.getValue();
                on_exit lock.setValue(old);
                lock.setValue(new HookMutex(sub () { result(("make", app)); }));
                hash<auto> rv;
                HookListener listener(sub () {
                    if (!exists rv.during && conns{app}
                        && (select DataProviderActionCatalog::getAllAppsNoInit(), $1.name == app)) {
                        rv.during = result(("restricted", "client", app));
                    }
                });
                int id = DataProviderActionCatalog::addCatalogChangeListener(listener);
                on_exit DataProviderActionCatalog::removeCatalogChangeListener(id);
                rv.started = call_static_method(Interface, "initApp", app, True);
                return rv;
            }
            # the error text of the failure
            case "cause": {
                File f();
                f.open2(dir + "/apps/" + app + "/broken", O_CREAT | O_WRONLY | O_TRUNC);
                f.write(args[2] + ": planned error");
                return "changed";
            }
            # the starts of the app declare no I/O that a sandbox does not control
            case "controlled": {
                File f();
                f.open2(dirname(dir) + "/controlled-" + app, O_CREAT | O_WRONLY | O_TRUNC, 0600);
                return "changed";
            }
            # the cause of the failure is gone, or there again
            case "repair": unlink(dir + "/apps/" + app + "/broken"); return "repaired";
            # the connection types of the apps that a caller gets that loads all types, or the error
            case "walk": try {
                return (map $1.substr(7), sort(keys ConnectionSchemeCache::getLoadAll()), $1 =~ /^tsrest-/).join(",");
            } catch (hash<ExceptionInfo> ex) {
                return ex.err + ": " + ex.desc;
            }
            # "retry-thread:now": if the module has a thread that starts failed apps; "retry-thread:ended": waits for
            # its end; "retry-thread:failed": waits until its start of an app has failed
            case "retry-thread": {
                date end = now_us() + 60s;
                while (app == "ended" && FailedAppChild::hasRetryThread() && now_us() < end) {
                    usleep(5ms);
                }
                while (app == "failed" && (FailedAppChild::getMember("app_retry_current")
                    || !FailedAppChild::getMember("app_start_failures")) && now_us() < end) {
                    usleep(5ms);
                }
                if (now_us() >= end) {
                    throw "TEST-ERROR", sprintf("%y: the thread did not get there", args);
                }
                return FailedAppChild::hasRetryThread();
            }
            # a child process created with fork() ends, see forkStep()
%ifndef NO_PROCESS
            case "fork": return forkStep(app);
%endif
            # the last step: this process ends with a cancellation of its main thread pending
            case "end": return "ends";
            # what the module keeps of apps that could not start
            case "kept": return map {$1: keys FailedAppChild::getMember($1) ?? ()}, ("app_start_failures",
                "app_retry_times", "app_logged_failures", "app_removals");
            # initApp() with so many names that no app has, each twice; the different errors for each caller
            case "names": {
                string source = "%requires TypeScriptActionInterface
public string sub init(string app) {
    try {
        TypeScriptActionInterface::initApp(app);
        return 'started';
    } catch (hash<ExceptionInfo> ex) {
        return ex.err;
    }
}
";
                hash<string, Program> callers = {
                    "host": new Program(PO_NEW_STYLE),
                    "restricted": new Program(PO_NEW_STYLE | PO_NO_FILESYSTEM),
                };
                map $1.value.parse(source, $1.key), callers.pairIterator();
                hash<string, hash<string, bool>> errors;
                for (int i = 0; i < 2 * app.toInt(); ++i) {
                    string name = "NoSuchApp" + (i / 2);
                    map errors{$1.key}{$1.value.callFunction("init", name)} = True, callers.pairIterator();
                }
                return map {$1.key: keys $1.value}, errors.pairIterator();
            }
            case "time": return get_epoch_seconds(now_us());
            # the number of times that the app was started
            case "starts": return starts(app);
            # uses the app as another step does ("recover:<step>") until it has started, and returns the result
            case "recover": {
                date end = now_us() + 60s;
                while (True) {
                    auto rv = result(args[1..]);
                    if (rv.typeCode() != NT_STRING || rv !~ /could not be started|is not registered/) {
                        return rv;
                    }
                    if (now_us() > end) {
                        throw "TEST-ERROR", sprintf("%y: %s", args, rv);
                    }
                    usleep(5ms);
                }
            }
            # uses the app until it was started so often ("until:<number>:<step>"); returns the different results
            case "until": {
                hash<string, bool> results;
                date end = now_us() + 60s;
                while (starts(args.last()) < args[1].toInt()) {
                    results{result(args[2..])} = True;
                    if (now_us() > end) {
                        throw "TEST-ERROR", sprintf("%y: %d starts", args, starts(args.last()));
                    }
                    usleep(5ms);
                }
                return keys results;
            }
            # the use of an app by several threads while the module starts it again, which lasts until they have ended
            case "crowd": return crowd(app);
            # the apps that could not start and the errors; with a number, waits for so many, as a new start replaces
            # the failure
            case "failures": {
                date end = now_us() + 60s;
                while (True) {
                    *list<string> rv = map $1.app + " " + $1.error,
                        DataProviderActionCatalog::getInitializationFailures(), $1.kind == "app";
                    if (!args[1] || rv.size() == args[1].toInt()) {
                        return rv;
                    }
                    if (now_us() > end) {
                        throw "TEST-ERROR", sprintf("%y: %y", args, rv);
                    }
                    usleep(5ms);
                }
            }
            case "actions": return DataProviderActionCatalog::getActionsNoInit(app).size();
        }
        throw "TEST-ERROR", sprintf("unknown step %y", args);
    }

    private static bool hasRetryThread() {
        return exists FailedAppChild::getMember("app_retry_tid");
    }

    #! Returns the value of a private static member of the module's class
    private static auto getMember(string name) {
        return Class::forName(Interface).getStaticMember(name).getValue();
    }

    #! Returns the result of a step, or the error and its text
    private auto result(list<string> args) {
        try {
            return step(args);
        } catch (hash<ExceptionInfo> ex) {
            return ex.err + ": " + ex.desc;
        }
    }

    #! Returns how often the app was started: its code adds a character to a file each time
    private int starts(string app) {
        *hash<StatInfo> info = hstat(dirname(dir) + "/starts-" + app);
        return info ? info.size : 0;
    }

    private hash<auto> crowd(string app) {
        string hold = dirname(dir) + "/hold-" + app;
        {
            File f();
            f.open2(hold, O_CREAT | O_WRONLY | O_TRUNC, 0644);
        }
        int before = starts(app);
        hash<auto> rv;
        {
            on_exit unlink(hold);
            step(("until", string(before + 1), "sandboxed", "scheme", app));
            Queue used();
            list<string> users = ("host", "sandboxed", "restricted");
            for (int i = 0; i < 12; ++i) {
                background sub () {
                    used.push(result((users[i % 3], "scheme", app)));
                }();
            }
            hash<string, bool> results;
            # no thread waits for the start, which goes on
            for (int i = 0; i < 12; ++i) {
                results{used.get(30s)} = True;
            }
            rv = {"results": keys results, "other": result(("restricted", "client", "GoodOne")),
                "starts": starts(app) - before};
        }
        return rv;
    }

    #! Looks up the scheme of an app while the module starts the app again
    /** The first start fails; the module starts the app at once, and that start lasts until the second lookup has
        taken the pending scheme.  The module's own thread takes it, too, if it starts the app by a lookup: then
        "taken" is true before the second lookup, and the order of the two is only given for a module that does not
    */
    private hash<auto> lookup(string user, string app) {
        string once = dirname(dir) + "/once-" + app;
        {
            File f();
            f.open2(once, O_CREAT | O_WRONLY | O_TRUNC, 0644);
        }
        on_exit unlink(once);
        hash<auto!> rv = {"first": result((user, "scheme", app))};
        date end = now_us() + 60s;
        while (starts(app) < 2 && now_us() < end) {
            usleep(1ms);
        }
        Queue used();
        background sub () { used.push(result((user, "scheme", app))); }();
        string scheme = "tsrest-" + app.lwr();
        end = now_us() + 20s;
        while (!FailedAppChild::isLookedUp(scheme) && now_us() < end) {
            usleep(1ms);
        }
        rv.taken = FailedAppChild::isLookedUp(scheme);
        unlink(dirname(dir) + "/hold-" + app);
        rv.during = FailedAppChild::getResult(used, 60s);
        rv.starts = starts(app);
        if (rv.during == "waits") {
            FailedAppChild::endProcess("the lookup and the start wait for each other");
        }
        return rv;
    }

    #! Returns True if a lookup has taken a pending scheme: it is no longer pending, or it is in the list of those
    private static bool isLookedUp(string scheme) {
        Class cache = Class::forName("ConnectionProvider::ConnectionSchemeCache");
        if (!cache.getStaticMember("initmap").getValue(){scheme}) {
            return True;
        }
        try {
            return exists cache.getStaticMember("running").getValue(){scheme};
        } catch (hash<ExceptionInfo> ex) {
            # this ConnectionProvider has no such list
            return False;
        }
    }

    #! The module's own thread is to start an app that another thread starts already
    /** @param app the app; the other thread is only in the module's list
        @param failing an app whose failure makes the module start its thread
    */
    private hash<auto> busy(string app, string failing) {
        Class cls = Class::forName(Interface);
        cls.getStaticMember("app_init_inprogress").setValue({app: 1000000});
        cls.getStaticMember("app_retry_times").setValue({app: 0});
        result(("sandboxed", "scheme", failing));
        # the thread starts one app after the other: the first is done when the second has failed
        date end = now_us() + 60s;
        while (!FailedAppChild::getMember("app_start_failures"){failing}) {
            if (now_us() > end) {
                FailedAppChild::endProcess("the module's own thread waits for the other thread");
            }
            usleep(1ms);
        }
        Queue used();
        background sub () { used.push(result(("host", "scheme", "GoodTwo"))); }();
        hash<auto!> rv = {"other": FailedAppChild::getResult(used, 20s)};
        if (rv.other == "waits") {
            FailedAppChild::endProcess("a lookup of another app waits for the module's own thread");
        }
        cls.getStaticMember("app_init_inprogress").setValue({});
        rv.app = result(("sandboxed", "scheme", app));
        return rv;
    }

    #! Runs an action as a step of a user's flow does in a server; returns its result, or the error and its text
    /** The code is the host's own, on a thread of the host, and the sandbox of the user's Program governs it: so the
        host makes the provider and calls the action, not code of the user's Program.  The order is that of a server:
        the action, the app and whether sandboxed code may use it, the provider of the connection, the action's
        provider and its request type, and then the request in a governed call of its own
    */
    private auto flowStep(string program, string app) {
        if (!has_owner) {
            # the user who owns the connections: the domain of the Program's sandbox
            call_static_method("TypeScriptActionInterface::TenantActionRunner", "setTenantContextResolver",
                *hash<auto> sub (AbstractConnection conn) {
                    return {"tenant": program == "restricted" ? "failed-app" : "failed-app-sandboxed",
                        "connection": conn.name, "conn_opts": conn.getRealOptions()};
                });
            has_owner = True;
        }
        Program p = programs{program};
        code resolve = AbstractDataProvider sub () {
            hash<DataProviderActionInfo> action = DataProviderActionCatalog::getAppActionEx(app, "action1");
            hash<DataProviderAppInfo> info = DataProviderActionCatalog::getAppEx(app);
            DataProviderActionCatalog::checkSandboxAccess(info.name, True);
            AbstractDataProvider prov = connection(app).getDataProvider(action.subtype);
            map prov = prov.getChildProviderEx($1), action.path[1..].split("/");
            prov.getRequestType();
            return prov;
        };
        Queue result();
        background sub () {
            try {
                AbstractDataProvider prov = SandboxManager::callGoverned(resolve, p);
                result.push(SandboxManager::callGoverned(auto sub () { return prov.doRequest(); }, p));
            } catch (hash<ExceptionInfo> ex) {
                result.push(ex.err + ": " + ex.desc);
            }
        }();
        return result.get();
    }

    #! The app is used by restricted code, and started by the host, while the host's failed start takes it out
    /** The connection of the app must exist already, and another app must have its name in the catalogue (step
        "taken"): the other app is removed before the second start, so that start works.  The time limits end the step
        also if one of the two does not behave as expected; the start is expected to wait, which its thread reports
    */
    private hash<auto> removal(string app) {
        AbstractConnection conn = connection(app);
        hash<auto> rv = {};
        Queue used();
        Queue started();
        WaitingCondition cond(started);
        StaticMember init_cond = Class::forName(Interface).getStaticMember("app_init_cond");
        init_cond.setValue(cond);
        DataProvider::setGlobalLogger(new HookLogger(sub () {
            background sub () {
                used.push(programs.sandboxed.callFunction("open", conn, "action1"));
            }();
            rv.restricted = FailedAppChild::getResult(used, 10s);
            step(("free", app));
            background sub () {
                try {
                    cond.tid = gettid();
                    call_static_method(Interface, "initApp", app, True);
                    started.push("started");
                } catch (hash<ExceptionInfo> ex) {
                    started.push(ex.err);
                }
            }();
            rv.host = FailedAppChild::getResult(started, 60s);
        }));
        try {
            call_static_method(Interface, "initApp", app, True);
        } catch (hash<ExceptionInfo> ex) {
            rv.failed = ex.err;
        }
        rv.host_after = FailedAppChild::getResult(started, 60s);
        return rv;
    }

    #! A caller looks up the connection type of an app at the moment when the host's start of the app has failed
    /** The failure is known, and the app is not yet taken out of the registries: the type is still pending.  Another
        app is looked up at the same moment.  A caller that waits for the removal can have the lock that the removal
        needs, and this process could not end by itself: so it is ended when the caller waits, or after a time limit
    */
    private hash<auto> failing(string user, string app) {
        hash<auto> rv = {};
        Queue used();
        WaitingCondition cond(used, "waits");
        StaticMember init_cond = Class::forName(Interface).getStaticMember("app_init_cond");
        init_cond.setValue(cond);
        DataProvider::setGlobalLogger(new HookLogger(sub () {
            rv.pending = exists Class::forName("ConnectionProvider::ConnectionSchemeCache").getStaticMember("initmap")
                .getValue(){"tsrest-" + app.lwr()};
            background sub () {
                cond.tid = gettid();
                used.push(result((user, "scheme", app)));
            }();
            rv.during = FailedAppChild::getResult(used, 60s);
            if (rv.during == "waits") {
                FailedAppChild::endProcess("the lookup of the failed app waits for its removal");
            }
            rv.other = result((user, "scheme", "GoodTwo"));
        }));
        Queue ended();
        background sub () {
            if (FailedAppChild::getResult(ended, 2m) == "waits") {
                FailedAppChild::endProcess("the start, the removal and the lookups of the apps did not end");
            }
        }();
        on_exit ended.push("ended");
        rv.host = result(("init", app));
        rv.after = result((user, "scheme", app));
        return rv;
    }

    #! A caller asks a connection for the provider of an app while the host starts the app
    /** "waits" is True if the caller waited for the start, and "result" is what it got.  A caller that neither waits
        nor returns has a lock that the start needs, and this process could not end by itself: it is ended after a time
        limit
    */
    private hash<auto> awaited(string user, string app) {
        const string Waits = "waits for the start";
        hash<auto> rv = {};
        rv.waits = False;
        Queue used();
        WaitingCondition cond(used, Waits);
        Class::forName(Interface).getStaticMember("app_init_cond").setValue(cond);
        StaticMember lock = Class::forName("ConnectionProvider::ConnectionSchemeCache").getStaticMember("lck");
        auto old = lock.getValue();
        on_exit lock.setValue(old);
        lock.setValue(new HookMutex(sub () {
            result(("make", app));
            background sub () {
                cond.tid = gettid();
                used.push(result((user, "provider", app)));
            }();
            auto first = FailedAppChild::getResult(used, 30s);
            if (first == "waits") {
                FailedAppChild::endProcess("the caller and the catalogue's thread wait for each other");
            }
            if (first == Waits) {
                rv.waits = True;
            } else {
                rv.result = first;
            }
        }));
        rv.started = call_static_method(Interface, "initApp", app, True);
        if (rv.waits) {
            rv.result = FailedAppChild::getResult(used, 60s);
        }
        return rv;
    }

    #! A caller's lookup of the connection type of an app is overtaken by the host's start of the app
    /** The lookup has taken the pending type and is stopped before it asks for the state of the app.  With "failed", a
        start of the host fails first, and the app is taken out of the registries.  Then the host starts the app, and
        the lookup goes on while that start runs: "during" is its result, or "waits" if it waits for the start
    */
    private hash<auto> overtaken(string user, string app, bool failed) {
        Class cls = Class::forName(Interface);
        GateMutex gate();
        cls.getStaticMember("app_init_lock").setValue(gate);
        Queue used();
        WaitingCondition cond(used, "waits");
        cls.getStaticMember("app_init_cond").setValue(cond);
        background sub () {
            gate.stopHere();
            cond.tid = gettid();
            used.push(takenLookup(user, app));
        }();
        gate.waitArrived();

        hash<auto> rv = {};
        if (failed) {
            rv.failed = result(("init", app));
            step(("repair", app));
        }
        string hold = dirname(dir) + "/hold-" + app;
        {
            File f();
            f.open2(hold, O_CREAT | O_WRONLY | O_TRUNC, 0644);
        }
        Queue started();
        {
            on_exit unlink(hold);
            int before = starts(app);
            background sub () { started.push(result(("init", app))); }();
            date end = now_us() + 60s;
            while (starts(app) == before) {
                if (now_us() > end) {
                    throw "TEST-ERROR", sprintf("%y was not started", app);
                }
                usleep(1ms);
            }
            gate.open();
            rv.during = FailedAppChild::getResult(used, 60s);
            # the start still runs
            rv.running = !started.size();
        }
        rv.host = FailedAppChild::getResult(started, 60s);
        if (rv.during == "waits") {
            rv.end = FailedAppChild::getResult(used, 60s);
        }
        return rv;
    }

    #! Looks up the connection type of an app; it stays taken while the app is taken out of the registries
    /** A cache with one lock for all types does not let the app be taken out during a lookup: then this makes the call
        that the lookup makes, without the lock, with the caller's restrictions in force
    */
    private auto takenLookup(string user, string app) {
        if (!FailedAppChild::hasTypeLocks()) {
            code init = FailedAppChild::getMember("app_scheme_inits"){app};
            try {
                SandboxManager::callGoverned(init, programs{user});
            } catch (hash<ExceptionInfo> ex) {
                return ex.err + ": " + ex.desc;
            }
        }
        return result((user, "scheme", app));
    }

    #! Returns True if the cache of the connection types has a lock for each type
    private static bool hasTypeLocks() {
        try {
            return exists Class::forName("ConnectionProvider::ConnectionSchemeCache").getStaticMember("running");
        } catch (hash<ExceptionInfo> ex) {
            return False;
        }
    }

    #! Returns the result of a thread, or "waits" if there is none after the given time
    private static auto getResult(Queue q, date limit) {
        try {
            return q.get(limit);
        } catch (hash<ExceptionInfo> ex) {
            if (ex.err != "QUEUE-TIMEOUT") {
                rethrow;
            }
            return "waits";
        }
    }

    #! The host and restricted code use the apps at the same time, each on four threads; returns the distinct results
    /** The connection of "Late" must exist already
    */
    private hash<auto> race() {
        AbstractConnection good = connection("GoodOne");
        AbstractConnection late = connection("Late");
        hash<string, hash<string, bool>> rv = {};
        Mutex lck();
        Counter start(1);
        Counter done(8);
        code note = sub (string what, auto result) {
            AutoLock al(lck);
            rv{what}{result.toString()} = True;
        };
        for (int i = 0; i < 8; ++i) {
            background sub (int n) {
                on_exit done.dec();
                start.waitForZero();
                for (int round = 0; round < 10; ++round) {
                    if (n % 2) {
                        note("good", programs.restricted.callFunction("client", good));
                        note("late", programs.restricted.callFunction("client", late));
                        note("scheme", programs.restricted.callFunction("scheme", "Broken"));
                    } else {
                        string app = n % 4 ? "Broken" : "Late";
                        try {
                            call_static_method(Interface, "initApp", app, True);
                            note("init", app + " started");
                        } catch (hash<ExceptionInfo> ex) {
                            note("init", app + " " + ex.err);
                        }
                        note("host", programs.host.callFunction("client", good));
                    }
                }
            }(i);
        }
        start.dec();
        done.waitForZero();
        return map {$1.key: sort(keys $1.value)}, rv.pairIterator();
    }

    #! Returns the files and directories below a directory with their size and the time of the last change
    private static list<string> getTree(string path) {
        list<string> rv = ();
        Dir d();
        d.chdir(path);
        foreach string name in (sort(d.list())) {
            string entry = path + "/" + name;
            hash<StatInfo> st = hstat(entry);
            rv += sprintf("%s %s %d %y", entry, st.type, st.size, st.mtime);
            if (st.type == "DIRECTORY") {
                rv += FailedAppChild::getTree(entry);
            }
        }
        return rv;
    }

    private AbstractConnection connection(string app) {
        if (!conns{app}) {
            conns{app} = newConnection(ConnectionSchemeCache::getSchemeEx("tsrest-" + app.lwr()).cls, app);
        }
        return conns{app};
    }

    private AbstractConnection newConnection(Class cls, string app) {
        return cls.newObject({"name": "c-" + app, "url": "tsrest-" + app.lwr() + "://app.example.com"});
    }
}
