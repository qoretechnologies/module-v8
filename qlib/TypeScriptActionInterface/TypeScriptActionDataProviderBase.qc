# -*- mode: qore; indent-tabs-mode: nil -*-

/*  TypeScriptActionDataProviderBase.qc Copyright (C) 2023 - 2026 Qore Technologies s.r.o.

    Permission is hereby granted, free of charge, to any person obtaining a
    copy of this software and associated documentation files (the "Software"),
    to deal in the Software without restriction, including without limitation
    the rights to use, copy, modify, merge, publish, distribute, sublicense,
    and/or sell copies of the Software, and to permit persons to whom the
    Software is furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in
    all copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
    FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
    DEALINGS IN THE SOFTWARE.
*/

#! Main module namespace
public namespace TypeScriptActionInterface {
#! Data provider data context info
public hashdecl DataContextInfo {
    #! Connection name
    *string conn_name;

    #! Connection option info
    *hash<auto> conn_opts;

    #! Action options with known values
    *hash<auto> opts;

    #! User-defined information
    *hash<auto> info;

    #! Path to any dynamic app source
    *string dynamic_path;
}

#! The creation of a client that several calls of the same code wait for (module-internal)
/** The thread that creates the client holds the lock \c m.  The locks are released when the call ends, however it ends,
    so a call that fails or is stopped leaves nothing that another one waits for

    Not public: only the module's own code makes such an object
*/
class KeptClientCreation {
    public {
        #! Held while the client is created
        Mutex m();

        #! Read-locked by each call that uses the object, from the time when it gets it; never write-locked
        RWLock users();

        #! The number of the provider's connection that the client is for
        int conn_no;

        #! The client, when it has been created
        *RestClient client;
    }

    constructor(int conn_no) {
        self.conn_no = conn_no;
    }
}

#! Base class for TypeScript action data provider classes
public class TypeScriptActionDataProviderBase inherits AbstractDataProvider, ActionFunctionContext {
    public {
        #! The most records in the args of an error of a call for creating records; see getCreationArg()
        const MaxCreationRecords = 100000;

        #! The most characters of an ID there
        const MaxCreationIdSize = 1000;
    }

    private {
        #! The name of the data provider
        string name;

        #! The connection for the action
        RestConnection conn;

        #! Any REST client to use for reference data, for example; a tenant's code has its own (getKeptRestClient())
        RestClient rest;

        #! type cache for dependent options; opt val key -> type
        hash<string, AbstractDataProviderType> dtcache;

        #! dependent option cache; opt val key -> option info
        hash<string, *hash<string, hash<ActionOptionInfo>>> docache;

    }

    # the cache holds the values that every caller of the module looked up; it is not readable by subclasses
    # (qoretechnologies/qore#6749)
    private:internal {
        #! Data cache for retrieving allowed values
        static TypeScriptDataCache cache();

        #! Called in debug mode with each program that an event function runs in by itself (for tests)
        static *code test_event_program_hook;

        #! The event functions that the programs of their pool do not have: pool, load path of the app and key -> True
        static hash<string, bool> shared_event_calls;
        #! Protects \c shared_event_calls
        static Mutex event_program_lock();

        #! The declared functions, if the provider has functions of an answer; see keepDeclaredFunctions()
        *hash<string, *hash<string, hash<AsyncCallInfo>>> declared_functions;

        #! True in a \c ts-proxy child process; see setProxyChild()
        static bool proxy_child = False;

        #! True if a call in this \c ts-proxy child process has reached its time limit; see isCallLimitReached()
        static bool call_limit_reached = False;

        #! Gives the unchecked implementations of the checked methods to the module's own code
        static bool internal_set = TsaiProcessState::setInternal({
            "execAsyncValueDirect": \TypeScriptActionDataProviderBase::execAsyncValueDirectUnchecked(),
            "clearAppCache": \TypeScriptActionDataProviderBase::clearAppCacheUnchecked(),
            "endEventStart": \TypeScriptActionDataProviderBase::endEventStart(),
            "isCalledByApp": \TypeScriptActionDataProviderBase::isCalledByApp(),
            "getLogins": \TypeScriptActionDataProviderBase::getLogins(),
            "getCleanText": \TypeScriptActionDataProviderBase::getCleanText(),
            "baseCheckCallerAccess": \TypeScriptActionDataProviderBase::checkCallerAccessInternal(),
            "baseGetCallConnection": \TypeScriptActionDataProviderBase::getCallConnectionInternal(),
            "baseIsTenantProvider": \TypeScriptActionDataProviderBase::isTenantProviderInternal(),
            "baseSetTenantProvider": \TypeScriptActionDataProviderBase::setTenantProviderInternal(),
        });

        #! The logins that are removed from the text of an error, in the order in which they are applied
        /** A value that was removed before can be a part of what a pattern matches; each repetition is
            possessive, as the text can have the whole answer of a service
        */
        const CleanPatterns = (
            # the user information of an address, also of one with escaped slashes
            {
                "pattern": '(:(?:\\?/){2})(?:(?:[^\s"\x27<>@:]|:(?!\\?/\\?/)|<masked>)*+@)++',
                "subst": '$1<masked>@',
            },
            # the query and the fragment of an address
            {
                "pattern": '(:(?:\\?/){2}(?:[^\s"\x27<>?#:]|:(?!\\?/\\?/)|<masked>)*+[?#])(?:[^\s"\x27<>]|<masked>)++',
                "subst": '$1<masked>',
            },
            # a login or cookie header, to the end of its value
            {
                "pattern": '((?:authorization|cookie)["\x27]?\s*+[:=]\s*+)'
                    '(?:"(?:[^"\\]++|\\.)*+"?|\x27(?:[^\x27\\]++|\\.)*+\x27?|[^\r\n]++)',
                "subst": '$1<masked>',
            },
            # the value of a header without its name; the words "basic" and "bearer" in a sentence are kept
            {
                "pattern": '\b(basic|bearer)\s++(?=(?-i:[a-z0-9+/._~-]*[A-Z0-9+/=_]))[a-z0-9+/=._~-]{4,}+',
                "subst": '$1 <masked>',
            },
            # a named password, key or token: a quoted value, a number, or any value after "="
            {
                "pattern": '((?:password|passwd|passphrase|secret|token|(?:api|private)[-_]?key)'
                    '\\?["\x27]?\s*+(?:=|:(?=\s*+[\\"\x27\d]))\s*+)'
                    '(?:\\"(?:(?!\\").)*+(?:\\")?|"(?:[^"\\]++|\\.)*+"?'
                    '|\x27(?:[^\x27\\]++|\\.)*+\x27?|[^\s,;&"\x27})\]]++)',
                "subst": '$1<masked>',
            },
            # a header such as "x-api-key" or "xc-token", also with a value that is not quoted
            {
                "pattern": '(-(?:key|token|secret|password)["\x27]?\s*+:\s*+)(?!<masked>)[^\s,;&"\x27})\]]++',
                "subst": '$1<masked>',
            },
        );

        #! The keys of the functions of an action that only read or convert data; see checkNestedCall()
        const NestedReadKeys = "-(get_dynamic_request_type|get_dynamic_response_type|request_data_converter|"
            "response_data_converter)-api_function$";

        #! The names of the options of a connection that hold a login, and the exceptions
        const LoginOption = "(?i)pass|secret|token|key|auth|credential|cookie";
        const NoLoginOption = "(?i)(url|type|expiry|expires|path|method|scopes?|header|mode|pkce|location|char|app)$";
        #! The options of an app that hold a login without a name that shows it: app -> options
        const AppLoginOptions = {
            "craft": {"url": True},
            "odoo": {"ping_body": True},
            "pushover": {"user": True},
        };
        #! The minimum length of a value that is removed as a login
        const MinLoginLength = 4;
        #! The minimum length of a value that is removed also as a part of a word
        const MinLoginLengthInWord = 8;
        #! The most work for one text: its bytes times the number of searches; a text with more is not given
        /** The time of the check grows with both, and a service or an app can write a text of any length
        */
        const MaxCleanWork = 128 * 1024 * 1024;
        #! The number of levels of the options of a connection that are searched for logins
        const MaxArgumentDepth = 8;
    }

    private:internal {
        #! The app that the callers of the provider must be allowed to use; unlike "app", no caller can change it
        string access_app;

        #! A tenant's code created the provider, or gave it a connection that has no owner of its own
        /** The initial value is also assigned after deserialization; a copy keeps the value
        */
        transient bool tenant_provider = TenantActionRunner::isTenantCode();

        #! The client that a tenant's code uses for reference data, and the isolation domain of this code
        transient *RestClient tenant_rest;
        transient *string tenant_rest_domain;

        #! Protects the kept clients, \c creations and \c conn_no; never held for I/O
        transient Mutex client_lock();

        #! Counts the connections of the provider
        transient int conn_no = 0;

        #! The clients that are being created; the caller's key -> creation; see getKeptRestClient()
        transient *hash<string, KeptClientCreation> creations;
    }

    #! Creates the object from the arguments
    constructor(string name, string app) : ActionFunctionContext(app) {
        self.name = name;
        access_app = self.app;
    }

    #! Creates the object from the arguments
    constructor(RestConnection conn, string name) : ActionFunctionContext(conn.getAppName()) {
        self.name = name;
        access_app = self.app;
        self.conn = conn;
    }

    #! Creates the object from the arguments
    constructor(string name, ActionFunctionContext fctx) : ActionFunctionContext(fctx) {
        self.name = name;
        access_app = self.app;
    }

    #! Copies the object
    /** A copy made by code that is sandboxed or acts for sandboxed code keeps nothing of the host's: it has no
        logger but that of its connection, its calls have no post-processing reference, and the types in its caches
        are its own (qoretechnologies/qore#7185)
    */
    copy() {
        # the copy does not wait for the clients that the original creates
        client_lock = new Mutex();
        remove creations;
        if (!SandboxManager::isProcessWideRegistrationAllowed()) {
            sanitizeForCaller();
        }
    }

    #! Returns a copy of the provider that uses the given connection
    /** The copy is made as by copy(); if a connection is given, it is set as by setConnection().  No other code holds
        the copy, so the module's code gives it the connection's logger without the owner check of setLogger(),
        which refuses code that is sandboxed or acts for sandboxed code an object that its sandbox did not create, as
        a copy keeps the provenance of the object that it copies (qoretechnologies/qore#6842)

        Unlike setConnection(), this takes any connection that the calling code holds, as each connection of an app
        gives such providers itself (TypeScriptAppRestConnection::getDataProvider()).  The provider that is copied does
        not change; the owner of the connection decides how the calls of the copy are made

        A copy with a connection made by code that is sandboxed or acts for sandboxed code has the logger of this
        connection, or none if the connection has none.  A copy made by the host's code keeps the logger of the
        provider, if any

        @param conn the connection for the copy, if any

        @return the copy
    */
    TypeScriptActionDataProviderBase copyForConnection(*RestConnection conn) {
        TypeScriptActionDataProviderBase rv = copy();
        if (conn) {
            if (!SandboxManager::isProcessWideRegistrationAllowed()) {
                # copy() gave it the logger of the connection of this provider
                rv.logger = NOTHING;
            }
            rv.setNewConnection(conn);
        }
        return rv;
    }

    #! Removes what is the host's from a copy for a sandboxed caller; see copy()
    /** The logger of the copy is set by the module's code, without the owner check of setLogger(); see
        copyForConnection()
    */
    private:internal sanitizeForCaller() {
        logger = conn ? conn.getLogger() : NOTHING;
        omap = TsaiProcessState::callsForCaller(omap);
        eomap = TsaiProcessState::callsForCaller(eomap);
        dmap = TsaiProcessState::callsForCaller(dmap);
        drmap = TsaiProcessState::callsForCaller(drmap);
        dtmap = TsaiProcessState::callsForCaller(dtmap);
        dvmap = TsaiProcessState::callsForCaller(dvmap);
        foreach string k in (keys declared_functions) {
            declared_functions{k} = TsaiProcessState::callsForCaller(declared_functions{k});
        }
        foreach string k in (keys dtcache) {
            dtcache{k} = TsaiProcessState::typeForCaller(dtcache{k});
        }
        foreach string k in (keys docache) {
            docache{k} = TsaiProcessState::optionsForCaller(docache{k});
        }
    }

    #! Sets the connection
    /** If the provider has no logger, it gets the logger of the connection, if any, with setLogger(); the logger is
        set first, so a refused change leaves the provider unchanged

        The types and options that the provider retrieved with another connection are removed.  A provider has one
        connection at a time: do not change it while calls are running.  Threads that use different connections need a
        provider each, as @ref copyForConnection() returns.  A request that the module makes itself for a running call
        has the login and the address of one connection

        Only the code that owns the provider changes its connection.  Sandboxed code does not own a provider that it got
        from the module or from the host, nor a copy that it makes of one: it uses @ref copyForConnection() to get a
        provider with a connection of its own

        @throw SANDBOX-OBJECT-ACCESS-ERROR the calling code is sandboxed or acts for sandboxed code whose sandbox did
        not create the provider (see @ref Qore::SandboxManager::checkObjectOwnedByCaller()
        "SandboxManager::checkObjectOwnedByCaller()")
        @throw TS-TENANT-ERROR the calling code is a tenant's (TenantActionRunner::isTenantCode()), and the connection
        was not created as its tenant's
    */
    setConnection(RestConnection conn) {
        SandboxManager::checkObjectOwnedByCaller(self, "change the connection of");
        TenantActionRunner::checkGivenConnection(conn);
        if (!logger && (*LoggerInterface clogger = conn.getLogger())) {
            setLogger(clogger);
        }
        checkConnectionOwner(conn);
        changeConnection(conn);
        resetConnectionData();
        connectionSet();
    }

    #! Changes the connection, and removes the clients that were made for the former one
    /** copy() takes all members of the provider at one moment, without \c client_lock, so the order counts: the
        connection is set when the former clients are removed, and a client of the new one after it.  A copy never has
        a connection and a client of another one

        @param conn the new connection
        @param client a client of this connection for the main system's code, if there is one already
    */
    private changeConnection(RestConnection conn, *RestClient client) {
        # released after the lock, as this can close their connections
        *RestConnection former_conn;
        *RestClient former;
        *RestClient former_tenant;
        AutoLock al(client_lock);
        former_conn = self.conn;
        former = remove rest;
        former_tenant = remove tenant_rest;
        remove tenant_rest_domain;
        # a client that is being created for the other connection is not kept; see getKeptRestClient()
        remove creations;
        ++conn_no;
        self.conn = conn;
        if (client) {
            rest = client;
        }
    }

    #! Notes that a tenant's code gives the provider a connection of another class, which does not tell its owner
    private:internal checkConnectionOwner(RestConnection conn) {
        if (!(conn instanceof TypeScriptAppRestConnection) && TenantActionRunner::isTenantCode()) {
            tenant_provider = True;
        }
    }

    #! Returns the connection of a provider, whatever a subclass returns
    private:internal static *RestConnection getCallConnectionInternal(TypeScriptActionDataProviderBase prov) {
        return prov.conn;
    }

    #! Returns @ref True if the source of a call is a provider of a tenant's code
    private:internal static bool isTenantProviderInternal(*object src) {
        if (src instanceof TypeScriptActionAppDataProvider) {
            return TsaiProcessState::Internal.appIsTenantProvider(src);
        }
        return src instanceof TypeScriptActionDataProviderBase
            && cast<TypeScriptActionDataProviderBase>(src).tenant_provider;
    }

    #! Notes that a provider comes from an app provider that a tenant's code gave a connection without an owner
    private:internal static setTenantProviderInternal(TypeScriptActionDataProviderBase prov) {
        prov.tenant_provider = True;
    }

    #! Sets the connection of a provider that the module has just made, which no other code holds
    /** If the provider has no logger, the module's code gives it the logger of the connection, if any, without the
        owner check of setLogger(); see copyForConnection()
    */
    private setNewConnection(RestConnection conn) {
        if (!logger) {
            logger = conn.getLogger();
        }
        checkConnectionOwner(conn);
        changeConnection(conn);
        resetConnectionData();
        connectionSet();
    }

    #! Removes what was retrieved with another connection; subclasses that keep more of it override it
    /** Called when the connection has been changed; see changeConnection() for the clients
    */
    private resetConnectionData() {
        remove dtcache;
        remove docache;
        # the functions of the answers of the other connection
        omap = getDeclaredFunctions("omap", omap);
        eomap = getDeclaredFunctions("eomap", eomap);
        dmap = getDeclaredFunctions("dmap", dmap);
        drmap = getDeclaredFunctions("drmap", drmap);
        dtmap = getDeclaredFunctions("dtmap", dtmap);
        dvmap = getDeclaredFunctions("dvmap", dvmap);
        remove declared_functions;
    }

    #! Returns the functions without those of an answer, which can have replaced a declared one
    private:internal *hash<string, hash<AsyncCallInfo>> getDeclaredFunctions(string name,
            *hash<string, hash<AsyncCallInfo>> calls) {
        foreach string k in (keys calls) {
            if (AnswerFunctionsHelper::isAnswerKey(calls{k}.key)) {
                *hash<AsyncCallInfo> declared = declared_functions{name}{k};
                if (declared && !AnswerFunctionsHelper::isAnswerKey(declared.key)) {
                    calls{k} = declared;
                } else {
                    remove calls{k};
                }
            }
        }
        return calls;
    }

    #! Keeps the declared functions before those of the first answer are added; see resetConnectionData()
    private keepDeclaredFunctions() {
        if (!declared_functions) {
            declared_functions = {
                "omap": omap,
                "eomap": eomap,
                "dmap": dmap,
                "drmap": drmap,
                "dtmap": dtmap,
                "dvmap": dvmap,
            };
        }
    }

    #! Returns the type to its declaration
    private static resetTypeInfo(reference<hash<DynamicTypeInfo>> type_info) {
        remove type_info.resolved_type;
        remove type_info.dtfields;
        remove type_info.dynamic_type_done;
        remove type_info.dtfields_done;
    }

    #! Called after the connection has been set; subclasses that process the connection override it
    private connectionSet() {
    }

    #! Retrieves the current connection
    *RestConnection getConnection() {
        return conn;
    }

    #! Preserves the app connection's authentication and request policies for generic API calls
    /** @return the app-specific synchronous client, or @ref NOTHING when no connection is set

        Creating the client does not connect. Generic calls from child providers must use the same
        app-specific grant checks and signing as calls from the app root.
    */
    private *object getRestClientForGenericCallImpl() {
        checkCallerAccess();
        return conn ? TenantActionRunner::getConnectionClient(conn, False, False, self) : NOTHING;
    }

    #! Returns the logger interface for logging
    /** As for a connection and its clients, code that may not receive the logger itself gets it in a
        \c RestrictedLogger, with which it can log but not change the logger.  The logging of the provider itself is not
        affected.
    */
    *LoggerInterface getLogger() {
        # the immediate caller is read in this method, as the check needs the frame of its caller
        return LoggerWrapper::getLoggerForCaller(logger, SandboxManager::getImmediateCaller());
    }

    #! Returns the logger for the logging of the provider itself, whoever calls it
    private *LoggerInterface getInternalLogger() {
        return logger;
    }

    #! Returns the data provider name
    string getName() {
        return name;
    }

    #! Returns information on supported reference data
    /** @return a hash of supported reference data; keys in the hash returned are supported in calls to
        @ref DataProvider::AbstractDataProvider::getReferenceData()
    */
    *hash<string, bool> getSupportedReferenceData() {
        return map {$1: True}, keys (omap + romap);
    }

    #! Returns information on supported element reference data
    /** @return a hash of supported element reference data: the list options and fields whose elements a function
        gives (\c get_element_allowed_values); keys in the hash returned are supported in calls to
        @ref DataProvider::AbstractDataProvider::getElementReferenceData()
    */
    *hash<string, bool> getSupportedElementReferenceData() {
        return map {$1: True}, keys (eomap + reomap);
    }

    #! Returns information on supported reference data values
    /** @return a hash of supported reference data values; keys in the hash returned are supported in calls to
        @ref DataProvider::AbstractDataProvider::getReferenceDataValue()
    */
    *hash<string, bool> getSupportedReferenceDataValues() {
        return map {$1: True}, keys dvmap;
    }

    #! Drops an app's cached allowed values and other reference data; see TypeScriptDataCache::clearApp()
    /** The cache is shared by every caller of the process, so code that is sandboxed or acts for sandboxed code
        cannot drop it

        @param app the app whose cached values are dropped

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static clearAppCache(string app) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("drop the cached reference data of a TypeScript app");
        TypeScriptActionDataProviderBase::clearAppCacheUnchecked(app);
    }

    #! The unchecked implementation of clearAppCache(), for the module's own code
    private:internal static clearAppCacheUnchecked(string app) {
        cache.clearApp(app);
    }

    auto getAsyncValue(hash<AsyncCallInfo> api, ...) {
        auto rv = getAsyncValueArgs(self, api, argv);
        if (api.type == "api_function" && api.action) {
            TsaiProcessState::Internal.actionSucceeded(api.app, api.action);
        }
        return rv;
    }

    auto getAsyncValueWithCache(hash<AsyncCallInfo> api, *hash<auto> cache_opts, ...) {
        # the options of the connection that the function gets, also if the provider gets another connection meanwhile
        *hash<auto> conn_opts;
        if (argv[0] instanceof hash<DataContextInfo> && argv[0].conn_opts) {
            conn_opts = argv[0].conn_opts;
        } else if (*RestConnection conn = self.conn ?? _thread_conn) {
            conn_opts = conn.getRealOptions() + {
                "url": conn.real_url,
            };
        }
        return getAsyncValueArgs(self, api, argv, cache_opts + {
            "conn_opts": conn_opts,
        }, True);
    }

    static auto getAsyncValueArgs(*LoggerInterface logger = TypeScriptActionInterfacePriv::getLogger(), hash<AsyncCallInfo> api,
            *softlist<auto> args, *hash<auto> cache_opts, *bool use_cache) {
        on_error rethrow $1.err, sprintf("%s (context: %s)", $1.desc, api.label);

        TSAI::debug("TypeScriptActionDataProviderBase::getAsyncValueArgs(): api: %y args: %y cache_opts keys: %y "
            "use_cache: %y _ts_no_io: %y", api.label, TypeScriptProxy::valueNames(args), keys cache_opts,
            use_cache, _ts_no_io);
        # a tenant's call never uses the cache: its entries are shared by all callers
        if (_ts_no_io || (!cache_opts && !use_cache) || TenantActionRunner::isTenantCall(logger)) {
            TSAI::debug("Executing; no cache");
            return TypeScriptActionDataProviderBase::execAsyncValueArgs(logger, api, args);
        }

        string key = TypeScriptActionDataProviderBase::getKey(api.label, cache_opts);

        bool new_entry;
        CacheEntry entry = cache.get(key, \new_entry, api.app);
        if (new_entry) {
            # also when the thread is cancelled: every reader of the entry waits for its value or its error
            on_error defer_thread_cancel(\entry.cancel(), $1);
            TSAI::debug("Executing; cache key: %y", key);
            entry.setValue(TypeScriptActionDataProviderBase::execAsyncValueArgs(logger, api, args));
            TSAI::debug("GOT: %y", TypeScriptProxy::valueNames(entry.getValue()));
        } else {
            TSAI::debug("Using cached value; cache key: %y", key);
        }
        return entry.getValue();
    }

%ifdef DebugStackTrace
    static *list<auto> getStack() {
        *list<auto> stack = get_thread_call_stack();
        splice stack, 0, 2;
        return map $1.type != "new-thread" ? sprintf("%s %s()", get_ex_pos($1), $1.function) : "new-thread", stack;
    }
%endif

    static private string getKey(string label, *hash<auto> cache_opts) {
        string key = label;
        if (cache_opts) {
            key += sprintf("-%s", TypeScriptActionDataProviderBase::getKeyValue(cache_opts));
        }
        return key.toSHA512();
    }

    static string getKeyValue(auto arg) {
        switch (arg.typeCode()) {
            case NT_STRING:
                return sprintf("(%s):%y", arg.fullType(), arg.toSHA512());
            case NT_INT:
            case NT_FLOAT:
            case NT_NUMBER:
            case NT_DATE:
            case NT_BOOLEAN:
                return sprintf("(%s):%y", arg.fullType(), arg.toString().toSHA512());
            case NT_BINARY:
                return sprintf("(%s):%y", arg.fullType(), arg.toSHA512());
            case NT_CALLREF:
            case NT_CLOSURE:
            case NT_OBJECT:
                return sprintf("%s", arg.uniqueHash());
            case NT_LIST:
                return sprintf("[%s]", (foldl $1 + "," + $2, (
                    map TypeScriptActionDataProviderBase::getKeyValue($1), arg
                )));
            case NT_HASH:
                return sprintf("(%s):{%s}", arg.fullType(), (foldl $1 + "," + $2, (
                    map sprintf("%s: %s", $1.key, TypeScriptActionDataProviderBase::getKeyValue($1.value)),
                        arg.pairIterator()
                )));
            case NT_NOTHING:
                return "N";
            case NT_NULL:
                return "n";
        }
        throw "ARG-ERROR", sprintf("Cannot calculate key value for type %y", arg.fullType());
    }

    static auto execAsyncValueArgs(*LoggerInterface logger, hash<AsyncCallInfo> api, *softlist<auto> args) {
        if (_ts_no_io) {
            return;
        }
        date start = now_us();
        on_exit TSAI::debug("perf: %y get async value: %y (args: %y)", api.label, now_us() - start,
            TypeScriptProxy::valueNames(args));
        on_error TSAI::error("%s", TypeScriptActionDataProviderBase::getLoggedException($1, args, api.app));

        # the host's own code, which a sandbox governs but does not restrict, makes the calls of trusted code
        if (!_ts_tenant_calls && TsaiProcessState::Internal.runnerIsHostCaller()) {
            return TsaiProcessState::Internal.runnerDispatchHost(logger, api, args);
        }

        # sandboxed code: the call is made by TenantActionRunner, in the tenant's own program, or refused; this is the
        # module's single path into an app's code for sandboxed code (see TenantActionRunner::dispatch())
        if (!_ts_tenant_calls) {
            if (SandboxManager::isSandboxed()) {
                return TenantActionRunner::dispatch(logger, api, args);
            }
            # trusted code's call for a tenant's connection: the host's resolver decides from the connection, so that
            # a host's trusted threads cannot run a tenant's call in the full runtime
            bool tenant;
            auto rv = TenantActionRunner::dispatchTrusted(logger, api, args, \tenant);
            if (tenant) {
                return rv;
            }
        }

        # a tenant's call: only the functions of the tenant's own program run (TenantActionRunner)
        if (_ts_tenant_calls) {
            # only the runner's own provider, whose class is not public, gives them values: the copies of the call's
            # values.  The module calls a function of a field without values; no other object, no other code of the
            # host and no sandboxed code gives a value or a function (qoretechnologies/qore#9266)
            if (SandboxManager::isSandboxed()
                || (!(logger instanceof TenantRecordProvider) && (args || api.type == "get_records"))) {
                throw "TS-TENANT-ERROR", sprintf("%s: a tenant's call takes no other call", api.label);
            }
            if (*code c = _ts_tenant_calls{api.key}) {
                api.async_call = c;
            } else if (api.type != "get_records") {
                # a get_records() function is returned by the tenant's own search function
                throw "TS-TENANT-ERROR", sprintf("the tenant's program has no function %y", api.key);
            }
            return execAsyncValueDirectUnchecked(logger, api, args, _tenant_call.take_update);
        }

        # the records function that a search returned, and a function of an answer, exist only in this process
        if (api.type == "get_records" || AnswerFunctionsHelper::isAnswerKey(api.key)) {
            return execAsyncValueDirectUnchecked(logger, api, args);
        }

        # check in-process pool first (no IPC overhead)
        if (*JavaScriptInProcessPool ip = TSAI::checkInProcessServer()) {
            return ip.execCall(api, args);
        }

        # handle the call with a remote process
        if (TSAI::checkServer()) {
            # without the arguments: they hold the options of a connection, its secret and tokens among them, and
            # the length of a summary is no protection; the arguments are in the module's debug messages
            TSAI::info("%y: acquiring proxy for %y", api.label, api.key);
            JavaScriptProgramProxy proxy = TsaiProcessState::server.get();
            on_exit TsaiProcessState::server.release(proxy);
            TSAI::info("%y: proxy (%y) acquired for %y", api.label, proxy.getInfo(), api.key);
            return proxy.getAsyncValue(api, args);
        }

        # an event function holds its program until its events are stopped: it runs in a program of its own, as with
        # the in-process pool, so that the other calls of the catalogue do not wait for it (qoretechnologies/qore#10082)
        # the stop of a webhook trigger does not wait for another call of the catalogue, such as the registration of an
        # update: its call has a program of its own, too
        if ((api.type == "event_function" && api.unlimited) || api.type == "webhook_deregister") {
            if (*JavaScriptProgramPool pool = TsaiProcessState::app_pools{api.app}) {
                return TypeScriptActionDataProviderBase::execInOwnProgram(logger, pool, api, args);
            }
            # as in execInOwnProgram()
            TypeScriptActionDataProviderBase::endEventStart();
        }

        return execAsyncValueDirectUnchecked(logger, api, args);
    }

    #! Ends the start of an event function that the calling thread runs: the thread that starts it goes on
    /** Called before this thread waits for a program that another thread can have: the caller of the start can have
        it, and both would wait for each other.  The start does not raise an error of the event function from then on.
        Does nothing in a thread that runs no event function, or whose start has ended
    */
    private:internal static endEventStart() {
        if (*code started = _ts_event_called) {
            started();
        }
    }

    #! Runs an event function or the removal of a webhook in a program of its own, made from the pool of the catalogue
    /** Used without a process server or an in-process pool: the event function holds its program for as long as it
        runs, and in the catalogue's own program it would block every other call of the catalogue
        (qoretechnologies/qore#10082).  The program is made as those of the in-process pool are, with the same
        catalogue, its initialization and its options; an app that the master catalogue loads on demand is loaded into
        it.  Each running event function costs the memory of one program of its catalogue.

        The function that removes a webhook at the service runs in such a program until its call ends, so that it does
        not wait for the calls in the catalogue's program.  If no program can be made for it, the call is made in the
        catalogue's program: the webhook must not be left at the service.

        When the event function ends, also by an error or by a cancellation of the thread, the program is terminated,
        so that no thread waits for it any more, and removed from the program map.

        An event function that such a program does not have, as the pool's initialization does not register its app
        (the app was registered in the catalogue's program by other code), runs in the catalogue's program, without a
        limit; each start of it logs a warning that names the app, as the catalogue's program is held while the event
        function runs.  This is noted for the pool, the load path of the app and the call, so that no program is made
        for it again until the app has another load path.

        @param logger optional logger for post-processing callbacks
        @param pool the pool of the app's catalogue
        @param api the event function, or the function that removes a webhook
        @param args the arguments of the call

        @return the result of the function
    */
    private:internal static auto execInOwnProgram(*LoggerInterface logger, JavaScriptProgramPool pool,
            hash<AsyncCallInfo> api, *softlist<auto> args) {
        # with the load path of the app: a path that is recorded later can give the program the app
        string shared_key = sprintf("%s-%s-%s", TsaiProcessState::Internal.poolUniqueHash(pool),
            TsaiProcessState::app_load_paths{api.app} ?? "", api.key);
        bool shared;
        {
            AutoLock al(event_program_lock);
            shared = shared_event_calls{shared_key} ?? False;
        }
        bool event = api.type == "event_function";
        *hash<auto> own;
        *hash<ExceptionInfo> error;
        if (!shared) {
            try {
                own = TypeScriptActionDataProviderBase::makeOwnProgram(pool, api);
            } catch (hash<ExceptionInfo> ex) {
                if (event || WebhookDelivery::isStop(ex)) {
                    rethrow;
                }
                error = ex;
            }
        }
        if (error) {
            try {
                TSAI::warn("%y: app %y: no program can be made for the removal of a webhook, so it waits for the other "
                    "calls in the catalogue's program: %s", api.label, api.app, TSAI::getExceptionText(error));
            } catch () {
                # the webhook is removed also when the message cannot be logged
            }
            return execAsyncValueDirectUnchecked(logger, api, args);
        }
        if (!own) {
            if (!shared) {
                AutoLock al(event_program_lock);
                shared_event_calls{shared_key} = True;
            }
            try {
                TSAI::warn(event
                    ? "%y: app %y: the programs of the catalogue's pool do not have the event function, so it "
                        "runs in the catalogue's program, which is held while the event function runs: the catalogue's "
                        "other calls wait for it"
                    : "%y: app %y: the programs of the catalogue's pool do not have the function that removes a "
                        "webhook, so it runs in the catalogue's program and waits for the other calls there",
                    api.label, api.app);
            } catch () {
                # the function is called also when the message cannot be logged
            }
            # the catalogue's program can be in use, also by the caller of the start of an event function
            TypeScriptActionDataProviderBase::endEventStart();
            return execAsyncValueDirectUnchecked(logger, api, args);
        }
        JavaScriptProgram pgm = own.pgm;
        on_exit TypeScriptActionDataProviderBase::endEventProgram(pgm);
        @debug {
            # TEST: gives the program to a test (test/on-demand-app-programs.qtest)
            *code hook = event ? test_event_program_hook : NOTHING;
            if (hook) {
                hook(pgm);
            }
        }
        api.async_call = own.call;
        return execAsyncValueDirectUnchecked(logger, api, args);
    }

    #! Makes the program of an event function or of the removal of a webhook; see execInOwnProgram()
    /** @return a hash with the program (\c pgm) and the function in it (\c call), or @ref nothing if the program does
        not have the function; the program is ended then
    */
    private:internal static *hash<auto> makeOwnProgram(JavaScriptProgramPool pool, hash<AsyncCallInfo> api) {
        JavaScriptProgram pgm;
        *hash<string, code> calls;
        {
            PoolCloneModeHelper clone_helper();
            pgm = pool.createProgramForPool();
            calls = PoolCloneModeHelper::getClosures();
        }
        on_error TypeScriptActionDataProviderBase::endEventProgram(pgm);
        if (!calls{api.key}) {
            calls += TypeScriptActionInterfacePriv::loadAppIntoPoolProgram(pool, pgm, api.app);
        }
        if (*code call = calls{api.key}) {
            return {"pgm": pgm, "call": call};
        }
        TypeScriptActionDataProviderBase::endEventProgram(pgm);
    }

    #! Ends the program of an event function: terminates it, so that no thread waits for it, and unmaps it
    private:internal static endEventProgram(JavaScriptProgram pgm) {
        string id = pgm.uniqueHash();
        # also when the thread is cancelled: a program that is not ended keeps the threads that wait for it
        defer_thread_cancel(sub () {
            pgm.terminate();
            TsaiProcessState::Internal.poolUnmapProgram(id);
        });
    }

    #! Sets the code that is called in debug mode with each program that an event function runs in by itself, without
    #! a process server or an in-process pool (for tests)
    /** The hook is called with the program before the event function starts

        @param hook the code to call, or @ref nothing to remove it

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static setTestEventProgramHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the event functions of the TypeScript action interface");
        test_event_program_hook = hook;
    }

    #! Executes the async call directly (no pool/server dispatch)
    /** Called from execAsyncValueArgs() when no pool or server is active, and from
        JavaScriptInProcessPool::execCall() to avoid re-entering the pool check.

        @param logger optional logger for post-processing callbacks
        @param api the async call info
        @param args optional arguments to pass to the call

        @return the result of the call
    */
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the call would run
        in the process-wide program of the app's catalogue; the module makes the calls of sandboxed code in the
        tenant's own program
    */
    static auto execAsyncValueDirect(*LoggerInterface logger, hash<AsyncCallInfo> api, *softlist<auto> args)
            [dom=PROCESS_CONTROL] {
        # the full runtime (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("make a direct call of an app's function");
        return TypeScriptActionDataProviderBase::execAsyncValueDirectUnchecked(logger, api, args);
    }

    #! Tells the module that this process is a \c ts-proxy child process, which its parent replaces
    /** @see isCallLimitReached()

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the setting is
        process-wide
    */
    static setProxyChild() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("declare the process a TypeScript action child process");
        proxy_child = True;
    }

    #! Returns @ref True if a call in this \c ts-proxy child process has reached its time limit
    /** The child tells its parent with its reply, and the parent ends the child: the code of the call can still be
        waiting in the program of its app, and must not go on during a later call

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the setting is
        process-wide
    */
    static bool isCallLimitReached() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("read the state of a TypeScript action child process");
        return call_limit_reached;
    }

    #! Takes the program of a call that has reached its time limit out of use
    /** The code of the call can still be waiting there, and goes on when the program runs again.  A program of an
        in-process pool is terminated, and the pool replaces it; a \c ts-proxy child process is replaced by its
        parent.  In any other process, the program serves every call of its catalogue, and stays in use

        @param js the program of the call

        @return @ref True if the program must not run again
    */
    private:internal static bool retireProgram(JavaScriptProgram js) {
        if (TsaiProcessState::Internal.retirePoolProgram(js)) {
            return True;
        }
        if (proxy_child) {
            call_limit_reached = True;
        }
        return proxy_child;
    }

    #! Runs the callbacks that are ready in a program after a call has ended
    /** An error here is not an error of the call, which has its result or its error already: it comes from work that is
        left in the program.  It is not raised, and one message without its details is logged.  A thread with too little
        stack left for the event loop skips the pass.

        A stop of the program during this pass is raised.  The pass is not made in a program that was stopped before it,
        and it is skipped when another thread has the program: the call keeps its result, which was converted while
        its waiting thread had the program.

        A cancellation of the thread or an interrupt of the caller stays set.

        The pass is not made when the wait for the result was ended by an exception, such as the cancellation of the
        thread: the thread that waits for the service then still has the program, and the pass would wait for it.

        @param js the program of the call
        @param label the label of the call for the log message

        @throw JAVASCRIPT-PROGRAM-ERROR the program was terminated
    */
    private:internal static spinAfterCall(JavaScriptProgram js, string label) {
        try {
            # a best-effort pass: it is skipped when another thread has the program, which runs the loop itself; the
            # call has its result, and must not wait for it (qoretechnologies/qore#10082)
            JavaScriptEntryLimit limit(1);
            js.spinOnce();
        } catch (hash<ExceptionInfo> ex) {
            if (ex.err == "JAVASCRIPT-PROGRAM-BUSY") {
                return;
            }
            if (js.isTerminated()) {
                throw "JAVASCRIPT-PROGRAM-ERROR", "The JavaScriptProgram was terminated and can no longer be used";
            }
            if (ex.err != "STACK-LIMIT-EXCEEDED") {
                try {
                    TSAI::error("%y: ignored an exception raised after the call by work left in the program", label);
                } catch () {
                    # the caller gets the result of the call also when the message cannot be logged; a cancellation stays
                    # set, and is raised where the thread can next be cancelled
                }
            }
        }
    }

    #! Refuses a call that would wait for the code that makes it, before the function is started
    /** For the functions of a catalogue that can change something; one that only reads or converts data is started, as
        it can return a value at once (see throwNestedCall())

        @throw JAVASCRIPT-PROGRAM-ERROR the current thread runs code of the function's program
    */
    private:internal static checkNestedCall(hash<AsyncCallInfo> api) {
        if (api.type =~ /^get_/ || api.type == "search_records" || api.type == "format_event_data"
            # trusted code can make a call that is not registered and has no key
            || regex(api.key ?? "", NestedReadKeys)) {
            return;
        }
        *JavaScriptProgramPool pool = TsaiProcessState::app_pools{api.app};
        # a function of another program, as of an in-process pool, is not the one in the call map
        if (pool && TsaiProcessState::acmap{api.key}.async_call == api.async_call
            && TsaiProcessState::Internal.poolGetProgram(pool).isRunningInThread()) {
            TypeScriptActionDataProviderBase::throwNestedCall(api, "The function was not started");
        }
    }

    #! Returns True if an app's function has called the code that the thread runs, in a program that other calls use
    /** Such code must not wait for another thread that can need the program: that of a catalogue, or one of the
        in-process pool.  The program that an event function has for itself is not one of them
    */
    private:internal static bool isCalledByApp() {
        if (*JavaScriptInProcessPool ip = TsaiProcessState::in_process_server) {
            if (TsaiProcessState::Internal.poolRunsInThread(ip)) {
                return True;
            }
        }
        # most apps have the same pool
        hash<string, bool> checked;
        foreach JavaScriptProgramPool pool in (TsaiProcessState::app_pools.iterator()) {
            string key = TsaiProcessState::Internal.poolUniqueHash(pool);
            if (!checked{key}) {
                checked{key} = True;
                if (TsaiProcessState::Internal.poolGetProgram(pool).isRunningInThread()) {
                    return True;
                }
            }
        }
        return False;
    }

    #! Throws the error of a call that would wait for the code that makes it
    private:internal static throwNestedCall(hash<AsyncCallInfo> api, string state) {
        throw "JAVASCRIPT-PROGRAM-ERROR", sprintf("%s: Cannot wait for a call in code that an app of the same "
            "catalogue has called: the app's code goes on only when that code has returned.  %s.  Make the call after "
            "the code has returned, for example in another thread that gets the data from a queue, or use the process "
            "server or the in-process pool", api.label, state);
    }

    #! The unchecked implementation of execAsyncValueDirect(), for the module's own code
    private:internal static auto execAsyncValueDirectUnchecked(*LoggerInterface logger, hash<AsyncCallInfo> api,
            *softlist<auto> args, *code take_update = NOTHING) {
        if (_ts_no_io) {
            return;
        }
        date start = now_us();
        on_exit TSAI::debug("perf: %y direct async value: %y (args: %y)", api.label, now_us() - start,
            TypeScriptProxy::valueNames(args));
        on_error TSAI::error("%s", TypeScriptActionDataProviderBase::getLoggedException($1, args, api.app));

        checkNestedCall(api);

        # another thread can use the app's program, such as one that waits for an event function in it: each wait of
        # this call to enter the program ends with JAVASCRIPT-PROGRAM-BUSY at the call's time limit
        # (qoretechnologies/qore#10082); for an event function, which runs until it is stopped, only its start
        date entry_end = start + (api.to ?? TsaiProcessState::Internal.getCallTimeout());

        # takes the changed options of a response.  The functions of a record action (_tenant_call.take_update), a
        # search and a block of records give none with a response.  Found here, as _tenant_call is data of this thread,
        # and another one converts the result of a promise
        *code take_response;
        if (take_update && !_tenant_call.take_update && api.type != "get_records" && api.type != "search_records") {
            take_response = take_update;
        }

        auto v;
        # set when the app's function has been called: an end of a wait for the program after it is told apart
        bool called;
        # the error of the call, made while the thread can enter the program; see getCallError()
        *hash<auto> call_err;
        try {
            JavaScriptEntryLimit entry_limit = TypeScriptActionDataProviderBase::getEntryLimit(entry_end);
            # the function is the app's own only for some calls; see guardCall() and guardTableChange() for the others
            TsaiProcessState::spinBeforeCall(api.async_call);
            v = call_function_args(api.async_call, args);
            called = True;
            # tells the start of an event function that it runs, unless it has ended with an error already
            if (api.unlimited && _ts_event_called && (v instanceof JavaScriptPromise
                ? cast<JavaScriptPromise>(v).getState() != V8::Rejected
                : !TypeScriptActionDataProviderBase::isErrorValue(v))) {
                code event_called = _ts_event_called;
                event_called();
            }
            # a result that is not a promise is converted within the call's limit
            if (!(v instanceof JavaScriptPromise)) {
                if (TypeScriptActionDataProviderBase::isErrorValue(v)) {
                    # an error that a function returns without a promise is an error of the app as well
                    call_err = TypeScriptActionDataProviderBase::getCallError("returned an error",
                        TypeScriptActionDataProviderBase::getQueuedError(v.getProgram(), v), take_update);
                } else {
                    TypeScriptActionDataProviderBase::takeResponseUpdate(v, take_response);
                    v = TypeScriptActionDataProviderBase::resultData(v);
                }
            }
        } catch (hash<ExceptionInfo> ex) {
            if (called) {
                if (ex.err == "JAVASCRIPT-PROGRAM-BUSY" && v instanceof JavaScriptObject) {
                    # as for a promise: another thread has the program, and the function can have left code in it
                    TypeScriptActionDataProviderBase::retireProgram(v.getProgram());
                }
                TypeScriptActionDataProviderBase::checkBusyAfterCall(ex, api.label);
            }
            bool had_update = TypeScriptActionDataProviderBase::takeThrownUpdate(\ex, take_update, api, args,
                "error making async JavaScript request");
            if (ex.err == "JAVASCRIPT-EXCEPTION") {
                rethrow ex.err, TypeScriptActionDataProviderBase::getThrownErrorText(ex, had_update),
                    TypeScriptActionDataProviderBase::getThrownErrorArgument(ex.arg);
            }
            rethrow;
        }
        auto rv;
        if (call_err) {
            # nothing of the app's program is read here
        } else if (v instanceof JavaScriptPromise) {
            JavaScriptProgram js = v.getProgram();
            # the promise is settled only when this thread has left the program
            if (js.isRunningInThread()) {
                # nothing waits for the promise: an error of the function is not one of the program
                v.doCatch(sub (auto e) {});
                TypeScriptActionDataProviderBase::throwNestedCall(api, "The function was started, and its result is "
                    "not known");
            }
            # set by the timer of the call's time limit: an app can give an error of its own the same text
            bool limit_reached = False;
            # the program references it weakly: this variable keeps it until the call has ended
            code on_limit = sub () { limit_reached = True; };
            # True when the program has been taken out of use after the call reached its limit
            bool retired = False;
            # True when this thread was stopped while it waited for the call
            bool stopped = False;
            TsaiCallWait call_wait();
            # an unlimited call (an event function) runs until its events are stopped
            if (!api.unlimited) {
                try {
                    JavaScriptEntryLimit entry_limit = TypeScriptActionDataProviderBase::getEntryLimit(entry_end);
                    code run = js.getGlobal().runWithTimeout.toData();
                    int ms = (api.to ?? TsaiProcessState::Internal.getCallTimeout()).durationMilliseconds();
                    TSAI::debug("%y: running Promise with async timeout: %dms", api.label, ms);
                    # a tenant's program is not told about the function: the program ends with its call
                    v = js.isRestricted()
                        ? run(v, ms)
                        : run(v, ms, on_limit);
                } catch (hash<ExceptionInfo> ex) {
                    if (ex.err == "JAVASCRIPT-PROGRAM-BUSY") {
                        # the app's function was called, and its code is left in the program
                        TypeScriptActionDataProviderBase::retireProgram(js);
                    }
                    TypeScriptActionDataProviderBase::checkBusyAfterCall(ex, api.label);
                    bool had_update = TypeScriptActionDataProviderBase::takeThrownUpdate(\ex, take_update, api,
                        args, "error running async JavaScript request");
                    if (ex.err == "JAVASCRIPT-EXCEPTION") {
                        rethrow ex.err, TypeScriptActionDataProviderBase::getThrownErrorText(ex, had_update),
                            TypeScriptActionDataProviderBase::getThrownErrorArgument(ex.arg);
                    }
                    rethrow;
                }
            }
            Queue q();
            # the first result of the callbacks; the thread that waits for the I/O gives it to the caller when its wait
            # has returned and it has left the program, so that the pass after the call finds the program free unless
            # another thread uses it
            *hash<auto> first;
            # the thread that waits for the I/O, once it has started; a callback that runs in another thread, such as
            # one of another call that runs the loop, gives the result at once, as the waiting thread can get the
            # program only much later
            *int waiter;
            # the values and the errors are made here, in the thread that waits for the result while it has the
            # program: the caller does not enter the program again for them, and does not wait for another thread that
            # gets the program next, such as one of an event function (qoretechnologies/qore#10082); an error of a
            # conversion is raised by the caller as it is; the first value wins
            code push_val = sub (string w, auto v) {
                if (first) {
                    return;
                }
                try {
                    if (w != "then" || TypeScriptActionDataProviderBase::isErrorValue(v)) {
                        # a promise that is fulfilled with an error is an error of the app, as if it were rejected;
                        # its result would be lost otherwise, and the call would seem to have succeeded without one;
                        # an error of the app gives its changed options, also one that the promise is fulfilled
                        # with; an error of the module's own callback gives none
                        first = ({
                            "where": w,
                            "call_err": TypeScriptActionDataProviderBase::getCallError(
                                "promise " + (w == "then" ? "fulfilled with an error" : w),
                                TypeScriptActionDataProviderBase::getQueuedError(js, v),
                                w == "exception caught" ? NOTHING : take_update),
                        });
                    } else {
                        # before the conversion, which a limit can end with an error
                        TypeScriptActionDataProviderBase::takeResponseUpdate(v, take_response);
                        first = ({
                            "where": w,
                            "val": TypeScriptActionDataProviderBase::resultData(v),
                        });
                    }
                } catch (hash<ExceptionInfo> ex) {
                    first = ({
                        "where": w,
                        "ex": ex,
                    });
                }
                if (gettid() != waiter) {
                    q.push(first);
                }
            };
            # best-effort non-blocking pump to drain any I/O that is already complete; the actual wait for
            # completion is driven by the background v.wait() call below.  This must not block: spinOnce() does a
            # single non-blocking pass (UV_RUN_NOWAIT) - running the loop to completion here would stall for the
            # upstream keep-alive idle timeout (~15s) when the connection is left open after the response
            # a terminated program (the call was stopped or timed out) is not spun again: it refuses every entry, and
            # the error that ended the wait is the one reported (qoretechnologies/qore#7284)
            # an exception of work that is left in the program does not turn a call that has its result into an error,
            # and a stop of the program does so only during this pass; see spinAfterCall()
            # the thread that waits for the I/O holds the program for as long as it waits: a caller that leaves the wait
            # for the result early must not enter the program, or it would stay until the other thread has left it; nor
            # is a program entered that is taken out of use after the time limit of the call: its code would go on
            on_exit if (!stopped && !retired && !js.isTerminated()) {
                TypeScriptActionDataProviderBase::spinAfterCall(js, api.label);
            }
            # before the pass above: the error of the call has been read from the program, which can be terminated here
            on_exit if (limit_reached) {
                retired = TypeScriptActionDataProviderBase::retireProgram(js);
            }

            try {
                JavaScriptEntryLimit entry_limit = TypeScriptActionDataProviderBase::getEntryLimit(entry_end);
                v = v.then(sub (auto val) {
                    push_val("then", val);
                }, sub (auto e) {
                    push_val("rejected", e);
                }).doCatch(sub (auto e) {
                    push_val("exception caught", e);
                });
                # wait for the IO in the background - this will only complete when the I/O is complete; if the wait
                # fails (the program was terminated: a time limit, or a stop of an event function), no callback runs,
                # and the error is the result, so that the call does not wait forever
                background call_wait.run(sub () {
                    try {
                        # the thread that waits for the result of a call with a time limit waits for the program
                        # within it too; the one of an event function waits for as long as it runs
                        *JavaScriptEntryLimit wait_limit = api.unlimited
                            ? NOTHING
                            : TypeScriptActionDataProviderBase::getEntryLimit(entry_end);
                        waiter = gettid();
                        v.wait();
                    } catch (hash<ExceptionInfo> ex) {
                        # a call that has its result keeps it; the error of the wait is the result only without one
                        if (first) {
                            q.push(first);
                            return;
                        }
                        q.push({
                            "where": "wait",
                            "busy": ex.err == "JAVASCRIPT-PROGRAM-BUSY",
                            "err": {
                                "name": ex.err,
                                "message": ex.desc,
                                "errstr": sprintf("%s: %s", ex.err, ex.desc),
                            },
                        });
                        return;
                    }
                    # the wait has returned when the promise of the callbacks is settled: one of them has run; with no
                    # result, which cannot be, the caller would wait forever
                    q.push(first ?? {
                        "where": "wait",
                        "err": {
                            "name": "JAVASCRIPT-PROGRAM-ERROR",
                            "message": "the promise was settled without a result",
                            "errstr": "JAVASCRIPT-PROGRAM-ERROR: the promise was settled without a result",
                        },
                    });
                });
                {
                    # this thread was cancelled or reached a limit of its sandbox: the other one is not left waiting,
                    # and the program is taken out of use as after a time limit; a tenant's program, and what waits
                    # there, ends with its call
                    on_error {
                        stopped = True;
                        if (!js.isRestricted()) {
                            defer_thread_cancel(sub () {
                                call_wait.stop();
                                TypeScriptActionDataProviderBase::retireProgram(js);
                            });
                        }
                    }
                    TSAI::debug("Waiting for result");
                    # returns the first value when the thread that waits for the I/O has left the program
                    rv = q.get();
                }
                if (rv.ex) {
                    throw rv.ex.err, rv.ex.desc, rv.ex.arg;
                }
                if (rv.busy) {
                    # the call's time limit has ended the wait for the program
                    limit_reached = True;
                    TypeScriptActionDataProviderBase::throwBusyAfterCall(api.label);
                }
                if (rv.call_err) {
                    call_err = rv.call_err;
                } else if (rv."where" == "then" && rv.hasKey("val")) {
                    rv = rv.val;
                } else {
                    # the error of the wait, which is data of the module
                    call_err = TypeScriptActionDataProviderBase::getCallError("promise " + rv."where", rv.err);
                }
            } catch (hash<ExceptionInfo> ex) {
                # also the error of a conversion of the result (rv.ex above)
                bool had_update = TypeScriptActionDataProviderBase::takeThrownUpdate(\ex, take_update, api, args,
                    "error waiting for async JavaScript request");
                if (ex.err == "JAVASCRIPT-PROGRAM-BUSY") {
                    limit_reached = True;
                }
                TypeScriptActionDataProviderBase::checkBusyAfterCall(ex, api.label);
                if (ex.err == "JAVASCRIPT-EXCEPTION") {
                    rethrow ex.err, TypeScriptActionDataProviderBase::getThrownErrorText(ex, had_update),
                        TypeScriptActionDataProviderBase::getThrownErrorArgument(ex.arg);
                }
                rethrow;
            }
        } else {
            rv = v;
        }

        if (call_err) {
            # not the data of the error, which can have the request with its credentials
            TSAI::error("JAVASCRIPT-ASYNC-ERROR: Async JavaScript request returned an error %y (%s): %s", api.label,
                call_err.errloc, TypeScriptActionDataProviderBase::getLoggedText(call_err.text, args, api.app));
            throw "JAVASCRIPT-ASYNC-ERROR", call_err.desc, call_err.arg;
        }

        TSAI::debug("Async result: %y", TypeScriptProxy::valueNames(rv));

        if (api.post_processing) {
            try {
                api.post_processing(logger, api, args, \rv);
                TSAI::debug("Post-processed async result: %y", TypeScriptProxy::valueNames(rv));
            } catch (hash<ExceptionInfo> ex) {
                TSAI::error("Error post processing call result %y: %s", api.label, TSAI::getExceptionText(ex));
                rethrow;
            }
        }

        return rv;
    }

    #! Takes the changed options of an action's response before the response is converted
    /** The time or memory limit can end the call in what follows: while the rest of the response is converted, or in a
        callback that the app left in the program.  Called in the thread that converts the response.

        @param rv the response as the app gave it
        @param take_response takes the options, if the call can give any with a response; it raises no error for them
    */
    private:internal static takeResponseUpdate(auto rv, *code take_response) {
        if (take_response && rv instanceof JavaScriptObject) {
            take_response(rv.connection_update);
        }
    }

    #! Takes the changed options of an exception of JavaScript and logs the exception without its data
    /** The argument of \c JAVASCRIPT-EXCEPTION has all of the thrown value's enumerable properties, such as the request
        of an HTTP client's error with its login: it is raised only with getThrownErrorArgument() and logged only with
        getLoggedException(); the changed options (\c connection_update) are taken out of it first, as
        getThrownErrorArgument() leaves them out

        @param ex the exception; \c connection_update is removed from its argument
        @param take_update takes the options, if the call gives them
        @param api the call
        @param args the call's arguments, for the log
        @param what what failed, for the log

        @return @ref True if the exception had options
    */
    private:internal static bool takeThrownUpdate(reference<hash<ExceptionInfo>> ex, *code take_update,
            hash<AsyncCallInfo> api, *softlist<auto> args, string what) {
        bool had_update = False;
        if (take_update && ex.err == "JAVASCRIPT-EXCEPTION" && ex.arg.typeCode() == NT_HASH
                && ex.arg.hasKey("connection_update")) {
            take_update(remove ex.arg.connection_update);
            had_update = True;
        }
        TSAI::error("%y: %s: %s", api.label, what, had_update
            ? ex.err
            : TypeScriptActionDataProviderBase::getLoggedException(ex, args, api.app));
        return had_update;
    }

    #! Returns the text of an exception of JavaScript to raise: V8 appends the source line, which can have the options
    private:internal static string getThrownErrorText(hash<ExceptionInfo> ex, bool had_update) {
        return had_update ? (ex.desc =~ x/^([^\n]*)/)[0] : ex.desc;
    }

    #! Makes the error of a call; called while the thread can enter the program
    /** The text and the argument of the exception and the logged text are made here, as the parts of the error are read
        from the program: the caller raises them after the wait for the program has ended (qoretechnologies/qore#10082).

        @param errloc where the error was raised
        @param err the error, as processError() takes it
        @param take_update takes the changed options that the app gives with its error: thrown, rejected, returned
        or one that a promise is fulfilled with

        @return a hash with \c errloc, \c desc, \c arg and \c text
    */
    private:internal static hash<auto> getCallError(string errloc, auto err, *code take_update) {
        if (take_update) {
            TypeScriptActionDataProviderBase::takeErrorUpdate(err, take_update);
        }
        string desc;
        hash<auto> arg;
        TypeScriptActionDataProviderBase::processError(\desc, \arg, errloc, err);
        return {
            "errloc": errloc,
            "desc": desc,
            "arg": arg,
            "text": TypeScriptProxy::errorText(err),
        };
    }

    #! Takes the changed options of an app's error, which the argument of the exception does not have
    /** The property is read by itself, as processError() reads the others: one that cannot be read gives none

        @param err the error, as processError() takes it
        @param take_update takes the options
    */
    private:internal static takeErrorUpdate(auto err, code take_update) {
        if (err.typeCode() == NT_HASH && err.hasKey("errstr") && err.hasKey("err")) {
            err = err.err;
        }
        auto update = TypeScriptActionDataProviderBase::getErrorProperty(err, "connection_update");
        if (exists update) {
            take_update(update);
        }
    }

    #! Returns a result or an error of an app's function as data; called while the thread can enter the program
    private:internal static auto resultData(auto v) {
        if (v instanceof JavaScriptObject) {
            return v.toData();
        }
        if (v.typeCode() == NT_LIST && (v[0] instanceof JavaScriptObject)) {
            return TypeScriptActionDataProviderBase::listToData(v);
        }
        return v;
    }

    #! Raises JAVASCRIPT-CALL-BUSY for an end of a wait for the program after the app's function was called
    /** The action can have begun: a repeat can make it twice, unlike after JAVASCRIPT-PROGRAM-BUSY, which a call
        raises before the function is called.  A wait for another program in the app's function itself reaches the
        caller as JAVASCRIPT-EXCEPTION, as an exception of the function.
    */
    private:internal static checkBusyAfterCall(hash<ExceptionInfo> ex, string label) {
        if (ex.err == "JAVASCRIPT-PROGRAM-BUSY") {
            TypeScriptActionDataProviderBase::throwBusyAfterCall(label);
        }
    }

    #! Raises the error of a part of an app's error that cannot be read because another thread has the program
    /** An error that a function returns without a promise is read after the call has left the program: if another
        thread has it until the call's limit, the error would be raised without its text, and changed options would be
        lost without a word.  The caller raises JAVASCRIPT-CALL-BUSY in its place (checkBusyAfterCall()); any other
        error of a part leaves that part out
    */
    private:internal static checkErrorReadBusy(hash<ExceptionInfo> ex) {
        if (ex.err == "JAVASCRIPT-PROGRAM-BUSY") {
            throw ex.err, ex.desc, ex.arg;
        }
    }

    #! Raises JAVASCRIPT-CALL-BUSY; see checkBusyAfterCall()
    private:internal static throwBusyAfterCall(string label) {
        throw "JAVASCRIPT-CALL-BUSY", sprintf("%s: the app's function was called, but another thread used its "
            "program until the call's time limit: the action can have begun, and a repeat can make it again", label);
    }

    #! Returns the limit of the waits of the calling thread to enter a program, which ends at the given time
    /** A time that has passed gives the shortest limit: the next wait ends at once
    */
    private:internal static JavaScriptEntryLimit getEntryLimit(date end) {
        int ms = (end - now_us()).durationMilliseconds();
        return new JavaScriptEntryLimit(ms > 0 ? ms : 1);
    }

    #! Returns a text of an error without the logins of addresses, headers and assignments in it
    /** The user information of an address ends at the last \c "@" of the address, as a password can have each other
        character of an address; the query of an address is removed, as it can hold a key

        @param text the text, which can have several lines, such as a stack
        @param logins the logins of the call; see getLogins()
        @param code the start of the returned text if the text cannot be checked
    */
    private:internal static string getCleanText(*string text, *softlist<string> logins, string code = "") {
        if (!text.val()) {
            return text ?? "";
        }
        if (text.size() * (logins.lsize() + CleanPatterns.size()) > MaxCleanWork) {
            return code + "<the text is too long to be checked for logins>";
        }
        try {
            foreach string login in (logins) {
                # a short login can be a word, or a part of one: only the whole word is removed
                text = login.length() < MinLoginLengthInWord
                    ? regex_subst(text, "(?<![a-zA-Z0-9])\\Q" + replace(login, "\\E", "\\E\\\\E\\Q")
                        + "\\E(?![a-zA-Z0-9])", "<masked>", RE_Global)
                    : replace(text, login, "<masked>");
            }
            foreach hash<auto> i in (CleanPatterns) {
                text = regex_subst(text, i.pattern, i.subst, RE_Global | RE_Caseless);
            }
        } catch (hash<ExceptionInfo> ex) {
            # the text is not given without the check; the error itself still reaches the caller
            return sprintf("%s<the text could not be checked for logins: %s>", code, ex.err);
        }
        return text;
    }

    #! Returns the logins in the options of the connection that an app's function was called with, longest first
    /** An app can write a login anywhere in the text of an error, such as in the path of an address
    */
    private:internal static *list<string> getLogins(*softlist<auto> args, *string app) {
        hash<string, bool> rv = {};
        foreach auto arg in (args) {
            # a hash with a declared type raises an error for a member that it does not have
            if (arg.typeCode() == NT_HASH && arg.hasKey("conn_opts") && arg.conn_opts.typeCode() == NT_HASH) {
                TypeScriptActionDataProviderBase::addLogins(\rv, arg.conn_opts,
                    app ? AppLoginOptions{app.lwr()} : NOTHING);
            }
        }
        return sort_descending(keys rv, int sub (string l, string r) { return l.length() <=> r.length(); });
    }

    #! Returns the text of the error of a call for the log, without the logins in the options of its connection
    private:internal static string getLoggedException(hash<ExceptionInfo> ex, *softlist<auto> args, *string app) {
        return TypeScriptActionDataProviderBase::getLoggedText(TSAI::getExceptionText(ex), args, app, ex.err + ": ");
    }

    #! Returns a text of a call for the log, without the logins in the options of its connection
    /** @param text the text
        @param args the arguments of the call
        @param app the app
        @param code the start of the returned text if the text cannot be checked
    */
    private:internal static string getLoggedText(string text, *softlist<auto> args, *string app,
            string code = "") {
        try {
            return TypeScriptActionDataProviderBase::getCleanText(text,
                TypeScriptActionDataProviderBase::getLogins(args, app), code);
        } catch (hash<ExceptionInfo> ex) {
            # the text is not logged without the check; the caller gets the error itself
            return sprintf("%s<the text could not be checked for logins: %s>", code, ex.err);
        }
    }

    #! Returns the string as it is written in a JSON document, without the quotes around it
    private:internal static string getJsonText(string str) {
        string rv = make_json(str);
        return rv.substr(1, rv.length() - 2);
    }

    #! Adds the logins in the given options, also in options that are hashes, such as the headers of a connection
    private:internal static addLogins(reference<hash<string, bool>> logins, hash<auto> options,
            *hash<auto> names, int depth = 0) {
        foreach hash<auto> i in (options.pairIterator()) {
            if (i.value.typeCode() == NT_HASH && depth < MaxArgumentDepth) {
                TypeScriptActionDataProviderBase::addLogins(\logins, i.value, NOTHING, depth + 1);
                continue;
            }
            if (i.value.typeCode() != NT_STRING) {
                continue;
            }
            softlist<string> values = ();
            if (names{i.key}) {
                # the start of longer addresses
                values = regex_subst(i.value, "/+$", "");
            } else if (*string password = (i.value =~ x/:\/\/[^\/\s:]*:(\S*)@/)[0]) {
                # the password in an address, as it is there and decoded
                values = password;
                try {
                    values += decode_url(password);
                } catch (hash<ExceptionInfo> ex) {
                    TSAI::debug("the password of an address is not encoded: %s", ex.err);
                }
            } else if (regex(i.key, LoginOption) && !regex(i.key, NoLoginOption)) {
                values = i.value;
            }
            # a value with several lines, such as a private key, can be written line by line
            foreach string value in (values) {
                foreach string line in (value.split("\n")) {
                    trim line;
                    if (line.length() >= MinLoginLengthInWord) {
                        values += line;
                    }
                }
            }
            foreach string value in (values) {
                if (value.length() >= MinLoginLength) {
                    logins{value} = True;
                    logins{encode_url(value, True)} = True;
                    logins{encode_uri_request(value)} = True;
                    # as a string in a JSON document, and in one that is a string in another one
                    string json = TypeScriptActionDataProviderBase::getJsonText(value);
                    logins{json} = True;
                    logins{TypeScriptActionDataProviderBase::getJsonText(json)} = True;
                }
            }
        }
    }

    #! Returns the two properties of an app's error that say what a call for creating records did, if it has them
    /** An app that created only a part of the records gives them with its error.  They come from the code of the app:
        they are copied value by value, only the two names below and only plain numbers and strings, and all of them are
        left out if one value is not as described.

        The values are the app's own statement.  Only their types and sizes are checked: the number of the given records
        is not known here, so a place can be greater than it, and a record can be in a list twice, in both lists or in
        none.  A record that is in none of them may exist.

        @param err the properties of the error

        @return a hash with these keys, or @ref nothing "NOTHING"
        - \c created: a list of hashes with \c record (the place of the record in the given ones, from 1; missing if
          the service did not say it) and \c id (the ID as a string or an integer) for each created record
        - \c not_created: a list of the places of the records known not to have been created
    */
    static *hash<auto> getCreationArg(auto err) {
        # a member that a hashdecl does not have cannot be read, so the keys are checked first
        if (err.typeCode() != NT_HASH || !err.hasKey("created") || !err.hasKey("not_created")
            || err.created.typeCode() != NT_LIST || err.not_created.typeCode() != NT_LIST
            || err.created.size() + err.not_created.size() > MaxCreationRecords) {
            return;
        }
        list<hash<auto>> created = ();
        foreach auto entry in (err.created) {
            # an entry can be a hashdecl as well
            auto record = TSAI::getArgValue(entry, "record");
            auto id = TSAI::getArgValue(entry, "id");
            if (entry.typeCode() != NT_HASH
                || (exists record && !TypeScriptActionDataProviderBase::isRecordPlace(record))
                || !(id.typeCode() == NT_INT || (id.typeCode() == NT_STRING && id.length() <= MaxCreationIdSize))) {
                return;
            }
            push created, (exists record ? {"record": record} : {}) + {"id": id};
        }
        list<int> not_created = ();
        foreach auto place in (err.not_created) {
            if (!TypeScriptActionDataProviderBase::isRecordPlace(place)) {
                return;
            }
            push not_created, place;
        }
        return {"created": created, "not_created": not_created};
    }

    private:internal static bool isRecordPlace(auto v) {
        return v.typeCode() == NT_INT && v > 0;
    }

    #! Converts a list of JavaScript objects to data
    /** Those of a restricted program are converted together, so that the program checks the size of all of them
    */
    private:internal static list<auto> listToData(list<auto> l) {
        JavaScriptProgram js = l[0].getProgram();
        return js.isRestricted() ? js.toData(l) : (map $1.toData(), l);
    }

    #! The greatest number of characters of a text of an error that is given on
    const MaxErrorText = 10000;

    #! The greatest number of characters of the name, the code and the status text of an error that are given on
    const MaxErrorName = 200;

    #! The greatest number of values and of levels of the data of an answer that are read for the text of an error
    const MaxErrorDataValues = 1000;
    const MaxErrorDataDepth = 10;

    #! Makes the text and the argument of the exception for an error of an app
    /** Only the properties that are needed are read, each one by itself: the error of a library has the request with
        the login of the connection, and an error can have properties that cannot be read, which must not replace it by
        another one.

        @param desc is set to the text
        @param arg is set to the argument; see getErrorArgument()
        @param errloc where the error was raised
        @param err the error: a @ref V8::JavaScriptObject "JavaScriptObject", or a hash with the keys \c name,
        \c message, \c stack, \c errstr and \c err (the object)
    */
    static processError(reference<string> desc, reference<hash<auto>> arg, *string errloc, auto err) {
        if (err instanceof JavaScriptObject) {
            err = TypeScriptActionDataProviderBase::getErrorValues(err);
        }
        *string name = TypeScriptActionDataProviderBase::getErrorString(err, "name", MaxErrorName);
        *string message = TypeScriptActionDataProviderBase::getErrorString(err, "message");
        *string stack = TypeScriptActionDataProviderBase::getErrorString(err, "stack");
        *string errstr = TypeScriptActionDataProviderBase::getErrorString(err, "errstr");
        if (err.typeCode() == NT_HASH && err.hasKey("errstr") && err.hasKey("err")) {
            err = err.err;
        }
        if (exists stack) {
            stack =~ s/\n+/\n/g;
        }

        *int status = TypeScriptActionDataProviderBase::getErrorStatus(err);
        auto cause = TypeScriptActionDataProviderBase::getErrorProperty(err, "_err");
        if (TypeScriptActionDataProviderBase::hasErrorProperties(cause, ("message", "name", "code"))) {
            *string cause_message = TypeScriptActionDataProviderBase::getErrorString(cause, "message");
            *string cause_name = TypeScriptActionDataProviderBase::getErrorString(cause, "name", MaxErrorName);
            desc = sprintf("Error in async request: %s: %s: ", cause_name,
                TypeScriptActionDataProviderBase::getErrorString(cause, "code", MaxErrorName));
            auto response = TypeScriptActionDataProviderBase::getErrorProperty(cause, "response");
            if (TypeScriptActionDataProviderBase::hasErrorProperties(response, ("status", "statusText"))) {
                desc += sprintf("%s %s: ", TypeScriptActionDataProviderBase::getErrorString(response, "status",
                    MaxErrorName), TypeScriptActionDataProviderBase::getErrorString(response, "statusText",
                    MaxErrorName));
            }
            auto summary = TypeScriptActionDataProviderBase::getErrorProperty(
                TypeScriptActionDataProviderBase::getErrorProperty(response, "data"), "error_summary");
            if (summary.val()) {
                desc += TypeScriptActionDataProviderBase::getErrorDataText(summary) + ": ";
            }
            desc += cause_message;
            if (exists stack) {
                desc += sprintf(" detail: %s", stack);
            }
            arg = TypeScriptActionDataProviderBase::getErrorArgument(name ?? cause_name, message ?? cause_message,
                status ?? TypeScriptActionDataProviderBase::getErrorStatus(cause), err);
            return;
        }
        arg = TypeScriptActionDataProviderBase::getErrorArgument(name, message, status, err);
        auto response = TypeScriptActionDataProviderBase::getErrorProperty(err, "response");
        if (TypeScriptActionDataProviderBase::hasErrorProperties(response, ("status", "statusText", "headers",
            "data"))) {
            string data = TypeScriptActionDataProviderBase::getErrorDataText(
                TypeScriptActionDataProviderBase::getErrorProperty(response, "data"));
            if (errstr.val()) {
                desc = sprintf("Error in async request: %s: %s", errstr, data);
            } else {
                desc = sprintf("Error in async request: %d %s: %s",
                    TypeScriptActionDataProviderBase::getErrorProperty(response, "status"),
                    TypeScriptActionDataProviderBase::getErrorString(response, "statusText", MaxErrorName), data);
            }
            if (exists stack) {
                desc += sprintf(" detail: %s", stack);
            }
            return;
        }
        desc = "Error in async request";
        if (exists errloc) {
            desc += sprintf(" (%s)", errloc);
        }
        if (exists stack) {
            desc += sprintf(" detail: %s", stack);
        } else if (exists errstr) {
            desc += sprintf(" detail: %s", errstr);
        } else if (exists name) {
            desc += sprintf(" %s", name);
        }
    }

    #! Returns True if a value of an app is an error of JavaScript
    /** A value is an error by its kind, as the engine made it (@ref V8::JavaScriptObject::isNativeError()
        "JavaScriptObject::isNativeError()"): an \c Error, of any subclass and of any realm, also with an empty
        message; a plain object with the properties \c name, \c message and \c stack is data.  No property is read
        and no code of the app runs, so the app's code cannot change the answer.

        @param v the value
    */
    private:internal static bool isErrorValue(auto v) {
        return v instanceof JavaScriptObject && v.isNativeError();
    }

    #! Returns the parts of an error of an app for processError()
    /** A property that cannot be read must not replace the error by another one, see getErrorValues()
    */
    private:internal static hash<auto> getQueuedError(JavaScriptProgram js, auto v) {
        # the parts of an error are read one by one, can have the same text and are copied for the error that is
        # raised: together they are in the program's limit
        if (js.isRestricted()) {
            js.setConversionLimit(js.getConversionLimit() / 8 ?: 1);
        }
        return TypeScriptActionDataProviderBase::getErrorValues(v);
    }

    #! Returns what processError() needs of a thrown value; raises an exception for a property only if another thread
    #! has the program (checkErrorReadBusy())
    private:internal static hash<auto> getErrorValues(auto v) {
        hash<auto!> rv = {
            "name": TypeScriptActionDataProviderBase::getErrorString(v, "name", MaxErrorName),
            "message": TypeScriptActionDataProviderBase::getErrorString(v, "message"),
            "stack": TypeScriptActionDataProviderBase::getErrorString(v, "stack"),
            "errstr": NOTHING,
            "err": v,
        };
        if (v.typeCode() == NT_STRING || v.typeCode() == NT_INT || v.typeCode() == NT_FLOAT) {
            # a thrown text: an exception of Qore that passes through JavaScript is one as well
            rv.message = rv.errstr = TypeScriptActionDataProviderBase::cutErrorText(v.toString());
        } else if (exists rv.message || exists rv.stack) {
            try {
                rv.errstr = TypeScriptActionDataProviderBase::cutErrorText(v.toString());
            } catch (hash<ExceptionInfo> ex) {
                TypeScriptActionDataProviderBase::checkErrorReadBusy(ex);
                # the error has no text of its own
            }
        }
        return rv;
    }

    #! Returns the argument of the exception for an error that a function throws before it returns a promise
    /** @param err the properties of the error
    */
    private:internal static *hash<auto> getThrownErrorArgument(auto err) {
        auto cause = TypeScriptActionDataProviderBase::getErrorProperty(err, "_err");
        hash<auto> rv = TypeScriptActionDataProviderBase::getErrorArgument(
            TypeScriptActionDataProviderBase::getErrorString(err, "name", MaxErrorName),
            TypeScriptActionDataProviderBase::getErrorString(err, "message"),
            TypeScriptActionDataProviderBase::getErrorStatus(err)
                ?? TypeScriptActionDataProviderBase::getErrorStatus(cause), err);
        return rv ?: NOTHING;
    }

    #! Returns the part of an exception's argument that a process of the server sends to the main process
    /** Both processes call it: only the values described in getErrorArgument() are given, each one in its form

        @param err the code of the exception; only that of an error of an app has more than the created records
        @param arg the argument of the exception

        @return the checked argument, or @ref nothing "NOTHING" if nothing is left
    */
    static *hash<auto> getSentErrorArg(auto err, auto arg) {
        if (err !== "JAVASCRIPT-ASYNC-ERROR" && err !== "JAVASCRIPT-EXCEPTION") {
            return TypeScriptActionDataProviderBase::getCreationArg(arg);
        }
        hash<auto> rv = TypeScriptActionDataProviderBase::getErrorArgument(
            TypeScriptActionDataProviderBase::getErrorString(arg, "name", MaxErrorName),
            TypeScriptActionDataProviderBase::getErrorString(arg, "message"),
            TypeScriptActionDataProviderBase::getErrorStatus(arg), arg);
        return rv ?: NOTHING;
    }

    #! Returns the argument of the exception for an error; it has only values that were checked
    /** @param name the class of the error
        @param message the error's own message, for callers that report it to the user (qoretechnologies/qore#8493)
        @param status the HTTP status
        @param err the error

        @return a hash with these keys, each one only if the error has it in that form
        - \c name: the class of the error
        - \c message: its message
        - \c status: the HTTP status as an integer
        - \c err: the code that the app gave to its error
        - \c option: the name of the connection option that the app refuses
        - \c created, \c not_created: see getCreationArg()
    */
    private:internal static hash<auto> getErrorArgument(*string name, *string message, *int status, auto err) {
        hash<auto!> rv = (message.val() ? (exists name ? {"name": name} : {}) + {"message": message} : {})
            + (exists status ? {"status": status} : {});
        # a value in another form is left out and not cut: it can be a text that has a login
        *string code = TypeScriptActionDataProviderBase::getErrorString(err, "err");
        if (code.size() <= MaxErrorName && code =~ /^[A-Z][A-Z0-9]*([-_][A-Z0-9]+)+\z/) {
            rv.err = code;
        }
        *string option = TypeScriptActionDataProviderBase::getErrorString(err, "option");
        if (option.size() <= MaxErrorName && option =~ /^[A-Za-z_][A-Za-z0-9_]*\z/) {
            rv.option = option;
        }
        try {
            rv += TypeScriptActionDataProviderBase::getCreationArg(
                map {$1: TypeScriptActionDataProviderBase::getCreationList(err, $1)}, ("created", "not_created"));
        } catch (hash<ExceptionInfo> ex) {
            TypeScriptActionDataProviderBase::checkErrorReadBusy(ex);
            # a list that is not plain data is left out
        }
        return rv;
    }

    #! Returns one of the lists of getCreationArg() as plain data
    private:internal static auto getCreationList(auto err, string key) {
        auto v = TypeScriptActionDataProviderBase::getErrorProperty(err, key);
        if (v.typeCode() == NT_LIST && v.size() <= MaxCreationRecords) {
            int left = MaxCreationRecords * 4;
            return TypeScriptActionDataProviderBase::getPlainData(v, \left, MaxErrorDataDepth - 2);
        }
    }

    #! Returns the HTTP status of an error, if it has one
    /** The status is \c status of the error or of its \c response, or \c statusCode, which the shared client of the
        apps sets (\c withRequestStatus() in \c ts/src/global/helpers/poll-report.ts); only an integer from 100 to 599
        counts
    */
    private:internal static *int getErrorStatus(auto err) {
        foreach auto v in (err, TypeScriptActionDataProviderBase::getErrorProperty(err, "response")) {
            foreach string key in (("status", "statusCode")) {
                auto status = TypeScriptActionDataProviderBase::getErrorProperty(v, key);
                if (status.typeCode() == NT_INT && status >= 100 && status <= 599) {
                    return status;
                }
            }
        }
    }

    #! Returns a property of an error as a text that is not longer than the limit; nothing for another type
    private:internal static *string getErrorString(auto err, string key, int max = MaxErrorText) {
        auto v = TypeScriptActionDataProviderBase::getErrorProperty(err, key);
        return TypeScriptActionDataProviderBase::cutErrorText(v.typeCode() == NT_INT ? v.toString() : v, max);
    }

    #! Returns a text that is not longer than the limit; nothing for another type
    private:internal static *string cutErrorText(auto v, int max = MaxErrorText) {
        if (v.typeCode() != NT_STRING) {
            return;
        }
        return v.length() > max ? v.substr(0, max - 3) + "..." : v;
    }

    #! Returns the text of the data of an answer
    private:internal static string getErrorDataText(auto v) {
        try {
            int left = MaxErrorDataValues;
            return TypeScriptActionDataProviderBase::cutErrorText(
                sprintf("%y", TypeScriptActionDataProviderBase::getPlainData(v, \left)));
        } catch (hash<ExceptionInfo> ex) {
            TypeScriptActionDataProviderBase::checkErrorReadBusy(ex);
            return "<data that cannot be read>";
        }
    }

    #! Returns a copy of plain data: texts, numbers, dates, lists, and objects without a class
    /** The data of an answer can be an object of the library, such as a stream, that leads to the request with its
        login, and that may have no end: such an object is never read, a text stands in its place.

        @param v the value
        @param left the number of values that can still be read; what follows them is left out
        @param depth the level of the value

        @throw JAVASCRIPT-EXCEPTION a property cannot be read
    */
    private:internal static auto getPlainData(auto v, reference<int> left, int depth = 0) {
        if (--left < 0 || depth > MaxErrorDataDepth) {
            return "...";
        }
        switch (v.typeCode()) {
            case NT_STRING:
                return TypeScriptActionDataProviderBase::cutErrorText(v);

            case NT_INT:
            case NT_BOOLEAN:
            case NT_FLOAT:
            case NT_NUMBER:
            case NT_DATE:
            case NT_NOTHING:
            case NT_NULL:
                return v;

            case NT_LIST: {
                list<auto!> rv = ();
                foreach auto e in (v) {
                    push rv, TypeScriptActionDataProviderBase::getPlainData(e, \left, depth + 1);
                    if (left < 0) {
                        break;
                    }
                }
                return rv;
            }
        }
        bool plain = v.typeCode() == NT_HASH;
        if (v instanceof JavaScriptObject) {
            auto cls = v.getProperty("constructor");
            plain = !exists cls || (cls instanceof JavaScriptObject && cls.getProperty("name") === "Object");
        }
        if (!plain) {
            return "<data that is not text>";
        }
        hash<auto!> rv = {};
        foreach string key in (v.typeCode() == NT_HASH ? keys v : v.getPropertyList()) {
            rv{key} = TypeScriptActionDataProviderBase::getPlainData(v.typeCode() == NT_HASH ? v{key}
                : v.getProperty(key), \left, depth + 1);
            if (left < 0) {
                break;
            }
        }
        return rv;
    }

    #! Returns True if the error has all properties, and they are listed when its data is read
    private:internal static bool hasErrorProperties(auto err, softlist<string> names) {
        hash<string, bool> listed;
        if (err.typeCode() == NT_HASH) {
            listed = map {$1: True}, keys err;
        } else if (err instanceof JavaScriptObject) {
            try {
                listed = map {$1: True}, err.getPropertyList();
            } catch (hash<ExceptionInfo> ex) {
                TypeScriptActionDataProviderBase::checkErrorReadBusy(ex);
                return False;
            }
        }
        foreach string name in (names) {
            if (!listed{name}) {
                return False;
            }
        }
        return True;
    }

    #! Returns a property of an error; nothing if the error does not have it, or if it cannot be read
    private:internal static auto getErrorProperty(auto err, string key) {
        if (err.typeCode() == NT_HASH) {
            # a member that a hashdecl does not have cannot be read
            return err.hasKey(key) ? err{key} : NOTHING;
        }
        if (err instanceof JavaScriptObject) {
            try {
                return err.getProperty(key);
            } catch (hash<ExceptionInfo> ex) {
                TypeScriptActionDataProviderBase::checkErrorReadBusy(ex);
                # the other properties are given
            }
        }
    }

    static auto stripNonSerializableData(auto v) {
        switch (v.typeCode()) {
            case NT_HASH:
                v = map {$1.key: TypeScriptActionEventDataProviderBase::stripNonSerializableData($1.value)},
                    v.pairIterator();
                break;

            case NT_LIST:
                v = map TypeScriptActionEventDataProviderBase::stripNonSerializableData($1), v;
                break;

            case NT_STRING:
            case NT_INT:
            case NT_BOOLEAN:
            case NT_FLOAT:
            case NT_NUMBER:
            case NT_DATE:
            case NT_BINARY:
            case NT_NOTHING:
            case NT_NULL:
                break;

            case NT_OBJECT:
                if (v instanceof JavaScriptObject) {
                    return v.toData();
                }
                # fall down to next case

            default:
                remove v;
                break;
        }
        return v;
    }

    #! Returns call context info
    /** The directory of a dynamic app is a host path: it is not given to code that is sandboxed or acts for sandboxed
        code, whose calls run in the tenant's own program (qoretechnologies/qore#7185)
    */
    *hash<DataContextInfo> getCallContextInfo(*hash<auto> action_opts) {
        *RestConnection conn = self.conn ?? _thread_conn;
        *string dynamic_path = SandboxManager::isProcessWideRegistrationAllowed()
            ? TsaiProcessState::Internal.getDynamicAppPath(conn ? conn.getAppName() : app)
            : NOTHING;
        if (conn) {
            return <DataContextInfo>{
                "conn_name": conn.name,
                "conn_opts": conn.getRealOptions() + {
                    "url": conn.real_url,
                },
                "opts": action_opts,
                "dynamic_path": dynamic_path,
            };
        } else if (action_opts || dynamic_path) {
            return <DataContextInfo>{
                "opts": action_opts,
                "dynamic_path": dynamic_path,
            };
        }
    }

    #! Returns the call context info of a call that is made with the given connection
    /** The provider can get another connection during the call; see getCallContextInfo()
    */
    private *hash<DataContextInfo> getConnectionContextInfo(RestConnection conn, *hash<auto> action_opts) {
        *hash<DataContextInfo> rv = getCallContextInfo(action_opts);
        if (rv.conn_opts) {
            rv.conn_name = conn.name;
            rv.conn_opts = conn.getRealOptions() + {
                "url": conn.real_url,
            };
        }
        return rv;
    }

    #! Returns a data type for the given base type and request / option data
    /** A sandboxed caller gets copies of the types of the options (qoretechnologies/qore#7185)
    */
    *hash<string, hash<ActionOptionInfo>> getActionOptionsWithOptions(hash<auto> options) {
        return TsaiProcessState::optionsForCaller(getActionOptionsWithOptionsCached(options));
    }

    #! Returns a data type for the given base type and request / option data, with the types of the cache
    private *hash<string, hash<ActionOptionInfo>> getActionOptionsWithOptionsCached(hash<auto> options) {
        *hash<auto> slice = dmap{keys options};
        if (!slice) {
            TSAI::debug("getActionOptionsWithOptions() options: %y dmap: %y no data in slice",
                TypeScriptProxy::valueNames(options), keys dmap);
            return;
        }
        # a tenant's call is made on the direct path, and its result is not kept with those of other calls
        bool tenant = TenantActionRunner::isTenantCall(self);
        # cache key (opt[|opt...]=val[|val])
        string ckey = getCacheKey(keys slice, options);
        if (docache.hasKey(ckey) && (!tenant || TenantActionRunner::canUseKeptAnswer(self))) {
            return docache{ckey};
        }

        *hash<string, hash<ActionOptionInfo>> rv;
        if (tenant || TSAI::checkInProcessServer()) {
            # in-process pool uses the same path as direct execution
            TSAI::debug("getActionOptionsWithOptions() in-process pool exec options: %y slice: %y",
                TypeScriptProxy::valueNames(options),
                keys slice);
            rv = getActionOptionsWithOptionsIntern({
                "app": app,
                "action": action,
            }, slice, options, tenant);
        } else if (TSAI::checkServer()) {
            TSAI::debug("Starting proxy for app %y action %y: plain dynamic type with args: %y", app, action,
                TypeScriptProxy::valueNames(options));
            JavaScriptProgramProxy proxy = TsaiProcessState::server.get();
            on_exit TsaiProcessState::server.release(proxy);
            TSAI::debug("Proxy started for app %y action %y: plain dynamic type with args", app, action);
            rv = proxy.getDynamicOptions(app, action, conn.name, conn.getRealOptions(), options);
        } else {
            TSAI::debug("getActionOptionsWithOptions() exec options: %y slice: %y",
                TypeScriptProxy::valueNames(options), keys slice);
            rv = getActionOptionsWithOptionsIntern({
                "app": app,
                "action": action,
            }, slice, options);
        }
        return !tenant
            ? docache{ckey} = rv
            : rv;
    }

    #! Returns a key to the dependent type cache for the request type
    private static string getCacheKey(list<string> skeys, hash<auto> req) {
        string ckey;
        foreach string key in (skeys) {
            if (exists ckey) {
                ckey += "|";
            }
            ckey += getKeyValue(req{key});
        }
        return (foldl $1 + "|" + $2, skeys) + "=" + ckey;
    }

    #! Returns a data type for the given base type and request / option data
    private AbstractDataProviderType getDynamicDataType(string cmd, AbstractDataProviderType rt, hash<auto> req) {
        *hash<auto> slice = dmap{keys req};
        if (!slice) {
            return rt;
        }
        # a tenant's call is made on the direct path, and its result is not kept with those of other calls
        bool tenant = TenantActionRunner::isTenantCall(self);
        # cache key (opt[|opt...]=val[|val])
        string ckey = getCacheKey(keys slice, req);
        if (dtcache{ckey} && (!tenant || TenantActionRunner::canUseKeptAnswer(self))) {
            return dtcache{ckey};
        }

        *HashDataType type;
        if (tenant || TSAI::checkInProcessServer()) {
            # in-process pool uses the same path as direct execution; a sandboxed caller's calls are dispatched to the
            # tenant runner (TenantActionRunner::dispatch())
            type = getDynamicOptionTypeIntern(rt, slice, req);
        } else if (TSAI::checkServer()) {
            TSAI::debug("Starting proxy for app %y action %y: dynamic type with args: %y", app, action,
                TypeScriptProxy::valueNames(req));
            JavaScriptProgramProxy proxy = TsaiProcessState::server.get();
            on_exit TsaiProcessState::server.release(proxy);
            TSAI::debug("Proxy started for app %y action %y: dynamic type with args", app, action);
            type = proxy.getDynamicType(cmd, app, action, conn.name, conn.getRealOptions(), req);
        } else {
            type = getDynamicOptionTypeIntern(rt, slice, req);
        }
        AbstractDataProviderType rv = type ?? rt;
        return !_ts_no_io && !tenant
            ? dtcache{ckey} = rv
            : rv;
    }

    private *HashDataType getDynamicOptionTypeIntern(AbstractDataProviderType rt, hash<auto> slice, hash<auto> req) {
        *hash<DataContextInfo> cinfo = getCallContextInfo(req);
        HashDataType type;
        foreach hash<auto> i in (slice.pairIterator()) {
            auto val = req{i.key};
            debug("Retrieving options dependent on option %y, value %y for data provider %y type %y", i.key,
                TypeScriptProxy::valueNames(val), getName(), type);
            auto res = getAsyncValueWithCache(i.value, req, cinfo);
            if (!exists res) {
                continue;
            }
            if (res.typeCode() != NT_HASH) {
                throw "DATA-PROVIDER-DYNAMIC-TYPE-ERROR", sprintf("JavaScript 'get_dependent_options()' function "
                    "returned type %y; expecting \"hash\"", res.fullType());
            }
            if (!type) {
                type = cast<HashDataType>(rt.copy());
                # checkFieldDependencies() marks the fields that others depend on: not those of the action's own type
                type.setFields(map {$1.key: $1.value.copy()}, type.getFields().pairIterator());
            }
            keepDeclaredFunctions();
            AnswerFunctionsHelper afh();
            map type.addField(TypeScriptActionInterface::getField("dynamic-type", $1.key, $1.value, self, True)),
                res.pairIterator();
            TypeScriptActionInterface::checkFieldDependencies(type);
        }
        return type;
    }

    private *hash<string, hash<ActionOptionInfo>> getActionOptionsWithOptionsIntern(hash<auto> action,
            hash<auto> slice, hash<auto> options, *bool tenant) {
        DataProviderDataContextHelper dch(options);
        *hash<DataContextInfo> cinfo = getCallContextInfo(options);
        *hash<string, hash<ActionOptionInfo>> rv;
        foreach hash<auto> i in (slice.pairIterator()) {
            auto val = options{i.key};
            info("Retrieving options dependent on option %y = %y for dynamic options for data provider %y",
                i.key, TypeScriptProxy::valueNames(val), getName());
            auto res = getAsyncValueWithCache(i.value, options, cinfo);
            if (!exists res) {
                continue;
            }
            if (res.typeCode() != NT_HASH) {
                throw "DATA-PROVIDER-DYNAMIC-TYPE-ERROR", sprintf("JavaScript 'get_dependent_options()' function "
                    "returned type %y; expecting \"hash\"", res.fullType());
            }
            info("Got %y = %y", i.key, TypeScriptProxy::valueNames(res));
            keepDeclaredFunctions();
            AnswerFunctionsHelper afh();
            foreach hash<auto> j in (res.pairIterator()) {
                TsaiProcessState::Internal.getOptionAllowedValuesFunction(\action, self, j.key, \j.value);
                TsaiProcessState::Internal.getOptionElementAllowedValuesFunction(\action, self, j.key, \j.value);
                TsaiProcessState::Internal.getOptionDefaultValueFunction(\action, self, j.key, \j.value);
                # an option of strings only is a hash<string, string> in the result of a tenant's call
                hash<auto!> wide_opt = j.value;
                rv{j.key} = TypeScriptActionInterface::getOptionInfo("option", tenant ? wide_opt : j.value, self,
                    True);
                if (j.value.ref_data) {
                    rv{j.key}.allowed_values = getReferenceDataSafe(j.value.ref_data, options);
                }
                if (j.value.element_ref_data) {
                    rv{j.key}.element_allowed_values = getElementReferenceDataSafe(j.value.element_ref_data, options);
                }
                if (j.value.default_ref_data) {
                    rv{j.key}.default_value = getReferenceDataValueSafe(j.value.default_ref_data, options);
                }
            }
        }
        return rv;
    }

    #! Returns action options corresponding to the given option data
    /** @param action the action whose option definitions are resolved
        @param options sample option data that can be used to determine the final type

        @return action options according to the available option data

        @note This API is meant to provide information about options that can depend on option data
    */
    private *hash<string, hash<ActionOptionInfo>> tryGetActionOptionsWithOptionsImpl(
            hash<DataProviderActionInfo> action, *hash<auto> options) {
        #TSAI::debug("TypeScriptActionDataProviderBase::tryGetActionOptionsWithOptionsImpl() options: %y dmap: %y",
        #    options, keys dmap);
        if (dmap && options.typeCode() == NT_HASH) {
            action.options += getActionOptionsWithOptions(options);
        }
        return AbstractDataProvider::tryGetActionOptionsWithOptionsImpl(action, options);
    }

    #! Returns reference data of the given kind if available
    /** @param type the unique type name of the reference data
        @param action_opts an optional hash of action options when called when working with an app action

        @return a list of allowed values for this data
    */
    private *list<hash<AllowedValueInfo>> getReferenceDataImpl(string type, *hash<auto> action_opts) {
        return getReferenceDataIntern(omap, romap, type, action_opts);
    }

    #! Returns element reference data of the given kind if available
    /** @param type the unique type name of the reference data
        @param action_opts an optional hash of action options when called when working with an app action

        @return a list of allowed element values for this data
    */
    private *list<hash<AllowedValueInfo>> getElementReferenceDataImpl(string type, *hash<auto> action_opts) {
        return getReferenceDataIntern(eomap, reomap, type, action_opts, "element ");
    }

    #! Returns allowed value data of the given kind if available
    private *list<hash<AllowedValueInfo>> getReferenceDataIntern(*hash<string, hash<AsyncCallInfo>> omap,
            *hash<string, hash<RestGetAllowedValuesInfo>> reomap, string type, *hash<auto> action_opts,
            *string rtype) {
        if (((*hash<auto> deps = depmap{type})
            && (action_opts{keys deps}.size() != deps.size()))) {
            debug("TypeScriptActionDataProviderBase::getReferenceDataIntern() type: %y deps not satisfied: %y opts "
                "provided: %y", type, keys deps, keys action_opts{keys deps});
            return;
        }

        debug("TypeScriptActionDataProviderBase::getReferenceDataIntern() type: %y omap: %y romap: %y (%y %s %s)",
            type, keys omap, keys romap, self.className(), getName(), self.uniqueHash());

        if (*hash<AsyncCallInfo> ref_api = omap{type}) {
            *hash<DataContextInfo> arg = getCallContextInfo(action_opts);
            debug("Retrieving %sreference data with JS for data provider %y type %y arg: %y (deps: %y)", rtype,
                getName(), type, TypeScriptProxy::valueNames(arg), TypeScriptProxy::valueNames(depmap));
            *softlist<auto> l = getAsyncValueWithCache(ref_api, action_opts, arg);
            debug("Got %sreference data for data provider %y type %y: %y", rtype, getName(), type,
                TypeScriptProxy::valueNames(l));
            if (!l) {
                return ();
            }
            if (l[0] instanceof JavaScriptObject) {
                l = TypeScriptActionDataProviderBase::listToData(l);
            }
            if (l[0].typeCode() != NT_HASH) {
                return map <AllowedValueInfo>{
                    "display_name": $1.toString(),
                    "short_desc": $1.toString(),
                    "desc": $1.toString(),
                    "value": $1,
                }, l;
            }
            # ensure "desc" is set
            foreach hash<auto> h in (\l) {
                if (!h.desc.val()) {
                    h.desc = h.short_desc.val() ? h.short_desc : (h.display_name ?? h.value.toString());
                }
            }
            on_error rethrow $1.err, sprintf("%s (l: %y)", $1.desc, TypeScriptProxy::valueNames(l));
            return map cast<hash<AllowedValueInfo>>($1), l;
        } else if (*hash<RestGetAllowedValuesInfo> ref_rest = romap{type}) {
            checkCallerAccess();
            # a request with another address than that of the connection is made with a client of its own, as the
            # client of the provider is shared by concurrent calls and by calls without the option
            bool own_client = hasConnectionUpdate(action_opts);
            # the client, the key of the cache and the texts of errors are for the same connection, also if the provider
            # gets another one meanwhile
            *RestConnection conn = self.conn;
            *RestClient client;
            if (!own_client) {
                client = getKeptRestClient(\conn);
            }
            string path = ref_rest.path;
            if (action_opts) {
                map path = replace(path, "{" + $1.key + "}", $1.value), action_opts.pairIterator(),
                    $1.value.typeCode() == NT_STRING;
            }

            hash<auto> resp;
            # the values are read with the credentials of the connection: they are cached per connection, and never
            # for a sandboxed caller or a tenant's call, as the cache is shared by every caller
            # (qoretechnologies/qore#7185)
            if (_ts_no_io || _ts_tenant_calls || SandboxManager::isSandboxed()
                || !SandboxManager::isProcessWideRegistrationAllowed() || TenantActionRunner::isTenantCall(self)) {
                hash<auto> info;
                debug("Retrieving %sreference data with REST for data provider %y type %y: %s %s", rtype, getName(),
                    type, ref_rest.method, ref_rest.path);
                if (own_client) {
                    client = getUpdatedRestClient(conn, action_opts);
                }
                on_error rethrow $1.err, sprintf("%s: info: %y", $1.desc, {
                    "request-uri": TypeScriptAppRestConnection::scrubRequestUri(conn, info."request-uri"),
                    "response-uri": TypeScriptAppRestConnection::scrubRequestUri(conn, info."response-uri"),
                });
                resp = client.doRequest(ref_rest.method, path, ref_rest.body, \info, NOTHING, ref_rest.headers);
            } else {
                # the request is a part of the key, as the options of two actions can have the same name and different
                # requests; the app is one, as the lists are dropped for each app
                string key = TypeScriptActionDataProviderBase::getKey("rest-" + type, {
                    "app": app,
                    "request": (ref_rest.method, ref_rest.path, ref_rest.body, ref_rest.headers),
                    "opts": action_opts,
                    "conn": conn ? conn.getRealOptions() + {"url": conn.real_url, "name": conn.name} : NOTHING,
                });

                bool new_entry;
                CacheEntry entry = cache.get(key, \new_entry, app);
                if (new_entry) {
                    on_error defer_thread_cancel(\entry.cancel(), $1);

                    hash<auto> info;
                    debug("Retrieving %sreference data with REST for data provider %y type %y: %s %s", rtype,
                        getName(), type, ref_rest.method, ref_rest.path);
                    if (own_client) {
                        client = getUpdatedRestClient(conn, action_opts);
                    }
                    on_error rethrow $1.err, sprintf("%s: info: %y", $1.desc, {
                        "request-uri": TypeScriptAppRestConnection::scrubRequestUri(conn, info."request-uri"),
                        "response-uri": TypeScriptAppRestConnection::scrubRequestUri(conn, info."response-uri"),
                    });
                    entry.setValue(client.doRequest(ref_rest.method, path, ref_rest.body, \info, NOTHING,
                        ref_rest.headers));
                }
                resp = entry.getValue();
            }

            debug("Got %sreference data with REST for data provider %y type %y: %y", rtype, getName(), type,
                TypeScriptProxy::valueNames(resp));
            *softlist<hash<AllowedValueInfo>> rv = getAllowedValues(resp, ref_rest.values.split(".")) ?? ();
            if (rv && ref_rest.display_names.val()) {
                getAttributes("display_name", type, resp, ref_rest.display_names.split("."), \rv);
            }
            if (rv && ref_rest.descriptions.val()) {
                getAttributes("desc", type, resp, ref_rest.descriptions.split("."), \rv);
            }
            if (rv && ref_rest.short_descs.val()) {
                getAttributes("short_desc", type, resp, ref_rest.short_descs.split("."), \rv);
            }
            debug("Got %sreference data with REST for data provider %y type %y allowed values: %y", rtype, getName(),
                type, TypeScriptProxy::valueNames(rv));
            return rv;
        }
    }

    #! Returns a reference data value of the given kind if available
    /** @param type the unique type name of the reference data
        @param action_opts an optional hash of action options when called when working with an app action

        @return the value of the reference data
    */
    private auto getReferenceDataValueImpl(string type, *hash<auto> action_opts) {
        if (((*hash<auto> deps = depmap{type})
            && (action_opts{keys deps}.size() != deps.size()))) {
            return;
        }

        if (*hash<AsyncCallInfo> ref_api = dvmap{type}) {
            *hash<DataContextInfo> arg = getCallContextInfo(action_opts);
            debug("Retrieving a reference data value with JS for data provider %y type %y arg: %y (deps: %y)",
                getName(), type, TypeScriptProxy::valueNames(arg), TypeScriptProxy::valueNames(depmap));
            auto rv = getAsyncValueWithCache(ref_api, action_opts, arg);
            debug("Reference data value for data provider %y type %y: %y", getName(), type,
                TypeScriptProxy::valueNames(rv));
            if (rv.typeCode() == NT_LIST && (rv[0] instanceof JavaScriptObject)) {
                rv = TypeScriptActionDataProviderBase::listToData(rv);
            }
            return rv;
        }
    }

    #! Returns allowed values info from the given location in a hash
    static private *softlist<hash<AllowedValueInfo>> getAllowedValues(auto v, list<string> kl) {
        string k = shift kl;
        auto v0 = v{k};
        if (!exists v0) {
            return;
        }
        if (!kl) {
            return map cast<hash<AllowedValueInfo>>({
                "display_name": $1,
                "value": $1,
            }), v0;
        }
        return foldl $1 + $2, (map TypeScriptActionDataProviderBase::getAllowedValues($1, kl), v0);
    }

    #! Adds attributes to allowed values
    private getAttributes(string attr, string type, auto v, list<string> attrl, reference<list<hash<AllowedValueInfo>>> rv) {
        if (*list<string> l = getAttributeIntern(attr, type, v, attrl)) {
            if (l.size() != rv.size()) {
                throw "REST-ALLOWED-VALUES-ERROR", sprintf("Data provider %y type %y returned %d %s%s "
                    "for %d value%s", getName(), type, l.size(), attr, l.size() == 1 ? "" : "s",
                    rv.size(), rv.size() == 1 ? "" : "s");
            }

            # check for duplicates
            bool dup;
            {
                hash<string, bool> m;
                foreach string attrstr in (l) {
                    if (m{attrstr}) {
                        dup = True;
                        break;
                    }
                    m{attrstr} = True;
                }
            }
            foreach hash<AllowedValueInfo> info in (\rv) {
                info{attr} = dup
                    ? sprintf("%s-%s", l[$#], info.value)
                    : l[$#];
            }
        }
    }

    #! Adds display names to allowed values
    private *list<string> getAttributeIntern(string attr, string type, auto v, list<string> attrl) {
        string k = shift attrl;
        auto v0 = v{k};
        if (!exists v0) {
            return;
        }
        if (!attrl) {
            list<string> rv;
            foreach auto attrstr in (v0) {
                if (!attrstr.strp()) {
                    throw "REST-ALLOWED-VALUES-ERROR", sprintf("Data provider %y type %y %s has type %y (%y) that "
                        "cannot be converted to a string", getName(), type, attr, attrstr.fullType(), attrstr);
                }
                rv += attrstr.toString();
            }
            return rv;
        }
        return foldl $1 + $2, (map TypeScriptActionDataProviderBase::getAttributeIntern(attr, type, $1, attrl), v0);
    }

    #! Run a type callback with the same connection context for the request and its individual options
    private auto callDynamicType(hash<AsyncCallInfo> api, *hash<auto> opts) {
        *RestConnection conn = self.conn ?? _thread_conn;
        hash<auto!> cinfo = {"opts": opts};
        if (conn) {
            cinfo.conn_opts = conn.getRealOptions() + {"url": conn.real_url};
        }
        # The connection name goes to the callback but is not part of the cache key.
        return getAsyncValueArgs(self, api, conn ? cinfo + {"conn_name": conn.name} : cinfo, cinfo, True);
    }

    #! Processes a dynamic type and executes any dynamic type function to extend the type, if defined
    private *DataProvider::AbstractDataProviderType getDynamicTypeIntern(string dtype,
            reference<hash<DynamicTypeInfo>> type_info, *hash<auto> opts = TSAI::getDataContext(),
            *hash<string, hash<AsyncCallInfo>> dtmap) {
        on_error LoggerWrapper::error("Error acquiring dynamic %s type: %s", dtype, TSAI::getExceptionText($1));
        *AbstractDataProviderType type = type_info.resolved_type ?? type_info.type;
        if (type_info.get_dynamic_type && !type_info.dynamic_type_done) {
            auto res = callDynamicType(type_info.get_dynamic_type, opts);
            if (res) {
                keepDeclaredFunctions();
                AnswerFunctionsHelper afh();
                AbstractDataProviderType t = TypeScriptActionInterface::getType("get_dynamic_" + dtype + "_type", res,
                    NOTHING, NOTHING, self);
                if (!(t instanceof HashDataType)) {
                    throw "DYNAMIC-TYPE-ERROR", sprintf("Dynamic %s type for @%s/%s is type %y; expecting \"hash\"",
                        dtype, app, action, t.getName());
                }
                if (!type) {
                    type = t;
                } else if (*hash<string, AbstractDataField> fields = t.getFields()) {
                    if (!(type instanceof HashDataType)) {
                        throw "DYNAMIC-TYPE-ERROR", sprintf("Cannot add dynamic type for @%s/%s to existing %s "
                            "type %y; must be a hash to extend", app, action, dtype, type.getName());
                    }
                    # do not modify the original type
                    type = type.copyWithFields(type.getFields() + fields);
                }
                type_info.resolved_type = type;
            }
            type_info.dynamic_type_done = True;
        }
        bool err;
        if (!type_info.dtfields_done && dtmap) {
            # track if any options were skipped due to unsatisfied dependencies
            bool skipped;
            foreach hash<auto> i in (dtmap.pairIterator()) {
                debug("Retrieving dynamic %s type for option %y for data provider %y", dtype, i.key, getName());

                # check for dependencies
                if (type && (*hash<string, AbstractDataField> fields = type.getFields())
                    && fields{i.key} && (*softlist<string> deps = fields{i.key}.getAttributes().depends_on)
                    && opts{deps}.size() != deps.size()) {
                    debug("Skipping dynamic %s type for option %y for data provider %y; deps %y not satisfied (%y)",
                        dtype, i.key, getName(), deps, keys opts{deps});
                    skipped = True;
                    continue;
                }

                try {
                    auto res = callDynamicType(i.value, opts);
                    if (!res) {
                        continue;
                    }

                    keepDeclaredFunctions();
                    AnswerFunctionsHelper afh();
                    AbstractDataProviderType t = TypeScriptActionInterface::getType(dtype + " option " + i.key, res,
                        NOTHING, NOTHING, self);
                    debug("getDynamicTypeIntern() dtmap %y: got type %y fields: %y", i.key, t.getName(),
                        keys t.getFields());
                    TypeScriptDataField field({
                        "name": i.key,
                        "type": t,
                    });
                    type_info.dtfields{i.key} = field;
                } catch (hash<ExceptionInfo> ex) {
                    LoggerWrapper::error("Error acquiring dynamic %s type for option %y: %s", dtype, i.key,
                        TSAI::getExceptionText(ex));
                    err = True;
                }
            }
            if (!err && !skipped) {
                type_info.dtfields_done = True;
            }
        }
        if (type_info.dtfields) {
            if (!type) {
                type = new HashDataType(AutoHashType, dtype[0].upr() + dtype[1..] + "Type");
            } else {
                type = type.copy();
            }
            map type.addOrReplaceField($1), type_info.dtfields.iterator();
            type_info.resolved_type = type;
            debug("Added / replaced dynamic fields: %y", keys type_info.dtfields);
        }
        debug("getDynamicTypeIntern() returning type: %y fields: %y dtfields: %y dtfields_done: %y",
            type ? type.getName() : "n/a",
            type ? keys type.getFields() : NOTHING,
            keys type_info.dtfields, type_info.dtfields_done);
        return type;
    }

    #! Refuses a restricted caller a request of an app that it may not use
    /** For the requests that the module makes itself with the connection, without a function of the app; the calls of
        the app's functions are checked in TenantActionRunner::dispatch()

        @throw APP-SANDBOX-ACCESS-DENIED the caller is restricted and may not use the app
    */
    private:internal checkCallerAccess() {
        if (SandboxManager::isRestricted()) {
            TsaiProcessState::Internal.checkAppAccess(access_app);
        }
    }

    #! See checkCallerAccess(); for the other data providers of the module
    private:internal static checkCallerAccessInternal(TypeScriptActionDataProviderBase prov) {
        prov.checkCallerAccess();
    }

    #! Check and assign REST client
    /** @param action_opts the options of the action; not used here: the client is shared by the calls of the provider
        (see getKeptRestClient()), and always has the address of the connection (see getUpdatedRestClient())
    */
    private checkRestClient(*hash<auto> action_opts) {
        checkCallerAccess();
        # no client is kept for the main system's code in a provider that a tenant's code made
        if (!tenant_provider) {
            *RestConnection conn;
            getKeptRestClient(\conn);
        }
    }

    #! Returns the client for the requests of the calling code that need no client of their own
    /** A client has the rules under which it was made, so it is kept only for the code that made it: for the main
        system's code, or for the tenant whose code calls.  If the main system's code uses a provider that a tenant's
        code made, each request asks whose the connection is

        The client can log in when it is created.  Only calls of the same code wait for it and share it; if it cannot
        be created, each of them tries itself.  Calls of different code create their clients at the same time, so each
        of them can log in.  If the provider gets another connection meanwhile, the client is not used, and one for the
        new connection is created

        Restricted code whose sandbox has no isolation domain is not known to be the same as any other: each of its
        calls gets a client of its own, which is not kept

        @param client_conn set to the connection that the client is for: the provider can get another one at any time
    */
    private:internal RestClient getKeptRestClient(reference<*RestConnection> client_conn) {
        *string domain;
        if (TenantActionRunner::isTenantCode()) {
            domain = (new V8::SandboxCapture()).getIsolationDomain() ?? "";
        }
        string key = exists domain ? "tenant:" + domain : "host";
        while (True) {
            *RestConnection conn;
            *KeptClientCreation creation;
            *AutoReadLock user;
            {
                AutoLock al(client_lock);
                conn = self.conn;
                client_conn = conn;
                if (!exists domain) {
                    if (rest && !tenant_provider) {
                        return rest;
                    }
                } else if (domain.val() && tenant_rest && tenant_rest_domain == domain) {
                    return tenant_rest;
                }
                if (exists domain ? domain.val() : !tenant_provider) {
                    creation = getCreation(key);
                    user = new AutoReadLock(creation.users);
                }
            }
            # also if the creation of a client in this thread leads to another call of the provider
            if (!creation || creation.m.lockOwner()) {
                return newRestClient(conn);
            }
            AutoLock al(creation.m);
            # the provider can have got another connection while this call waited: there is no login for the former one
            if (!isCurrent(creation)) {
                continue;
            }
            if (!creation.client) {
                RestClient client = newRestClient(conn);
                if (!keepRestClient(creation, key, domain, client)) {
                    continue;
                }
            }
            return creation.client;
        }
    }

    #! Returns the creation of a caller's client; the calling thread holds \c client_lock
    /** The ones that no call uses any more are removed first: their calls failed or were stopped.  So their
        number does not grow with the callers.  The caller marks its use with \c users before it releases \c client_lock
    */
    private:internal KeptClientCreation getCreation(string key) {
        if (!creations{key}) {
            creations = map {$1.key: $1.value}, creations.pairIterator(), $1.value.users.numReaders() > 0;
            creations{key} = new KeptClientCreation(conn_no);
        }
        return creations{key};
    }

    #! Returns @ref True if the provider still has the connection that a client was created for
    private:internal bool isCurrent(KeptClientCreation creation) {
        AutoLock al(client_lock);
        return creation.conn_no == conn_no;
    }

    #! Keeps a new client, unless the provider has another connection now
    /** @return @ref False if the client is for a former connection
    */
    private:internal bool keepRestClient(KeptClientCreation creation, string key, *string domain, RestClient client) {
        # released after the lock, as this can close its connection
        *RestClient former;
        AutoLock al(client_lock);
        if (creation.conn_no != conn_no) {
            return False;
        }
        creation.client = client;
        if (exists domain) {
            # in this order, as copy() reads the members without the lock: a client is never there with the domain of
            # another tenant
            former = remove tenant_rest;
            tenant_rest_domain = domain;
            tenant_rest = client;
        } else {
            former = rest;
            rest = client;
        }
        if (creations{key} == creation) {
            remove creations{key};
        }
        return True;
    }

    #! Returns a new client of a connection for requests that the module makes itself
    private:internal RestClient newRestClient(*RestConnection conn) {
        return cast<RestClient>(TenantActionRunner::getConnectionClient(conn, False, True, self));
    }

    #! Returns @ref True if the app's \c connection_update_option can give a request with these options another address
    /** The function of the app gets the options of a connection of the app, so a request with another REST connection
        always goes to the address of that connection

        @param action_opts the options of the action, or the request of the action, which can be any value
    */
    private bool hasConnectionUpdate(auto action_opts) {
        return conn && action_opts.typeCode() == NT_HASH
            && (*hash<auto> cuo = TsaiProcessState::getConnectionUpdateOptions(conn.getAppName()))
            && exists action_opts{cuo.option};
    }

    #! Returns a new client of a connection with the address that the options of an action select
    private:internal RestClient getUpdatedRestClient(RestConnection conn, hash<auto> action_opts) {
        # code that may not run the app's code is refused before the login of the connection is renewed
        if (!TsaiProcessState::Internal.runnerIsHostCaller()) {
            TenantActionRunner::checkDispatchAccess();
        }
        RestClient rv = newRestClient(conn);
        # it can have logged in
        TenantClientScope client_scope();
        on_exit delete client_scope;
        checkUpdateRestOptions(rv, action_opts, conn);
        return rv;
    }

    #! Gives a client the address that the app's \c connection_update_option function returns for the options
    /** @param rest the client; it must not be shared, as the address holds for the requests with these options only
        @param action_opts the options of the action
        @param conn the connection of the client
    */
    private checkUpdateRestOptions(RestClient rest, hash<auto> action_opts, RestConnection conn) {
        if ((*hash<auto> cuo = TsaiProcessState::getConnectionUpdateOptions(conn.getAppName()))
            && (exists (auto v = action_opts{cuo.option}))) {
            *hash<DataContextInfo> arg = getConnectionContextInfo(conn, action_opts);
            debug("Retrieving connection update data with JS for data provider %y option: %s = %y arg: %y",
                getName(), cuo.option, TypeScriptProxy::valueNames(v), TypeScriptProxy::valueNames(arg));
            *string new_url = getAsyncValue(cuo."code", arg);
            debug("Connection update data with JS for data provider %y new URL: %y", getName(), exists new_url);
            if (exists new_url) {
                string url = rest.getURL();
                if (url != new_url) {
                    debug("Connection update data with JS for data provider %y new URL: %y", getName(), exists new_url);
                    rest.setURL(new_url);
                }
            }
        }
    }
}
}

namespace Priv {
hashdecl DynamicTypeInfo {
    *hash<AsyncCallInfo> get_dynamic_type;
    bool dynamic_type_done;
    *hash<string, AbstractDataField> dtfields;
    bool dtfields_done;
    #! The declared type
    *AbstractDataProviderType type;
    #! The type with what the type functions returned
    *AbstractDataProviderType resolved_type;
}

#! Runs the code that waits for the promise of a call in a thread of its own, which the thread of the call can stop
class TsaiCallWait {
    private:internal {
        Mutex m();
        #! The waiting thread, from its start to its end: its number can be given to another thread afterwards
        *int tid;
        bool stopped = False;
    }

    #! Runs the code, which gives the result or the error of the wait to the thread of the call
    run(code wait) {
        {
            AutoLock al(m);
            if (stopped) {
                return;
            }
            tid = gettid();
        }
        on_exit defer_thread_cancel(\end());
        wait();
    }

    #! Ends the wait: the thread is cancelled, also in a call that it makes
    stop() {
        AutoLock al(m);
        stopped = True;
        if (exists tid) {
            cancel_thread(tid);
        }
    }

    private:internal end() {
        AutoLock al(m);
        remove tid;
    }
}

thread_local *bool _ts_no_io;

#! the functions of a tenant's program, by call key, while TenantActionRunner runs a record action for the tenant
/** Every call of the provider code is made with the tenant's own function; module-internal
*/
thread_local *hash<string, code> _ts_tenant_calls;

#! Called once when the event function of an event provider has been called, in the thread of its run; module-internal
/** See TypeScriptActionEventDataProvider::startEventThread()
*/
thread_local *code _ts_event_called;

#! In the thread of an event function until it has ended: called with the in-process pool in which the thread waits for
#! a program, with the lock of the pool held; returns True if the event function has been stopped
thread_local *code _ts_event_stopped;

class NoIoHelper {
    private {
        *bool old_no_io;
    }

    constructor() {
        old_no_io = _ts_no_io;
        _ts_no_io = True;
    }

    destructor() {
        _ts_no_io = old_no_io;
    }
}
}
