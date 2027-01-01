# -*- mode: qore; indent-tabs-mode: nil -*-

/*  TenantActionRunner.qc Copyright (C) 2026 Qore Technologies s.r.o.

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
#! Feature constant: TenantActionRunner refuses any value of a tenant's call that is not plain data
/** Every entry of @ref TypeScriptActionInterface::TenantActionRunner "TenantActionRunner" (\c exec(),
    \c startEvents(), \c dispatch() and \c dispatchTrusted()) refuses an object, a closure, a call reference, or a
    reference or weak reference held by a hash or a list, in the arguments, the context, the options or the checkpoint
    of a tenant's call, at the top level or nested in hashes and lists, with \c TS-TENANT-ERROR (args: \c path and
    \c type), and uses only a copy of these values, made when the call enters; see
    @ref TypeScriptActionInterface::TenantActionRunner "TenantActionRunner" (the plain-data rule)
    (qoretechnologies/qore#9266)

    @since v8 module 2.2
*/
public const HAS_TENANT_PLAIN_DATA_ARGS = True;

#! The context of a call of a TypeScript action for a tenant (qoretechnologies/qore#6845)
/** Only plain data: the caller's own resolved connection options, never a Program, a connection or a provider object
*/
public hashdecl TsTenantContext {
    #! the tenant: the isolation key of the call (for Qorus, the isolation domain of the tenant group); required
    /** Programs, caches and limits are never shared between different tenants
    */
    string tenant;

    #! the name of the tenant's connection, for errors and audit only
    *string connection;

    #! the connection's resolved options, credentials included, after the caller's own access checks
    *hash<auto> conn_opts;

    #! the action's options
    *hash<auto> opts;

    #! the app's dynamic path, if any
    *string dynamic_path;

    #! the time limit of the call; capped by the runner's maximum (see TenantActionRunner::setTenantLimits())
    /** Without \c timeout_source it replaces the action's own limit, and the time to build the tenant's program does
        not count.  An integer is a number of milliseconds
    */
    *timeout timeout;

    #! where the caller has \c timeout from: \c "workspace" (a limit of the workspace) or \c "enclosing" (the time that
    #! is left to the code that makes the call)
    /** With a source, the shortest limit applies: \c timeout, the action's own limit (for a single poll the one in
        TsTenantPollOptions) or the runner's maximum; and the time counts from the start of the call, so that the time
        to build the tenant's program is included.  A source is given only with \c timeout.  Event sources have no time
        limit and do not use it; see @ref tenant_time_limits

        @since TypeScriptActionInterface 1.5.1
    */
    *string timeout_source;
}

#! The time limit of a call (see TenantActionRunner::getTimeLimit())
hashdecl TsTimeLimit {
    #! the limit in milliseconds: the shortest of those that apply; the one that an error names
    int ms;

    #! whose limit it is: \c "caller", \c "app", \c "poll" or \c "module"
    string binding;

    #! the source of the caller's limit, if it has one and is the one that applies
    *string source;

    #! the end of the call, if its time counts from its start; not set if it counts from the start of the program's code
    *date end;

    #! the time in milliseconds that the program's code has if \c end is not set; at most \c ms
    int run_ms;
}

#! What the calls, the single polls and the event sources of a tenant hold, and which calls wait
/** A change replaces the whole value with one assignment (see TenantActionRunner::grantLocked())
*/
hashdecl TsTenantPlaces {
    #! the number of places that are taken: by calls, polls and event sources
    int running = 0;

    #! how many of the places event sources hold that have started: these do not become free by themselves
    int sources = 0;

    #! the number of programs per app that are taken
    hash<string, int> programs = {};

    #! how many of the programs of an app event sources hold that have started
    hash<string, int> source_programs = {};

    #! the waiting calls, in the order in which they came
    list<TenantPlace> queue = ();
}

#! A place that the calling thread holds (see TenantActionRunner::getHeldPlaces())
hashdecl TsHeldPlace {
    string tenant;

    #! the app whose program the thread holds too, if it has one already
    *string app;

    #! if the place and the program are those of an event source that is counted as one (see TsTenantPlaces::sources)
    bool source = False;
}

#! What a call finds when it asks for its place (see TenantActionRunner::enterPlace())
hashdecl TsPlaceEntry {
    #! the limits of the tenants
    hash<TsTenantLimits> lim;

    #! the time limit of the call
    hash<TsTimeLimit> limit;

    #! when the call asked
    date entered;

    #! the number of shutdowns of the runner then
    int seen;

    #! if the call waits
    bool waits = False;
}

#! The values of a call that are counted together for its limits (see TenantActionRunner::plainCopy())
hashdecl TsPlainCount {
    #! the greatest size in bytes, or 0 for no limit
    int max_bytes;

    #! the number of values
    int values = 0;

    #! the size of the values in bytes
    int bytes = 0;
}

#! The limits of the calls of tenants (see TenantActionRunner::setTenantLimits())
public hashdecl TsTenantLimits {
    #! the maximum number of calls that a tenant can run at a time
    /** A call over the limit waits for a free place; see @ref tenant_waiting_calls

        Whoever raises it raises \c max_unfetched_polls with it, as a single poll that was just started counts there
        until a thread waits for it
    */
    int max_concurrent = 4;

    #! the heap cap of a tenant's program, in bytes
    /** The values that a call gives the program have the same limit of their own; all the values of a call count
        together (see @ref tenant_plain_data "the plain-data rule")

        The data that a call or an event source returns has the same limit of its own: that of one conversion, of the
        records that a call collects, and of the events that wait for a poll (see
        @ref V8::JavaScriptProgram::setConversionLimit() "JavaScriptProgram::setConversionLimit()")
    */
    int heap_limit = 256 * 1024 * 1024;

    #! the maximum number of programs that a tenant has for an app at a time: one for each of its running calls and
    #! event sources, as a program serves one call and is then discarded
    /** A call over the limit waits for a free program; see @ref tenant_waiting_calls
    */
    int max_programs = 2;

    #! the longest time that a call waits for a free place and a free program
    /** An integer is a number of milliseconds.  A call never waits longer than its own time limit; see
        @ref tenant_waiting_calls.  A call that waits already keeps the value that it began with

        @since TypeScriptActionInterface 1.6
    */
    timeout max_wait = 30s;

    #! the maximum number of calls of a tenant that wait at the same time
    /** A tenant never has more than half of \c max_waiting_calls_total, rounded up

        @since TypeScriptActionInterface 1.6
    */
    int max_waiting_calls = 16;

    #! the maximum number of calls of all tenants that wait at the same time, at least 2; if not set, the number of
    #! CPUs that the process can use, but at least 2
    /** The CPU quota of a container is not taken into account: a host that runs in a container with a CPU quota sets
        this limit itself.

        Each waiting call holds its thread.  The limit does not guarantee a free thread for the requests of a server, as
        a running call holds its thread too: the server's own limit of requests per tenant does that.  The module also
        does not see the size of a server's thread pool: a host whose pool is smaller than the default sets this limit
        to match it.

        With the limit 2, as with 2 CPUs, a tenant has one waiting call: while a call for one app waits, a call for
        another app that finds no room is refused at once

        @since TypeScriptActionInterface 1.6
    */
    *int max_waiting_calls_total;

    #! the maximum time limit of a call
    /** An integer is a number of milliseconds (\c 30 is 30 milliseconds; \c 30s is 30 seconds)

        It is also the longest time of a single request of an app's code, including one that the code makes while its
        program is built, for no call, and of the request that the module makes for tenant code that runs in no call
        and uses an action with a REST schema
    */
    timeout max_timeout = 30m;

    #! the maximum number of records that a record action reads or writes in a call
    int max_records = 10000;

    #! the maximum number of event sources that a tenant runs at a time
    int max_event_sources = 4;

    #! the maximum number of events that an event source queues until they are polled
    /** On overflow the source is stopped and the next poll raises \c TS-TENANT-LIMIT: events are never dropped.  Also
        the largest number of events that a single poll can ask for (TsTenantPollOptions::max_events)
    */
    int max_queued_events = 1000;

    #! the maximum number of single polls of a tenant whose result nobody has fetched or waits for
    /** A result that nobody fetches is dropped after the maximum time limit of a call (\c max_timeout); until then it
        counts, also if the code that started the poll was interrupted after the poll had ended.  A poll that was
        stopped does not count (see TenantActionRunner::stopEvents())
    */
    int max_unfetched_polls = 20;

    #! the greatest size of the body of one request of an app, in bytes
    /** The bytes that are sent count: a file that an app sends as base64 text has a third more.  A larger body is refused
        while the app's code collects it, before anything is sent, with \c TS-TENANT-LIMIT if the app does not handle the
        error; the same body can never be sent with this limit.  The call can go on with other requests.  A refusal is
        logged as a warning, once for a call.

        A change needs no restart: it applies at the latest from the next call on.  A greater limit applies to an event
        source from its next start on: until then, a body over the earlier limit is refused with the error
        \c JAVASCRIPT-PROGRAM-ERROR

        @since TypeScriptActionInterface 1.5.2
    */
    int max_request_body = 64 * 1024 * 1024;

    #! the greatest size of all request bodies that the calls of a tenant hold at a time, in bytes
    /** A body counts from its first byte that the app gives until the answer to the request has arrived, also if the
        call has ended meanwhile.  Without room, a request is refused at once with \c TS-TENANT-LIMIT, if the app does
        not handle the error; nothing waits, and a later try can work.  Not less than \c max_request_body

        The memory that a body uses is a multiple of its size, as it is copied on its way to the server.  The body of a
        request that the app's code never ends counts until the program's garbage collector finds it, which has no fixed
        time, or until the call or the event source ends.  Up to 1 MiB of a request that an app's code prepares while it
        is loaded counts from the next time that the program asks for room

        A change needs no restart: it applies to the next request; what is held already stays

        @since TypeScriptActionInterface 1.5.2
    */
    int max_request_bodies = 128 * 1024 * 1024;

    #! the greatest size of the request bodies that the calls of all tenants of the process hold at a time, in bytes
    /** As \c max_request_bodies.  The first MiB of each tenant does not count here, so that the large bodies of others
        never refuse a small request.  The limit is per process: each server process counts for itself, so that a server
        with several processes can hold as many times this size.  Not less than \c max_request_bodies

        The process needs more memory than this size, as the program and the host have copies of a body that is sent.
        Measured with Node.js 24 and four bodies of 64 MiB, and rounded up: at the peak about 3.3 times the size of the
        bodies (0.9 GiB for the default of 256 MiB), and about 5.7 times (1.5 GiB) if the apps read the bodies from
        files.  Smaller bodies, and a body that is given in parts, needed up to 4.8 times their size, and a single body
        from a file 6 times.  This is no upper limit: other versions and other apps can need more

        A change needs no restart: it applies to the next request; what is held already stays

        @since TypeScriptActionInterface 1.5.2
    */
    int max_process_request_bodies = 256 * 1024 * 1024;
}

#! The options of a single poll of a trigger (see TenantActionRunner::startPoll())
/** @since TypeScriptActionInterface 1.2
*/
public hashdecl TsTenantPollOptions {
    #! the time limit of the poll, from startPoll() on; capped by the runner's maximum, and by the time limit of the
    #! context if that has a source (TsTenantContext::timeout_source)
    /** It includes the time to build the tenant's program and, if the app was not used yet, the time to load it.  An
        integer is a number of milliseconds
    */
    timeout timeout = 5m;

    #! the maximum number of events that the poll returns
    int max_events = 100;

    #! when the trigger was set up
    /** Used by the first poll of a trigger, which has no position yet: what was created from this time on is new, if
        the app gives the time when an item was created.  Without it the first poll returns no events
    */
    *date since;
}

#! The result of a single poll of a trigger (see TenantActionRunner::waitPoll())
/** @since TypeScriptActionInterface 1.2
*/
public hashdecl TsTenantPollResult {
    #! the events, oldest first, as plain data
    list<hash<auto>> events = ();

    #! the position after these events, for the next poll
    hash<auto> position = {};

    #! if the poll ended before it returned everything that is new: the host can poll again at once
    bool more = False;
}

#! Returns the error of a call or a single poll whose time is used up
/** @param what \c "call" or \c "poll"
    @param limit the limit
    @param may_have_completed @ref False only if no function of the call has started
*/
hash<ExceptionInfo> sub get_timeout_error(string what, hash<TsTimeLimit> limit, bool may_have_completed) {
    hash<auto> arg = {
        "timeout_ms": limit.ms,
        "binding": limit.binding,
        "may_have_completed": may_have_completed,
    };
    if (limit.source) {
        arg.binding_detail = limit.source;
    }
    return <ExceptionInfo>{
        "err": TenantActionRunner::ErrorTimeout,
        "desc": sprintf("the %s exceeded its time limit of %dms", what, limit.ms),
        "arg": arg,
    };
}

#! Runs the TypeScript actions of the module's apps for callers that a sandbox governs (qoretechnologies/qore#6845)
/** A tenant's call runs the module's own trusted code (the app's implementation) with only the tenant's data:
    - the app runs in a restricted program of the tenant's own (see @ref v8restricted), which the module builds and
      seals in a trusted build, before the program runs anything for a tenant: no data of the tenant reaches the load
      of the app
    - each call gets a new program of the app, which is discarded when the call ends: no global, cache or module
      state of one call is visible to another call, of the same tenant or of another one
    - only plain data crosses into the program (see @ref tenant_plain_data "the plain-data rule" below); the result
      is copied out as plain data
    - a sandboxed caller acts only for its own tenant: the tenant of its call must be the isolation domain of its
      sandbox; a sandboxed caller is refused when its sandbox has no isolation domain, and always when the %Qore
      library that the module was built with has no isolation domains (V8::SandboxCapture::hasIsolationDomains())
    - network requests of the program go through the host bridge, which makes each request with the module's HTTP
      client under the calling code's own sandbox (captured when the call enters), so that the sandbox's network
      policy applies to every address that a request connects to, after resolution and for each redirect; a hook of
      the host (setEgressPolicy()) can only refuse more, and a meter of the host (setEgressMeter()) gets the bytes of
      each request
    - a number sign in the URL that an app gives is sent percent-encoded, with the text after it, and the hook of the
      host gets the path and the query in this form; the fragment of a redirect's \c Location is not sent
    - a request to a URL with a user or a password before its host is refused
    - a redirect keeps the credentials and the body of a request only at the same origin (the scheme, the host and the
      port), and from \c http with the port 80 to \c https with the port 443 at the same host
    - the requests to the connection's own address use its TLS options: see @ref tenant_tls_options
    - a call has a time limit, a heap cap and a limit of concurrent calls per tenant (setTenantLimits()); a call over
      the limit of calls or programs waits for its turn: see @ref tenant_waiting_calls

    The errors are defined: \c TS-TENANT-ERROR (an invalid context, an unknown app or action, or an argument
    that is not plain data: its args are a hash with \c path, where the value is, and \c type, its type),
    \c TS-TENANT-TIMEOUT (the call's time limit; the program is discarded; see @ref tenant_time_limits for the args),
    \c TS-TENANT-EGRESS-DENIED (a request
    refused by the sandbox or by the host's hook), \c TS-TENANT-LIMIT (the concurrency or memory limit; see
    @ref tenant_waiting_calls for the args),
    \c TS-TENANT-APP-UNSUPPORTED (the app or the action is not available for tenants, whatever the reason; see
    @ref tenant_app_refusals),
    \c TS-TENANT-HOOK-MISSING (a tenant's call that the host has not given the hooks for: the
    args are a hash with \c hook), \c TS-TENANT-CANCELLED (a single poll that was stopped, or a start or a waiting call
    while the runner is shut down) and
    \c TS-TENANT-ACTION-ERROR (an error of the action); their args are plain data and never contain credentials or
    request headers.

    @anchor tenant_app_refusals
    <b>Refused apps and actions</b>: \c TS-TENANT-APP-UNSUPPORTED is raised before the function of a call is called if
    the app does not load for tenants (see getAppStatus()). It is also raised if the function needs, while it runs, a
    builtin that tenants do not get; this refusal is for that call only, and its text says that the host must not
    repeat the call by itself.

    The args are a hash:
    |!Key|!Description
    |\c app|the app
    |\c action|the action, if the function of the call belongs to one
    |\c started|@ref False if the call was refused before its function was called and before the module made a client \
        of the connection for it: nothing happened for the call (the code of the app can have made requests while it \
        loaded, which have no data of a tenant).  @ref True in all other cases, also for a function that the module \
        calls after a login: the call can have had effects, also if \c requests_sent is 0
    |\c requests_sent|only if \c started is @ref Qore::True "True": the number of requests of the app's code that \
        were let through until the call ended, each redirect counted as one, and the request of an action with a \
        schema that the module sent itself and the service answered.  It can be larger than the number of requests \
        that arrived, as one whose sending fails counts, and never smaller; no request is sent after it is taken. \
        Not counted are a login, the requests of the module for value lists and types, and requests that the app's \
        code makes while it loads.  There is no such key in an error that the host maps with mapError(), as the \
        number is not known there
    |\c builtin|the builtin that the function needed while it ran; only if no sandbox governs the call

    If the args have no \c started, the call can have had effects.  The reason of a refusal is in the host's log and in
    the app's status.

    A refusal while a function runs is recognized by the text of the error.  An action that repeats an argument or the
    answer of a server in its error can bring this text too: the call is refused then as well, and the app's status can
    have an entry of it in \c refused_at_runtime.  Only names that a program of a tenant gives are taken from the text.

    @anchor tenant_time_limits
    <b>Time limits</b>: a call has the limit of its context (TsTenantContext::timeout), else the action's own, else the
    runner's maximum (TsTenantLimits::max_timeout), which also caps the others.  Its time counts from the start of the
    program's code; a wait for a free place (@ref tenant_waiting_calls) counts too, the build of the program does not.
    If the context names the source of its limit (TsTenantContext::timeout_source), the shortest of the three applies,
    and the time counts from the start of the call.  A single poll has the shorter of its own limit
    (TsTenantPollOptions::timeout) and the maximum, and with a source also that of the context; its time always counts
    from startPoll() on.

    The args of \c TS-TENANT-TIMEOUT are a hash:
    |!Key|!Description
    |\c timeout_ms|the limit that applied, in milliseconds, also if a part of it was used before the program's code ran
    |\c binding|whose limit it was: \c "caller" (the context), \c "app" (the action), \c "poll" (the options of the \
        poll) or \c "module" (the maximum); the first of them if several are equal
    |\c binding_detail|the source of the limit (TsTenantContext::timeout_source); only with \c "caller", and only if \
        the context has a source
    |\c may_have_completed|@ref False if the time was used up before the function of the call (the action's, the \
        record function or the poll's event function) started, so that nothing was sent for the call.  The build of \
        the tenant's program comes before: it runs the app's modules and the registration of its catalogue as trusted \
        code, with none of the tenant's values, and a request made then is not one of the call.  @ref True in all \
        other cases, also if the result was ready after the limit: requests can have been sent already, and the host \
        must not repeat the call by itself

    The build of a program cannot be broken off: a call whose time ends meanwhile returns when the build ends.

    @anchor tenant_waiting_calls
    <b>Waiting calls</b>: a call needs one of the tenant's places (TsTenantLimits::max_concurrent) and one of its
    programs for the app (TsTenantLimits::max_programs).  If one of them is not free, the call waits until it gets both;
    it holds neither while it waits.  The calls of a tenant for an app get them in the order in which they came; a call
    for an app that has a free program does not wait for the calls for another app.

    A call waits until its own time limit is over, but never longer than TsTenantLimits::max_wait.  When its own time is
    over first, or at the same time, it raises \c TS-TENANT-TIMEOUT with \c may_have_completed @ref False; else
    \c TS-TENANT-LIMIT.  A cancellation of its thread, an interruption of its sandbox and a shutdown of the runner end
    the wait at once.

    These are never made to wait; they get what is free or raise \c TS-TENANT-LIMIT at once:
    - startPoll() and startEvents()
    - a call that the host's code makes while the same thread serves another call, a poll or an event source, from its
      start until it has given back its place and its program, for example in the egress policy, the meter or the
      logger: it could wait for its own caller
    - a call on a callback worker, a task worker or an I/O thread of @ref Qore::AsyncIoController "AsyncIoController"
    - a call in callWithoutWaiting()
    - a call that finds TsTenantLimits::max_waiting_calls or TsTenantLimits::max_waiting_calls_total calls waiting
    - a call for which all places or programs are held by event sources that have started, as these do not end by
      themselves

    No limit turns the waiting off for the whole process, as TsTenantLimits::max_wait must be greater than 0: a host
    that needs an answer at once makes each such call in callWithoutWaiting().

    A host does not make a call while it holds a lock that one of its hooks needs.

    The host's logger may call exec(), but while it handles a line of the runner about an event source, it must not poll
    or stop that source, nor wait for a thread that does.  The appenders of a logger with a queue run on the thread of
    the queue: a call that one of them makes there can wait for up to TsTenantLimits::max_wait and holds up the queue
    meanwhile, which callWithoutWaiting() avoids.

    The args of \c TS-TENANT-LIMIT for the limits \c "concurrency", \c "programs" and \c "unfetched_polls" are a hash:
    |!Key|!Description
    |\c limit|the name of the limit
    |\c max|its value
    |\c waited_ms|how long the call waited, in milliseconds; 0 if it was refused at once
    |\c retry|for \c "concurrency" and \c "programs", @ref True if the call can succeed later without a change by the \
        tenant or the host: a call or a poll holds what is missing and ends by itself; @ref False if event sources or \
        the calling thread itself hold it.  Always @ref True for \c "unfetched_polls": the call can succeed when the \
        host has fetched a result with waitPoll(), or when the results are dropped (see \
        TsTenantLimits::max_unfetched_polls).  A host that repeats the call does so after a delay, as a refusal can \
        come at once
    |\c waiting|the number of the tenant's calls that can wait; only if that many wait already
    |\c waiting_total|the number of calls of all tenants that can wait; only if that many wait already

    @anchor tenant_tls_options
    <b>TLS</b>: the server of a request that an app's own code makes is verified with the default CA certificates.  A
    request to the connection's own address (the scheme, the host and the port of \c url in \c conn_opts, if it is an
    \c https URL) uses these TLS options of the connection (\c conn_opts); see
    @ref ConnectionProvider::HttpConnection "HttpConnection" for their values:
    |!Option|!Description
    |\c ssl_ca_cert_data|the CA certificates that the server is verified against, instead of the default ones; the \
        certificate must be for the host of the address
    |\c ssl_ca_file, \c ssl_ca_path|the same in a file or a directory
    |\c ssl_pinned_cert|the only certificate that is accepted; it replaces the check of the CA and of the host name
    |\c ssl_cert_data, \c ssl_key_data, \c ssl_key_password|the client certificate and its key
    |\c ssl_cert_path, \c ssl_key_path|the same in files

    The server of such a request is always verified: \c ssl_verify_cert is not used.  To use a server whose certificate
    no public CA signed, give the connection:
    - a certificate of the server's own that is for the host of the address: the certificate in \c ssl_ca_cert_data or
      in \c ssl_pinned_cert
    - a certificate for another host name: the certificate in \c ssl_pinned_cert; \c ssl_ca_cert_data is not enough
    - a certificate of a private CA: the certificate of the CA in \c ssl_ca_cert_data

    A pinned certificate must be replaced in the connection when the server gets a new one.

    A client certificate is sent only to the address entered in the connection: it is not used if the app has a function
    that can change the address (\c set_options_post_auth or \c set_options_post_auth_code), also if the user enters the
    server of such an app.  The host must not save a \c url that an action returns in \c connection_update as the address
    of the connection: the client certificate would be sent there.

    The clients that the connection creates for its login, its ping and the calls of the server use the options too, and
    \c ssl_verify_cert as well.  For code of a workspace that uses such a client itself, give the CA certificates in
    \c ssl_ca_cert_data: a file is read with the rights of that code.

    The options are not used for another host, port or scheme, also not after a redirect to one.  If the connection has
    no \c https address, or none yet, as an app's function gives it after the login, they are not used at all, and each
    call logs a warning with their names.  Neither the request of
    an action nor the app's code can give them; the TLS options that an app's function returns for a connection are not
    taken over.  An option that names a file is read under the sandbox of the call, so that its file-system policy
    decides, and only as a path; without a sandbox, or if the caller cannot use the file system, no file is read.  An
    option that cannot be used raises an error in the app's request that names the option, but neither the file nor any
    content.

    The app of a connection gets the options of the connection in \c conn_opts, and these are among them, also a key and
    its password.

    @anchor tenant_plain_data
    <b>The plain-data rule</b> (qoretechnologies/qore#9266): a tenant's program runs as the module's trusted code, so
    an object, a closure or a call reference of the caller that reached it could be called from JavaScript with no
    sandbox.  Every value that a call gives the program is therefore plain data: \c NOTHING, \c NULL, booleans,
    integers, floats, numbers, strings, dates and binaries, and hashes (hashdecl hashes too) and lists (typed lists too)
    of plain data, at any depth (V8::SandboxCapture::copyPlainData()).  Any other value, wherever it is, is refused
    before the call starts with
    \c TS-TENANT-ERROR, whose args are a hash with \c path (where the value is, for example
    <tt>request.a[0].b</tt>, rooted at the name of the argument: \c request, \c request_options, \c ctx,
    \c options, \c checkpoint, \c position, \c poll or \c args; a path longer than about 1 kB is shortened, with
    \c "..." in it) and \c type (its type); it is never converted or dropped, which could change what the call does.  A
    value is also refused, with the \c limit \c "depth", \c "values" or \c "size" in the args, if it is nested more
    than 1000 levels deep
    (each argument: each request, context, option or checkpoint, and each argument of dispatch(), is a value of its
    own for the depth), if the values of the call are more than 1000000 in all (counting each hash and list, and a
    hash or a list held more than once each time: the copy holds it each time), or if they are larger than the memory
    limit of the tenant's calls (@ref TsTenantLimits::heap_limit "heap_limit"; the size is that of the data in %Qore,
    as V8::SandboxCapture::copyPlainData() counts it, and a value held more than once counts each time).  All the
    values of a call count together.  The
    rule applies to every entry: exec() (the context, the request and the request options), startEvents() (the
    context, the options and the checkpoint), startPoll() (the context, the options, the position and the options of the
    poll), dispatch() and dispatchTrusted() (the arguments of the call and the context that the host's resolver
    gives), whatever the class of an object or the code of a closure.  The values that a call gives a tenant's program
    (its arguments, or the request of a record action with its data context, or the checkpoint and the context of an
    event source, or the position and the context of a single poll) are checked again when the call enters, before the
    program is taken, and in the trusted call that enters the program, with the same check (with a path rooted at
    \c call), so
    that no other entry can pass them and the trusted call refuses none that the entry took; each copy has the
    same limits, so the memory of the copies of a call is bounded too.  A reference (<tt>\\var</tt>), a weak
    reference (\c :=) or an opaque reference held by a hash or a list is refused as well (with the \c type
    \c "reference", \c "weak hash reference", \c "opaque reference", ...), as the caller could change what it
    designates after the check.  The context of a method that starts no call, and the arguments of the function that
    returns the records of a search, have a limit of 16 MiB of their own, as they do not count as calls.  Each entry
    copies the values when the call has its place among the tenant's concurrent
    calls (every hash and list is rebuilt), so that a call that is refused for that limit makes no copy; it uses
    only the copies from then on, so that no later change of the caller's variables, from any thread,
    reaches the call; a reference given for an argument itself (which makes the parameter the caller's variable) is
    read once, then.  Code values are never passed through the runner: a closure of the tenant's own is refused as an
    argument too, as the runner cannot tell whose code a closure is, while the tenant's closures work as before when
    the tenant calls them itself (under its own sandbox).
    @ref TypeScriptActionInterface::HAS_TENANT_PLAIN_DATA_ARGS is @ref True when the module has the rule.

    The data context of the calling thread (DataProvider::DataProviderDataContextHelper) follows the rule too, as
    functions of an app can get it: a call has a copy of it, counted after the other values of the call.  A data
    context that is not plain data is refused, with a path rooted at \c call.data_context, when the call needs it; a
    call that does not need it is made without it.  The provider context of the calling thread
    (DataProvider::DataProviderContextHelper) is not used in a call.

    @since TypeScriptActionInterface 1.1.1
*/
public class TenantActionRunner {
    public {
        #! the error codes of the runner
        const ErrorContext = "TS-TENANT-ERROR";
        const ErrorTimeout = "TS-TENANT-TIMEOUT";
        const ErrorEgress = "TS-TENANT-EGRESS-DENIED";
        const ErrorLimit = "TS-TENANT-LIMIT";
        const ErrorUnsupported = "TS-TENANT-APP-UNSUPPORTED";
        const ErrorAction = "TS-TENANT-ACTION-ERROR";
        const ErrorHookMissing = "TS-TENANT-HOOK-MISSING";
        const ErrorCancelled = "TS-TENANT-CANCELLED";

        #! The state of an app that was not probed yet: its calls are made, and it is not known if they work
        /** @since TypeScriptActionInterface 1.5.3
        */
        const AppUnprobed = "unprobed";

        #! The state of an app that probeApps() probes now: its calls are judged by its status from before
        /** @since TypeScriptActionInterface 1.5.3
        */
        const AppPending = "pending";

        #! The state of an app that loads for tenants
        /** @since TypeScriptActionInterface 1.5.3
        */
        const AppAvailable = "available";

        #! The state of an app whose calls are refused for tenants
        /** @since TypeScriptActionInterface 1.5.3
        */
        const AppUnavailable = "unavailable";

        #! The runner has single polls: supportsPoll(), startPoll() and waitPoll()
        const HAS_TENANT_POLL = True;

        #! What the runner supports, for hosts that work with more than one version of the module
        /** - \c timeout_source: TsTenantContext::timeout_source
            - \c timeout_binding: the args \c binding, \c binding_detail and \c may_have_completed of
              \c TS-TENANT-TIMEOUT (see @ref tenant_time_limits)
            - \c app_status: getAppStatus(), getAppStatuses(), getAppStatusGeneration() and invalidateAppStatuses()
              (since TypeScriptActionInterface 1.5.3)
            - \c refusal_started: the args \c started and \c requests_sent of \c TS-TENANT-APP-UNSUPPORTED (see
              @ref tenant_app_refusals; since TypeScriptActionInterface 1.5.3)
            - \c waiting_calls: a call over a limit waits (see @ref tenant_waiting_calls), and the limits
              \c max_wait, \c max_waiting_calls and \c max_waiting_calls_total (since
              TypeScriptActionInterface 1.6)

            @since TypeScriptActionInterface 1.5.1
        */
        const Features = {
            "timeout_source": True,
            "timeout_binding": True,
            "app_status": True,
            "refusal_started": True,
            "waiting_calls": True,
        };

        #! The name the host gives its hooks for this module under (DataProvider::setModuleHostHooks())
        const HostHooksModule = "TypeScriptActionInterface";

        #! The host hooks that are code, by key, with their setters (DataProvider::setModuleHostHooks())
        const CodeHostHooks = (
            "tenant_context_resolver", "connection_update_handler", "egress_policy", "egress_meter",
            "trusted_call_sandbox",
        );

        #! how long the promise rejections of an app and action are added up before the next line of the log
        const RejectionLogTime = 60000000;

        #! the maximum size in bytes of the values of a call that is not one of the tenant's concurrent calls: the
        #! context of a method that starts no call, and the arguments of the function that returns the records of a
        #! search
        const MaxContextSize = 16 * 1024 * 1024;

        #! the maximum number of redirects that the bridge follows for a request
        const MaxRedirects = 10;

        #! Code that each program runs first: a \c Response can be made from a stream
        /** The program's own class takes text and bytes.  A library can make an answer again from a stream of its body,
            as axios does for a limit of the size or to report the progress.  As with Node.js's class, the stream is the
            body, it is read when the body is asked for, and its error is the error of reading.  As with the program's
            own class, a body can be read more than once.  If a program has read \c body itself, \c text() and the
            other methods give the rest of the stream, which can be empty; Node.js's class refuses such a call.

            The answers of fetch() are of the program's own class; \c instanceof takes them for a \c Response as
            before.  The code is one line, so that the lines of the code that follows keep their numbers.
        */
        const ResponseSource = "(() => { "
            "'use strict'; "
            "const Base = globalThis.Response; "
            "const isInstance = Function.prototype[Symbol.hasInstance]; "
            "class Response extends Base { "
                "#stream; "
                "#data; "
                "constructor(body, init) { "
                    "const streamed = typeof body?.getReader === 'function'; "
                    "super(streamed ? undefined : body, init); "
                    "if (streamed) { this.#stream = body; } "
                "} "
                "async #readAll() { "
                    "const reader = this.#stream.getReader(); "
                    "const chunks = []; "
                    "for (;;) { "
                        "const {done, value} = await reader.read(); "
                        "if (done) { return Buffer.concat(chunks); } "
                        "if (!(value instanceof Uint8Array)) { "
                            "throw new TypeError('the stream of a Response gave a chunk that is not a Uint8Array'); "
                        "} "
                        "chunks.push(value); "
                    "} "
                "} "
                "#read() { this.bodyUsed = true; return this.#data ??= this.#readAll(); } "
                "get body() { return this.#stream ?? super.body; } "
                "async bytes() { return this.#stream ? new Uint8Array(await this.#read()) : super.bytes(); } "
                "async arrayBuffer() { return this.#stream ? (await this.bytes()).buffer : super.arrayBuffer(); } "
                "async text() { return this.#stream ? (await this.#read()).toString('utf8') : super.text(); } "
                "async blob() { "
                    "if (!this.#stream) { return super.blob(); } "
                    "return new Blob([await this.#read()], {type: this.headers.get('content-type') || ''}); "
                "} "
                "clone() { "
                    "if (!this.#stream) { return super.clone(); } "
                    "const [own, copy] = this.#stream.tee(); "
                    "this.#stream = own; "
                    "return new Response(copy, {status: this.status, statusText: this.statusText, "
                        "headers: new Headers(this.headers), url: this.url, redirected: this.redirected}); "
                "} "
                "static [Symbol.hasInstance](value) { "
                    "return isInstance.call(this === Response ? Base : this, value); "
                "} "
            "} "
            "globalThis.Response = Response; "
        "})(); ";

        #! the maximum length in characters of the URL of a request, also of one that a redirect leads to
        /** The URL counts as the program's HTTP client gives it to the bridge: \c fetch() and \c http.request() with a
            URL encode some characters in it first

            @since TypeScriptActionInterface 1.3
        */
        const MaxUrlLength = 65536;

        #! the maximum size of a response body that the bridge gives to a program, as it is received and unpacked
        const MaxResponseBytes = 64 * 1024 * 1024;
    }

    private:internal {
        #! the number of records that drainRecords() asks a tenant's search function for at a time
        const DrainBlockSize = 1000;

        #! the error of a request of a program whose call has ended
        const ErrorNoCall = "the program serves no call: a request after the end of its call is refused";

        #! a part of the error of a redirect that would repeat a request that writes at another server
        const RedirectBodyError = "it is not repeated there";
        #! the server that redirects a request got it
        const RedirectWriteHint = " The first server may already have carried it out: check before you send it again.";
        #! the headers that a request keeps when a redirect leads to another origin: they describe what the program
        #! accepts and never who it is.  Any other header can carry a login, whatever its name is
        const OtherOriginHeaders = {
            "accept": True,
            "accept-charset": True,
            "accept-encoding": True,
            "accept-language": True,
            "cache-control": True,
            "if-match": True,
            "if-modified-since": True,
            "if-none-match": True,
            "if-range": True,
            "if-unmodified-since": True,
            "pragma": True,
            "range": True,
            "user-agent": True,
        };

        #! the greatest size of a request without its body, in bytes, as the program gives it to the bridge: its URL and
        #! its headers
        const MaxRequestRest = 1024 * 1024;

        #! the greatest size of the body of a request that an app's code makes while its program is built, in bytes
        /** The app's code is loaded then, for no call and no tenant
        */
        const MaxBuildBody = 1024 * 1024;

        #! the limits of request bodies, as the errors name them, and the options that set them (see TsTenantLimits)
        const BodyLimitOptions = {
            "request_body": "max_request_body",
            "request_bodies": "max_request_bodies",
            "process_request_bodies": "max_process_request_bodies",
        };

        #! how long a refusal of a body is not logged again for the same call and limit
        const RefusalLogInterval = 1h;

        #! room for request bodies is kept in steps of this size, so that a program does not ask for each part
        const BodyStep = 1024 * 1024;

        #! the greatest number of bytes that a program can name: JavaScript has every whole number up to it exactly
        const MaxCount = (1 << 53) - 1;

        #! the size of a tenant's request bodies that does not count for the process
        const FreeTenantBodies = 1024 * 1024;

        #! the error of a redirect to a URL with user information
        const RedirectUserInfoError = "the server redirected the request to a URL with user information";

        #! The TLS options of a connection that the requests to the connection's own address are made with
        /** None of them turns the check of the server off: \c ssl_verify_cert is not among them.  Neither is
            \c ssl_trust_store, which is an object and not plain data
        */
        const TlsOptions = map {$1: True}, ("ssl_ca_cert_data", "ssl_ca_file", "ssl_ca_path", "ssl_pinned_cert")
            + TlsClientOptions;

        #! The options of @ref TlsOptions for the client certificate
        const TlsClientOptions = ("ssl_cert_data", "ssl_cert_path", "ssl_key_data", "ssl_key_password", "ssl_key_path");

        #! The options of @ref TlsOptions that name files, each with the option that gives the content itself, if any
        const TlsFileOptions = {
            "ssl_ca_file": NOTHING,
            "ssl_ca_path": NOTHING,
            "ssl_cert_path": "ssl_cert_data",
            "ssl_key_path": "ssl_key_data",
        };

        #! the reasons for which a server's certificate is refused, by the numbers of OpenSSL's verification errors
        /** The other reasons are given in OpenSSL's words only
        */
        const CertificateReasons = {
            # unable to get issuer certificate, self-signed certificate in certificate chain, unable to get local issuer
            # certificate, unable to verify the first certificate
            "2": "it was issued by an unknown CA",
            "19": "it was issued by an unknown CA",
            "20": "it was issued by an unknown CA",
            "21": "it was issued by an unknown CA",
            # hostname mismatch, IP address mismatch
            "62": "it was issued for another host",
            "64": "it was issued for another host",
        };

        #! builds a tenant's program for an app as trusted code; created when the module is initialized
        static code build;

        #! Gives the unchecked implementations of the checked methods to the module's own code
        static bool internal_set = TsaiProcessState::setInternal({
            "runnerReleaseConcurrency": \TenantActionRunner::releaseConcurrencyInternal(),
            "runnerReleaseEventProgram": \TenantActionRunner::releaseEventProgramInternal(),
            "runnerCountSource": \TenantActionRunner::countSource(),
            "runnerNoteRejections": \TenantActionRunner::noteRejections(),
            "runnerMapError": \TenantActionRunner::mapErrorInternal(),
            "runnerPositionCopy": \TenantActionRunner::positionCopy(),
            "runnerSetProgramCall": \TenantActionRunner::setProgramCall(),
            "runnerRaiseRefusedBody": \TenantActionRunner::raiseRefusedBody(),
            "runnerCutRequests": \TenantActionRunner::cutRequests(),
            "runnerIsHostCode": \TenantActionRunner::isHostCode(),
            "runnerIsHostCaller": \TenantActionRunner::isHostCaller(),
            "runnerIsHostWithoutLimits": \TenantActionRunner::isHostWithoutLimits(),
            "runnerIsLimitedByOptions": \TenantActionRunner::isLimitedByOptions(),
            "runnerGetRequestTime": \TenantActionRunner::getRequestTime(),
            "runnerDispatchHost": \TenantActionRunner::dispatchHost(),
            "runnerSearchHost": \TenantActionRunner::searchHost(),
            "runnerIsTenantSource": \TenantActionRunner::isTenantSource(),
            "runnerHostPostAuth": \TenantActionRunner::callHostPostAuth(),
            "runnerHasResolver": \TenantActionRunner::hasResolver(),
            "runnerHookState": \TenantActionRunner::getHookState(),
            "runnerCallResolver": \TenantActionRunner::callResolver(),
        });

        #! runs a call in a tenant's program as trusted code; created when the module is initialized
        static code exec_call;

        #! calls the post-auth function of an app for a connection of the host as trusted code; created when the module
        #! is initialized
        static code host_post_auth_call;

        #! starts a tenant's event source as trusted code; created when the module is initialized
        static code events_call;

        #! stops a tenant's event source as trusted code (its program is terminated, its thread can be cancelled);
        #! created when the module is initialized
        static code stop_call;

        #! ends a request of a tenant's event source as trusted code; created when the module is initialized
        static code leave_call;

        #! cancels the requests of a program as trusted code; created when the module is initialized
        static code cut_call;

        #! takes a request from the ones that can be cut as trusted code; created when the module is initialized
        static code leave_request_call;

        #! runs a call of the main system's own code as trusted code; created when the module is initialized
        static code host_call;

        #! reads the records of a search of the main system's own code as trusted code; created when the module is
        #! initialized
        static code host_records_call;

        #! starts, reads and ends a search of the main system's own code in the process server as trusted code; created
        #! when the module is initialized
        static code host_search_call;
        static code host_block_call;
        static code host_release_call;

        #! starts a tenant's single poll as trusted code; created when the module is initialized
        static code poll_call;

        #! creates the entry of a call for the queue of its tenant as trusted code; created when the module is
        #! initialized
        static code place_call;

        #! logs the errors of grants as trusted code; created when the module is initialized
        static code grant_errors_call;

        #! what the ID of a single poll begins with
        const PollIdPrefix = "poll-";

        #! the event sources, by subscription ID
        static hash<string, TenantEventSource> sources = {};

        #! the single polls whose result was not fetched yet, by ID
        static hash<string, TenantPoll> polls = {};

        #! the number of shutdowns: a start that was checked before one is not listed after it (see checkOpenLocked())
        static int shutdowns = 0;

        #! if the module is being unloaded or the process ends: nothing is started anymore
        static bool closed = False;

        #! guards the state below
        static Mutex lock();


        #! the call that each program serves now, by the key of its bridge (see bridge()); under bridge_lock
        /** a program serves one call at a time (a call or the function of an event source); its code can run on any
            thread, also after an \c await or in a timer, so the call is bound to the program, not to a thread
        */
        static hash<string, hash<auto>> program_calls = {};
        #! the keys of the programs that are being built (trusted, before the seal); under bridge_lock
        static hash<string, bool> building = {};
        #! the number of requests that were let through for the call of a program, by the key of its bridge; kept after
        #! the end of the call until the program is released; under bridge_lock
        static hash<string, int> request_counts = {};
        #! the mark of the app from before the build of a program (see TenantAppStatuses::getMark()), by the key of its
        #! bridge; kept as long as the number of its requests; under bridge_lock
        static hash<string, int> program_marks = {};
        static Mutex bridge_lock();

        #! the request bodies of the programs, by the key of the bridge; under bridge_lock
        /** a hash with \c tenant, \c held (the bytes that the program says it holds), \c sending (the bytes of the
            requests that run, as the bridge counted them) and \c kept (the room kept for them).  A request can outlive
            its call, so an entry stays until both are 0
        */
        static hash<string, hash<auto>> bodies = {};
        #! the room kept per tenant, and the part of all of it that counts for the process; under bridge_lock
        static hash<string, int> tenant_bodies = {};
        static int process_bodies = 0;
        #! the requests that run, by the key of the bridge and their ID: a hash with \c tid (the thread, 0 when it has
        #! left the request), \c end (the latest time) and \c scope (what cutRequests() cancels); under bridge_lock
        static hash<string, hash<string, hash<auto>>> requests = {};
        static int request_seq = 0;

        #! what each tenant's calls, polls and event sources hold, and its waiting calls; no entry for a tenant that has
        #! none of them
        static hash<string, hash<TsTenantPlaces>> places = {};

        #! the errors of grants that are not in the log yet (see grantLocked())
        static list<hash<auto>> grant_errors = ();

        #! the limit of the waiting calls of all tenants if the host sets none; set when the module is initialized
        static int default_waiting_total = 2;

        #! the apps whose load error for tenants is in the host's log
        static hash<string, bool> load_errors_logged;

        #! the actions whose refusal while they ran is in the host's log: app -> action (empty for the app's functions)
        static hash<string, hash<string, bool>> refusals_logged;

        #! the host's egress hook and meter; set once by trusted code
        static *code egress_policy;
        static *code egress_meter;
        #! the host's sandbox for the tenant calls of trusted code; set once by trusted code
        static *code trusted_call_sandbox;

        #! the host's resolver of a connection's tenant context (setTenantContextResolver())
        static *code context_resolver;

        #! set by the setter of a hook for tenants, after its checks and before the hook is stored; never cleared;
        #! under lock (see @ref typescriptactioninterface_tenant_hooks_order)
        static bool tenants_used = False;

        #! the host's handler of the connection updates of tenants' calls (setConnectionUpdateHandler())
        static *code update_handler;

        #! the limits
        static hash<TsTenantLimits> limits = <TsTenantLimits>{};

        #! Test hook called in debug mode when a call has its place among the concurrent calls of its tenant, before its
        #! values are copied (see setTestPlaceHook())
        static *code test_place_hook;

        #! Test hook called in debug mode when the program of a call or a single poll was built, before its code runs
        #! (see setTestBuildHook())
        static *code test_build_hook;

        #! Test hook called in debug mode by probeApps() (see setTestProbeHook())
        static *code test_probe_hook;

        #! Test hook called in debug mode when a call has entered the queue of its tenant (see setTestWaitHook())
        static *code test_wait_hook;

        #! Test hook called in debug mode when places are given to waiting calls (see setTestGrantHook())
        static *code test_grant_hook;

        #! Replaces RejectionLogTime in debug mode (see setTestRejectionLogTime())
        static *int test_rejection_log_time;

        #! creates the log lines about promise rejections as trusted code; created when the module is initialized
        static code rejections_call;

        #! if the log lines about promise rejections have their text; see setRejectionTextLogging()
        static bool log_rejection_text = False;

        #! the promise rejections that nothing handled, by app and action; under rejection_lock
        /** app -> action (empty for those that can come from the loading of the app) -> the number of rejections (\c n)
            since the last line of the log, how many of them were handled later (\c later), for how many this is known
            (\c known), and the time of the last line (\c written, a monotonic clock).  The names are those of the
            catalogue; an entry is removed when it has no rejections and its last line is older than RejectionLogTime
        */
        static hash<string, hash<string, hash<auto>>> rejections = {};
        #! the number of rejections that were read from each program: its ID -> action (empty as above) -> number; under
        #! rejection_lock
        static hash<string, hash<string, int>> rejections_read = {};
        static Mutex rejection_lock();

        #! whether applyHostHooks() ran: the host's hooks are applied once, by the module's initialization
        static bool host_hooks_applied;

        #! the catalogue script that tenants' programs run, if not QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT
        static *string catalogue_script;

        #! the directories whose files tenants' programs may load, if not the catalogue's directory
        static *list<string> catalogue_roots;

        #! the pool that registered the catalogue's apps, if not the module's master pool
        static *JavaScriptProgramPool catalogue_pool;

        #! the directories of the apps of the catalogue's distribution: app name -> directory
        static hash<string, string> app_dirs;
    }

    #! Initializes the runner; called when the module is initialized, as trusted code
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code (the module's own
        initialization is not refused): the runner's trusted calls serve every tenant
    */
    static init() [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("initialize the tenant action runner");
        build = SandboxManager::createTrustedBuildCall(\TenantActionRunner::buildProgram());
        # a call runs as trusted code too: the program is the module's, and the caller's sandbox governs only the
        # requests that the program makes through the bridge (captured when the call enters)
        exec_call = SandboxManager::createTrustedBuildCall(\TenantActionRunner::execCall());
        # the host's own code under a sandbox creates a connection of the host as other code of the host does
        host_post_auth_call = SandboxManager::createTrustedBuildCall(\TenantActionRunner::execHostPostAuth());
        # an event source's thread is started as trusted code too, so that it inherits no sandbox of the caller
        events_call = SandboxManager::createTrustedBuildCall(\TenantActionRunner::startEventThread());
        stop_call = SandboxManager::createTrustedBuildCall(\TenantActionRunner::stopSource());
        # a request runs under the caller's sandbox, which has no part in the runner's own record of the request
        leave_call = SandboxManager::createTrustedBuildCall(\TenantActionRunner::leaveSourceRequest());
        # the same for a request that is cut (see cutRequests())
        cut_call = SandboxManager::createTrustedBuildCall(\TenantActionRunner::cutRequests());
        leave_request_call = SandboxManager::createTrustedBuildCall(\TenantActionRunner::leaveRequest());
        # the threads of a single poll, for the same reason
        poll_call = SandboxManager::createTrustedBuildCall(\TenantActionRunner::startPollThreads());
        # other threads use the entry of a waiting call: it must carry no sandbox of the caller
        place_call = SandboxManager::createTrustedBuildCall(\TenantActionRunner::createPlace());
        grant_errors_call = SandboxManager::createTrustedBuildCall(\TenantActionRunner::writeGrantErrors());
        default_waiting_total = max(2, TenantActionRunner::getCpus() ?? 0);
        # the calls of the main system's own code are those of trusted code; the functions take no code of the caller
        host_call = SandboxManager::createTrustedBuildCall(\TenantActionRunner::execHostCall());
        host_records_call = SandboxManager::createTrustedBuildCall(\TenantActionRunner::readHostRecords());
        host_search_call = SandboxManager::createTrustedBuildCall(\TenantActionRunner::startHostSearch());
        host_block_call = SandboxManager::createTrustedBuildCall(\TenantActionRunner::readHostBlock());
        host_release_call = SandboxManager::createTrustedBuildCall(\TenantActionRunner::endHostSearch());
        rejections_call = SandboxManager::createTrustedBuildCall(\TenantActionRunner::logRejections());
        # every event source stops before the library waits for the threads of the process when it ends: an event
        # function runs until it is stopped, and its thread would keep the process from ending
        register_exit_hook(\TenantActionRunner::exitHook());

        # the app directories of the catalogue's distribution, read once, as trusted code
        if ((*string script = getenv("QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT")).val()) {
            app_dirs += TenantActionRunner::readAppDirs(script);
        }
    }

    #! Returns the number of CPUs that the process can use, or @ref NOTHING if it is not known
    /** The CPUs of the process's affinity mask (Linux), else those of the machine.  The CPU quota of a container is not
        read.
    */
    private:internal static *int getCpus() {
        try {
            string status = ReadOnlyFile::readTextFile("/proc/self/status");
            if (*string cpus = (status =~ x/^Cpus_allowed_list:\s*(\S+)$/m)[0]) {
                return TenantActionRunner::countCpus(cpus);
            }
        } catch () {
            # not Linux, or the file cannot be read or has another form
        }
%ifndef NO_SYSCONF
        int cpus = sysconf(SC_NPROCESSORS_ONLN);
        if (cpus > 0) {
            return cpus;
        }
%endif
    }

    #! Returns the number of CPUs in a list such as \c "0-3,8"
    private:internal static int countCpus(string cpus) {
        int rv = 0;
        foreach string range in (cpus.split(",")) {
            list<string> ends = range.split("-");
            rv += (ends[1] ?? ends[0]).toInt() - ends[0].toInt() + 1;
        }
        return rv;
    }

    #! Applies the hooks the host set before the module was loaded (qoretechnologies/qore#6845)
    /** Called first by the module's initialization, before it registers anything: a host that loads the module
        lazily, in whichever thread first asks for an app, cannot set them after loading it, and a hook that is
        misspelled or not callable fails the module's initialization before any of its factories or apps exist, and
        before any hook is set.

        @note hooks that the host sets after the module was loaded are not read: the host sets them before anything
        loads the module (or calls the setters after loading it)
        @note for the module's initialization only: called again, it throws before it sets anything

        @throw TS-TENANT-ERROR an unknown key, a value of the wrong type, a limit that is not greater than 0, or the
        hooks were applied already
    */
    static applyHostHooks() [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("applyHostHooks");
        {
            AutoLock al(lock);
            if (host_hooks_applied) {
                throw ErrorContext, sprintf("the host hooks of module %y were applied already, by the module's "
                    "initialization", HostHooksModule);
            }
            host_hooks_applied = True;
        }
        *hash<auto> hooks = DataProvider::getModuleHostHooks(HostHooksModule);
        *hash<TsTenantLimits> host_limits;
        *hash<auto> code_hooks = TenantActionRunner::checkHostHooks(hooks, \host_limits);
        TenantActionRunner::setHostHooks(code_hooks, host_limits);
    }

    #! Validates the whole hash of host hooks before any is set
    /** The host's hash is not changed: its values may share one type, which the hash keeps (a hash with only
        \c tenant_limits, whose limits are all integers, is a <tt>hash<string, hash<string, int>></tt>)

        @param hooks the host's hooks
        @param host_limits set to the \c tenant_limits given, converted to its hashdecl and validated

        @return the code hooks given, and \c log_rejection_text
    */
    private:internal static *hash<auto> checkHostHooks(*hash<auto> hooks,
            reference<*hash<TsTenantLimits>> host_limits) {
        hash<auto> code_hooks = {};
        foreach hash<auto> i in (hooks.pairIterator()) {
            if (i.key == "tenant_limits") {
                if (i.value.typeCode() != NT_HASH) {
                    throw ErrorContext, sprintf("host hook %y given for module %y must be a hash; got %y",
                        i.key, HostHooksModule, i.value.type());
                }
                # its keys and values too: a misspelled limit is refused before any hook is set
                hash<TsTenantLimits> lim;
                try {
                    lim = cast<hash<TsTenantLimits>>(i.value);
                } catch (hash<ExceptionInfo> ex) {
                    throw ErrorContext, sprintf("host hook %y given for module %y is not valid: %s: %s", i.key,
                        HostHooksModule, ex.err, ex.desc);
                }
                TenantActionRunner::checkLimits(lim);
                host_limits = lim;
                continue;
            }
            if (i.key == "log_rejection_text") {
                if (i.value.typeCode() != NT_BOOLEAN) {
                    throw ErrorContext, sprintf("host hook %y given for module %y must be a boolean; got %y",
                        i.key, HostHooksModule, i.value.type());
                }
                code_hooks{i.key} = i.value;
                continue;
            }
            if (!inlist(i.key, CodeHostHooks)) {
                throw ErrorContext, sprintf("unknown host hook %y given for module %y; known: %y", i.key,
                    HostHooksModule, CodeHostHooks + ("tenant_limits", "log_rejection_text"));
            }
            if (!i.value.callp()) {
                throw ErrorContext, sprintf("host hook %y given for module %y must be callable code; got %y",
                    i.key, HostHooksModule, i.value.type());
            }
            code_hooks{i.key} = i.value;
        }
        return code_hooks;
    }

    #! Sets the host's hooks given in the DataProvider registry (DataProvider::setModuleHostHooks())
    /** The keys are those of the setters: \c tenant_context_resolver (setTenantContextResolver()),
        \c connection_update_handler (setConnectionUpdateHandler()), \c egress_policy (setEgressPolicy()),
        \c egress_meter (setEgressMeter()), \c tenant_limits (setTenantLimits()),
        \c log_rejection_text (setRejectionTextLogging()) and \c trusted_call_sandbox (setTrustedCallSandbox()); each
        one given is set as its setter sets it: the code hooks once, while \c tenant_limits and \c log_rejection_text
        can be replaced later by trusted code.  checkHostHooks() validated them before.  The limits are set last, after
        every code hook.
    */
    private:internal static setHostHooks(*hash<auto> code_hooks, *hash<TsTenantLimits> host_limits) {
        # the resolver first: a hook for tenants marks the process as one with tenants, and a call between the two
        # would be refused for the missing resolver
        if (code_hooks.tenant_context_resolver) {
            TenantActionRunner::setTenantContextResolver(code_hooks.tenant_context_resolver);
        }
        foreach hash<auto> i in (code_hooks.pairIterator()) {
            switch (i.key) {
                # set above
                case "tenant_context_resolver": break;
                case "connection_update_handler": TenantActionRunner::setConnectionUpdateHandler(i.value); break;
                case "egress_policy": TenantActionRunner::setEgressPolicy(i.value); break;
                case "egress_meter": TenantActionRunner::setEgressMeter(i.value); break;
                case "trusted_call_sandbox": TenantActionRunner::setTrustedCallSandbox(i.value); break;
                case "log_rejection_text": TenantActionRunner::setRejectionTextLogging(i.value); break;
            }
        }
        if (host_limits) {
            TenantActionRunner::setTenantLimits(host_limits);
        }
    }

    #! Refuses a limit that is not greater than 0, and limits of request bodies that do not fit together
    /** A limit of 0 or less would remove a cap (a heap cap of 0 is none) or refuse every call; a host that wants a
        limit's default leaves it out

        @throw TS-TENANT-ERROR a limit is not greater than 0, a limit of request bodies is greater than the limit that
        includes it, or \c max_waiting_calls_total is less than 2
    */
    private:internal static checkLimits(hash<TsTenantLimits> lim) {
        foreach hash<auto> i in (lim.pairIterator()) {
            # a limit that has no value has a default that the runner computes
            if (exists i.value && i.value <= 0) {
                throw ErrorContext, sprintf("tenant limit %y must be greater than 0; got %y", i.key, i.value);
            }
        }
        # one that could never be used: refused here, not by a call later
        foreach list<string> l in (("max_request_body", "max_request_bodies"),
                ("max_request_bodies", "max_process_request_bodies")) {
            if (lim{l[0]} > lim{l[1]}) {
                throw ErrorContext, sprintf("tenant limit %y (%d) must not be greater than %y (%d)", l[0],
                    lim{l[0]}, l[1], lim{l[1]});
            }
        }
        # one tenant never gets all of them
        if (exists lim.max_waiting_calls_total && lim.max_waiting_calls_total < 2) {
            throw ErrorContext, sprintf("tenant limit \"max_waiting_calls_total\" must be at least 2; got %d",
                lim.max_waiting_calls_total);
        }
    }

    #! Sets the catalogue script that tenants' programs run, for a host that does not use
    #! QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT (and for tests)
    /** The script's \c actionsCatalogue either loads an app from its directory (\c loadAppFromPath(), as the
        module's catalogue does), or registers all of its apps (\c registerAppActions()).  The host must trust the
        script: its code runs with full access while it loads

        @param script the catalogue script
        @param roots the directories whose files the programs may load; if not given, the parent of the script's
        directory (the catalogue's distribution and its node_modules)
        @param pool the pool that registered the catalogue's apps; if not given, the module's master pool

        @throw TS-TENANT-ERROR the calling code is sandboxed
    */
    static setCatalogue(string script, *list<string> roots, *JavaScriptProgramPool pool) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("setCatalogue");
        # read before anything is changed, and without the lock, as a map that cannot be used is logged
        hash<string, string> dirs = TenantActionRunner::readAppDirs(script);
        {
            AutoLock al(lock);
            catalogue_script = script;
            catalogue_roots = roots;
            catalogue_pool = pool;
            app_dirs += dirs;
        }
        # what was found out about the apps is not valid for their new source
        *list<string> apps = map $1, TenantAppStatuses::getNames(),
            TenantActionRunner::getSource($1).script == script;
        if (apps) {
            TenantAppStatuses::reset(apps);
        }
    }

    #! Returns the app directories of a catalogue's distribution (ts-app-dirs.yaml next to its script)
    /** @return app name -> directory; empty if there is no map that can be used
    */
    private:internal static hash<string, string> readAppDirs(string script) {
        *hash<string, string> dirmap = TypeScriptActionInterfacePriv::readAppDirMap(
            dirname(script) + DirSep + TypeScriptActionInterface::AppDirMapFile);
        string apps_dir = dirname(script) + DirSep + "apps";
        hash<string, string> rv = map {$1.value: apps_dir + DirSep + $1.key}, dirmap.pairIterator();
        return rv;
    }

    #! Returns the directory of an app, if the catalogue loads apps from directories
    private:internal static *string getAppDir(string app) {
        return TsaiProcessState::app_load_paths{app} ?? app_dirs{app};
    }

    #! Sets the host's egress hook: it can only refuse more than the caller's sandbox does
    /** The hook is called as <tt>check(string tenant, *string connection, hash<UrlInfo> url, list<string> ips)</tt>
        before each request (and each redirect), once the sandbox would allow it; if it returns @ref False, the
        request is refused with \c TS-TENANT-EGRESS-DENIED.  It is code of the host, never of a tenant.  It is called
        on the thread that makes the request, which is often not the thread of the call: the code of a tenant's
        program runs on other threads once an \c await or a timer resumes it, so the hook must not depend on the
        thread-local state of the call's thread.

        The hook gets each URL as it is requested:
        - \c url.path is the path and the query that are sent, with their percent-encoding: a hook that judges paths
          must decode them (<tt>%2F</tt> can be a slash and <tt>%2e%2e</tt> a parent directory for the server)
        - \c ips has the addresses as the URL or the name server gives them: a hook that judges addresses must treat an
          IPv4-mapped IPv6 address (ex: <tt>::ffff:127.0.0.1</tt>) as its IPv4 address, and the unspecified addresses
          (<tt>0.0.0.0</tt> and <tt>::</tt>) as addresses of the local host

        @throw TS-TENANT-ERROR the hook is set already, or the calling code is sandboxed
    */
    static setEgressPolicy(code check) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("setEgressPolicy");
        AutoLock al(lock);
        if (egress_policy) {
            throw ErrorContext, "the egress policy is set already";
        }
        tenants_used = True;
        egress_policy = check;
    }

    #! Sets the host's sandbox for the tenant calls that trusted code makes
    /** A host makes calls for a tenant's connection from its own trusted threads (dispatchTrusted()); the requests
        of such a call are made under the sandbox that the host gives here, as a sandboxed caller's are made under its
        own.  The clients that the module makes for a tenant's connection in trusted code are created under it too
        (getConnectionClient()).  The hook is called as <tt>run(hash<TsTenantContext> ctx, code call)</tt> on the
        calling thread, and calls \a call under the host's sandbox for the tenant, returning what it returns.  Without
        it, a tenant's call of trusted code is refused (\c TS-TENANT-HOOK-MISSING): it never makes requests that no
        sandbox governs.

        A host that has tenants sets both this hook and setTenantContextResolver() before the first use of a tenant's
        connection; see @ref typescriptactioninterface_tenant_hooks_order.

        @throw TS-TENANT-ERROR the hook is set already, or the calling code is sandboxed
    */
    static setTrustedCallSandbox(code run) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("setTrustedCallSandbox");
        AutoLock al(lock);
        if (trusted_call_sandbox) {
            throw ErrorContext, "the sandbox for the tenant calls of trusted code is set already";
        }
        tenants_used = True;
        trusted_call_sandbox = run;
    }

    #! Sets if the lines of the log about promise rejections that nothing handled have their text (default: no)
    /** An app can leave a promise that is rejected without anybody asking for its result.  The module logs the number
        of such rejections as a warning: at most one line in a minute for an app and an action, with the sum since the
        last one.  A sum that no line has given yet is written when the next call, poll or event source starts or ends,
        or when the module is unloaded.  A rejection of the promise that the call itself returned has no line: the
        caller gets it as the error of the call.

        With this option, a line also has the texts from the program that caused it, in a hash with the key
        \c caller_data, as they are data that a caller, an app or a service chose.  They are given to the logger of the
        module only: without a logger, the line on standard error has no text.  A text of more than 1048576 characters
        is not read; <tt>(no text)</tt> is logged in its place.

        @param on if the text is logged

        @throw TS-TENANT-ERROR the calling code is sandboxed
    */
    static setRejectionTextLogging(bool on) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("setRejectionTextLogging");
        AutoLock al(rejection_lock);
        log_rejection_text = on;
    }

    #! Reads the promise rejections of a program that nothing handled, and logs those that are due
    /** Runs as trusted code (see init()); an error of the logger is not raised, as it would replace the result of a
        call

        @param app the app; if not given, only the lines that are due are written
        @param action the action whose call, poll or event source the program serves; if not given, the app is loaded
        @param js the program
        @param id the ID of the program
        @param loading the program was just built; endRejections() must follow when it is released
        @param all write all sums, also if they are not due
    */
    private:internal static logRejections(*string app, *string action, *V8::JavaScriptProgram js, *string id,
            bool loading = False, bool all = False) {
        # nothing is read or kept for an app without a program; the lines are written without the lock
        list<hash<auto>> lines = ();
        bool with_text;
        {
            AutoLock al(rejection_lock);
            with_text = log_rejection_text;
            hash<string, list<string>> texts = {};
            # the end of a program can come between a poll of its events and this line: it is not read again
            if (app && (loading || exists rejections_read{id})) {
                int total = js.getUnhandledRejectionCount();
                list<hash<V8::JavaScriptRejectionInfo>> l = js.takeUnhandledRejections();
                # the program of an event source runs meanwhile: the numbers and the records belong together
                if (js.getUnhandledRejectionCount() != total) {
                    l += js.takeUnhandledRejections();
                }
                # those of the first turn of the event loop can come from the loading of the app: they are not
                # given to the action
                hash<string, int> count = {"": js.getUnhandledRejectionCount(True)};
                if (action) {
                    count{action} = js.getUnhandledRejectionCount() - count{""};
                }
                foreach hash<auto> i in (count.pairIterator()) {
                    int n = i.value - rejections_read{id}{i.key};
                    if (n <= 0) {
                        continue;
                    }
                    list<hash<V8::JavaScriptRejectionInfo>> records = select l, $1.at_start == !i.key;
                    hash<auto> sum = rejections{app}{i.key} ?? {"n": 0, "later": 0, "known": 0};
                    sum.n += n;
                    sum.known += records.size();
                    sum.later += (select records, $1.handled_later).size();
                    rejections{app}{i.key} = sum;
                    texts{i.key} = map $1.text, records;
                }
                rejections_read{id} = count;
            }
            int time = RejectionLogTime;
            @debug {
                time = test_rejection_log_time ?? time;
            }
            int now = clock_get_monotonic_us();
            foreach string a in (keys rejections) {
                foreach string k in (keys rejections{a}) {
                    hash<auto> sum = rejections{a}{k};
                    if (!all && sum.written && now - sum.written < time) {
                        continue;
                    }
                    if (!sum.n) {
                        remove rejections{a}{k};
                        continue;
                    }
                    lines += {"app": a, "action": k, "sum": sum,
                        "texts": a === app ? texts{k} : NOTHING};
                    rejections{a}{k} = {"n": 0, "later": 0, "known": 0, "written": now};
                }
                if (!rejections{a}) {
                    remove rejections{a};
                }
            }
        }
        foreach hash<auto> line in (lines) {
            string fmt = "app %y: %d promise rejection(s) that nothing handled %s, %d of them handled later";
            list<auto> args = (line.app, line.sum.n, line.action
                ? sprintf("in the programs of action %y", line.action)
                : "while the app was loaded or a call started", line.sum.later);
            if (line.sum.known < line.sum.n) {
                fmt += " (not known for %d)";
                args += line.sum.n - line.sum.known;
            }
            if (with_text && line.texts && TypeScriptActionInterfacePriv::getLogger()) {
                fmt += ": %y";
                args += {"caller_data": line.texts};
            }
            try {
                TSAI::logIntern(LoggerLevel::LevelWarn, fmt, args, stderr);
            } catch () {
                # the call has its own result; a stop of the thread is raised again by its next operation
            }
        }
    }

    #! Calls logRejections() as trusted code, whatever sandbox the thread has; raises no exception
    private:internal static noteRejections(string app, *string action, hash<auto> pgm) {
        try {
            call_function(rejections_call, app, action, pgm.pgm, pgm.id);
        } catch () {
            # as above: the end of a call is not changed by a line of the log
        }
    }

    #! Forgets how many rejections of a program were read; called with the cancellation of the thread deferred
    private:internal static endRejections(string id) {
        AutoLock al(rejection_lock);
        remove rejections_read{id};
    }

    #! Sets the host's egress meter
    /** The meter is called as <tt>meter(string tenant, *string connection, int bytes_out, int bytes_in)</tt> after each
        request that the bridge made for a tenant, on the thread that made the request (often not the thread of the
        call: see setEgressPolicy()); never from JavaScript.

        \c bytes_out is the size of the request bodies that were sent: a body counts for each request that sent it
        (also when a 307 or 308 redirect sends it again), once the connection of the request is open, and a request
        that the host's egress policy or the caller's sandbox refuses, or whose connection cannot be made, sends
        nothing and counts 0 (qoretechnologies/qore#7359); \c bytes_in is the size of the body of the response that
        was returned (the bodies of redirect responses are not counted).

        @throw TS-TENANT-ERROR the meter is set already, or the calling code is sandboxed
    */
    static setEgressMeter(code meter) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("setEgressMeter");
        AutoLock al(lock);
        if (egress_meter) {
            throw ErrorContext, "the egress meter is set already";
        }
        tenants_used = True;
        egress_meter = meter;
    }

    #! Sets the host's resolver of the tenant context of a connection
    /** Every call of the module into an app's code for sandboxed code (a data provider of a connection, its options,
        types and allowed values, and its connection's OAuth hooks) is made by the runner, in the tenant's own
        program, with the context that the resolver returns for the connection; the module decides itself whether the
        calling code is sandboxed.  The resolver is called as <tt>resolve(AbstractConnection conn)</tt> and returns a
        @ref TypeScriptActionInterface::TsTenantContext "TsTenantContext" hash, or @ref nothing, in which case the call
        is refused, as it is when no resolver is set: the call never runs outside the runner.

        The resolver is also asked for every call of trusted code that has a connection: a host makes calls for a
        tenant's connection from its own threads (a REST handler, a flow or test engine), which no sandbox governs.  A
        context means that the connection is a tenant's, and the call is made by the runner in the tenant's program as
        well; for @ref nothing the call is trusted and runs in the full runtime.  The resolver therefore decides from
        the connection itself (who owns it), never from the calling thread; a tenant's event actions are refused on
        trusted threads too.

        A connection that trusted code creates is given to the resolver before it exists, if its app calls a function
        in the constructor: see @ref typescriptactioninterface_connection_owner for the configuration keys that tell
        its owner.

        @anchor typescriptactioninterface_tenant_hooks_order
        A host that sets one of the hooks for tenants (setConnectionUpdateHandler(), setEgressMeter(),
        setEgressPolicy(), setTenantLimits() or setTrustedCallSandbox()) has tenants: from then on, as long as no
        resolver is set, every connection is refused when trusted code uses it through this module's data providers
        and calls, and already when trusted code creates it if its app has a function that runs at the creation (a
        post-auth function, for a connection without an OAuth2 grant) (\c TS-TENANT-HOOK-MISSING), as its owner is
        not known; restricted code that uses a connection under its own sandbox gets its client.  A host that
        uses the single setters therefore sets the resolver first; setHostHooks() and the hooks of
        DataProvider::setModuleHostHooks() set it first by themselves.  A setter that refuses its value does not count.
        A host that sets none of these hooks runs every connection that no tenant marked as trusted code.

        @throw TS-TENANT-ERROR the resolver is set already, or the calling code is sandboxed
    */
    static setTenantContextResolver(code resolver) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("setTenantContextResolver");
        AutoLock al(lock);
        if (context_resolver) {
            throw ErrorContext, "the tenant context resolver is set already";
        }
        context_resolver = resolver;
    }

    #! Sets the host's handler of the connection updates of tenants' calls
    /** When the response of an app's call for sandboxed code has the key \c connection_update (token fields that
        the app refreshed), the module calls the handler on the calling thread as
        <tt>handler(AbstractConnection conn, hash<auto> update)</tt> with the plain update, and removes the key from
        the response. A cancellation or an interrupt of the caller is deferred until the handler has ended, so that a
        login that a service gives only once is stored also then; so the handler must limit its own waits, for example
        for a database: until it returns, the caller cannot be stopped. An error of the handler is logged with the names
        of the options. If no handler is set, a call that returned an update fails with \c TS-TENANT-ERROR.

        An app can also set \c connection_update on an error that it throws or returns, or with which its promise is
        rejected or fulfilled. The same handler receives the plain options, without TLS options, and the caller
        receives the original action error without the update. If storage fails, the module logs only option names. If
        the time or memory limit of the call ends it after the app has given its response or this error, the handler
        receives the options as well, and the caller receives the error of the limit; a call that a limit ends before
        supplies no update. A call through exec() has no connection object and cannot hand over the update on failure.

        @throw TS-TENANT-ERROR the handler is set already, or the calling code is sandboxed
    */
    static setConnectionUpdateHandler(code handler) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("setConnectionUpdateHandler");
        AutoLock al(lock);
        if (update_handler) {
            throw ErrorContext, "the connection update handler is set already";
        }
        tenants_used = True;
        update_handler = handler;
    }

    #! Makes a call of the module into an app's code for sandboxed code: the module's single entry for it
    /** Called by TypeScriptActionDataProviderBase::execAsyncValueArgs() for every call when the calling code is
        sandboxed; the call is made by the runner in the tenant's own program, with the tenant context that the host's
        resolver returns for the connection of the call, or refused (\c TS-TENANT-ERROR). An update on failure,
        including one from a search or a later block, goes to the handler set by setConnectionUpdateHandler().

        @param src the object that makes the call: a data provider or a connection of the module, or its REST client
        @param api the call
        @param args the arguments of the call; plain data only (see @ref tenant_plain_data "the plain-data rule")

        @throw TS-TENANT-ERROR the call has no connection or no tenant context, or \a args or the context that the
        host's resolver gives contains a value that is not plain data: an object, a closure, a call reference or a
        reference (at any depth; args: \c path and \c type)
        @throw APP-SANDBOX-ACCESS-DENIED the calling code is restricted and may not use the app
    */
    static auto dispatch(*object src, hash<AsyncCallInfo> api, *softlist<auto> args) [dom=PROCESS_CONTROL] {
        # the records function that a search returned: the runner's own closure over the records it read, which
        # gives its arguments to no program; it is called with a copy too, as the function is the caller's to give.  It
        # does not count as a call of the tenant, so its arguments have a small limit of their own
        if (api.type == "get_records") {
            hash<TsPlainCount> count = TenantActionRunner::newPlainCount(MaxContextSize);
            *list<auto> call_args = TenantActionRunner::plainCopyMembers(args, "args", \count);
            return call_function_args(api.async_call, call_args);
        }
        # also for a provider that the caller got from other code, or before the app was registered again; the calls
        # of host code that a sandbox governs, but does not restrict, are not refused
        if (SandboxManager::isRestricted()) {
            TsaiProcessState::Internal.checkAppAccess(api.app);
            # the caller can have made the hash of the call itself: the app of the registered function counts, too
            if ((*string app = TsaiProcessState::acmap{api.key}.app) && app != api.app) {
                TsaiProcessState::Internal.checkAppAccess(app);
            }
        }
        if (api.unlimited) {
            throw ErrorContext, sprintf("%s: events are not available to sandboxed code", api.label);
        }
        *AbstractConnection conn = TenantActionRunner::getCallConnection(src);
        if (!conn) {
            throw ErrorContext, sprintf("%s: the call of sandboxed code has no connection", api.label);
        }
        *code resolver;
        {
            AutoLock al(lock);
            resolver = context_resolver;
        }
        if (!resolver) {
            throw ErrorContext, sprintf("%s: no tenant context resolver is set for calls of sandboxed code",
                api.label);
        }
        # the owner that the connection was created with decides, as for a call of trusted code
        *hash<auto> rctx = TsaiProcessState::Internal.resolveTenant(resolver, conn);
        if (!rctx) {
            throw ErrorContext, sprintf("%s: connection %y has no tenant context", api.label, conn.name);
        }
        # the caller's isolation domain is checked first, with the tenant alone, so that an error about the
        # context of another tenant's connection tells the caller nothing of it
        if (rctx.tenant.typeCode() != NT_STRING || !rctx.tenant.val()) {
            throw ErrorContext, "the context has no tenant";
        }
        TenantActionRunner::checkCallerDomain(new V8::SandboxCapture(), <TsTenantContext>{"tenant": rctx.tenant});
        hash<TsPlainCount> used = TenantActionRunner::newPlainCount();
        hash<TsTenantContext> ctx = TenantActionRunner::tenantContext(rctx, \used);
        # plain data only, copied when the call has its place: the call runs as trusted code, and only the copy is used;
        # each argument is checked for depth as a value of its own, as the arguments are when the call enters the
        # program, and all the values of the call are counted together, however many arguments the caller gives
        # (qoretechnologies/qore#9266)
        return TenantActionRunner::runTenantCall(conn, ctx, api, *list<auto> sub () {
            return TenantActionRunner::plainCopyMembers(args, "args", \used);
        });
    }

    #! Returns @ref True if the calling code is the main system's own code, whose calls are those of trusted code
    /** It is the host's own code that a sandbox governs (isHostCode()), and it could do with JavaScript itself all that
        an app's function does in the full runtime, which no sandbox controls:
        - its parse options do not refuse uncontrolled APIs, embedded logic, external processes, the network or the file
          system; they may refuse process control.  An object that the host lent to the code (a data provider, a
          connection) lends it nothing here: it lends the network only for its own requests, not for an app's function
        - no sandbox that governs it restricts connections or the file system, or denies binds.  A sandbox whose policy
          for binds is not set does not count here

        Code that a sandbox governs cannot loosen one of these conditions for itself: it cannot change the sandbox that
        the host gave it, and a sandbox that it adds only restricts it more.

        Without isolation domains in the %Qore library, a tenant's code that may use uncontrolled APIs could not be told
        from the host's, so no code is the main system's then.
    */
    private:internal static bool isHostCaller() {
        return TenantActionRunner::isHostWithoutLimits()
            && !SandboxManager::isLentToRestricted(DOM_UNCONTROLLED_API | DOM_EMBEDDED_LOGIC | DOM_EXTERNAL_PROCESS);
    }

    #! Returns @ref True if the calling code is the host's own, a sandbox governs it, and it has no limits for its I/O
    /** The limits are those of each sandbox that governs the code, for connections, binds and the file system, and the
        parse options that refuse the network or the file system.  The other parse options do not count here; see
        isHostCaller() for the code whose calls are made as those of trusted code
    */
    private:internal static bool isHostWithoutLimits() {
        if (!TenantActionRunner::isHostCode() || !V8::SandboxCapture::hasIsolationDomains()
            || SandboxManager::isLentToRestricted(DOM_NETWORK | DOM_FILESYSTEM)) {
            return False;
        }
        foreach hash<auto> policy in (SandboxManager::getGoverningPolicies()) {
            hash<auto> net = policy.network;
            hash<auto> fs = policy.filesystem;
            if (net.default_policy != "allow" || net.allowed_ranges_count || net.denied_ranges_count
                || net.allowed_ports || net.bind_policy == "deny" || fs.default_policy != "allow" || fs.sandbox_root
                || fs.allowed_paths || fs.denied_paths) {
                return False;
            }
        }
        return True;
    }

    #! Returns @ref True if no sandbox governs the calling code, but its parse options refuse what an app's code needs
    /** Such code is trusted: the module starts, updates and stops an event provider for it with its own rights, which
        the thread of an event function keeps, and not with those of the parse options
    */
    private:internal static bool isLimitedByOptions() {
        return !SandboxManager::isSandboxed() && SandboxManager::isLentToRestricted(DOM_PROCESS_CONTROL
            | DOM_THREAD_CONTROL | DOM_UNCONTROLLED_API | DOM_EMBEDDED_LOGIC | DOM_EXTERNAL_PROCESS | DOM_NETWORK
            | DOM_FILESYSTEM);
    }

    #! Makes a call of the main system's own code, which a sandbox governs, as a call of trusted code is made
    /** Called by TypeScriptActionDataProviderBase::execAsyncValueArgs() if isHostCaller() returns
        @ref Qore::True "True": the services, jobs and workflows of a host's main system call the actions of the
        apps in the current process, although their parse options do not allow process control.  A tenant's
        code never gets here.

        The connection decides as for each call of trusted code (dispatchTrusted()): the app's function for a tenant's
        connection runs in the tenant's own program, under the sandbox that the host gives for it.

        The function of the call is the registered one, which is found by its key; the calling code cannot give one.

        @param src the object that makes the call: a data provider or a connection of the module, or its REST client
        @param api the call; only its key and its type are used
        @param args the arguments of the call; plain data only (see @ref tenant_plain_data "the plain-data rule")

        @return the answer as plain data; for a search a function that returns the next records as plain data

        @throw TS-TENANT-ERROR the calling code is not the main system's own (isHostCaller()), the call is not a
        registered one, it is an event function, or \a args contains a value that is not plain data (args: \c path and
        \c type)
    */
    private:internal static auto dispatchHost(*object src, hash<AsyncCallInfo> api, *softlist<auto> args) {
        if (!TenantActionRunner::isHostCaller()) {
            throw ErrorContext, "the calling code is not the main system's own";
        }
        # the main system's own calls have no limit of the size; a call for a tenant's connection gets the tenant's in
        # dispatchTrusted()
        hash<TsPlainCount> used = <TsPlainCount>{"max_bytes": 0};
        *list<auto> call_args = TenantActionRunner::plainCopyMembers(args, "args", \used);
        if (api.type == "get_records") {
            # the function that a search returned below; it is called here with the rights of the caller, as the
            # function is the caller's to give
            return call_function_args(api.async_call, call_args);
        }
        *hash<AsyncCallInfo> call = TsaiProcessState::acmap{api.key};
        if (!call) {
            throw ErrorContext, "the call is not a registered one";
        }
        if (call.unlimited) {
            throw ErrorContext, sprintf("%s: events are not available to sandboxed code", call.label);
        }
        # waited for here, where the caller can be interrupted
        if (call.type != "search_records" && TsaiProcessState::needsServerStart()
                && !TenantActionRunner::isTenantSource(src)) {
            TsaiProcessState::waitForServer();
        }
        return call_function(host_call, src, call, call_args);
    }

    #! Raises an error without the ones that came with it, if there are any, and a stop that is still pending as it is;
    #! otherwise the caller raises the error again
    /** An error that is raised while another one is handled, for example in an \c on_error statement, comes with that
        one.  @c rethrow keeps such errors with their arguments, which can have live objects.  The log has the code and
        the place of each; not the texts, as an app can write a login in one
    */
    private:internal static checkFurtherErrors(hash<ExceptionInfo> ex) {
        if (ex.next) {
            list<string> places = ();
            for (*hash<ExceptionInfo> e = ex; e; e = e.next) {
                places += sprintf("%s at %s:%d", e.err, e.file, e.line);
            }
            try {
                TSAI::error("several errors in a call of the main system's code: %s", places.join(", "));
            } catch () {
                # an error of the host's logger, which can be the reason for a further error, is not the caller's
            }
        }
        # the argument of a stop is plain data already, and must not be a copy
        TSAI::raiseStop(ex);
        if (ex.next) {
            throw ex.err, ex.desc, TenantActionRunner::plainData(ex.arg);
        }
    }

    #! Makes a registered call for the main system's own code; runs as trusted code (see init())
    /** No live object leaves the call: its answer and the argument of its error are plain data
    */
    private:internal static auto execHostCall(*object src, hash<AsyncCallInfo> call, *softlist<auto> args) {
        *bool host_call_before = _ts_host_call;
        _ts_host_call = True;
        on_exit _ts_host_call = host_call_before;
        try {
            if (call.type != "search_records") {
                return TenantActionRunner::plainData(TypeScriptActionDataProviderBase::execAsyncValueArgs(src, call,
                    args));
            }
            # a search that the process server does not make (searchHost()): the function that reads the records exists
            # only in this process, in a program of the in-process pool if the host uses it
            auto rv;
            if (TSAI::checkInProcessServer()) {
                rv = TypeScriptActionDataProviderBase::execAsyncValueArgs(src, call, args);
            } else {
                bool tenant;
                rv = TenantActionRunner::dispatchTrusted(src, call, args, \tenant);
                if (!tenant) {
                    rv = TypeScriptActionDataProviderBase::execAsyncValueDirect(NOTHING, call, args);
                }
            }
            if (!rv.callp()) {
                return;
            }
            call.type = "get_records";
            call.label += " (records)";
            call.async_call = rv;
            return TenantActionRunner::hostRecords(call);
        } catch (hash<ExceptionInfo> ex) {
            TenantActionRunner::checkFurtherErrors(ex);
            rethrow ex.err, ex.desc, TenantActionRunner::plainData(ex.arg);
        }
    }

    #! Returns the function that reads the records of a search of the main system's own code
    /** The function of the app stays in it; the caller gets only the records
    */
    private:internal static code hostRecords(hash<AsyncCallInfo> call) {
        return auto sub (auto cctx, auto block_size) {
            if (SandboxManager::isSandboxed() && !TenantActionRunner::isHostCaller()) {
                throw ErrorContext, "the calling code is not the main system's own";
            }
            hash<TsPlainCount> used = <TsPlainCount>{"max_bytes": 0};
            return call_function(host_records_call, call,
                TenantActionRunner::plainCopyMembers((cctx, block_size), "args", \used));
        };
    }

    #! Reads the next records of a search of the main system's own code; runs as trusted code (see init())
    private:internal static auto readHostRecords(hash<AsyncCallInfo> call, list<auto> args) {
        try {
            return TenantActionRunner::plainData(TypeScriptActionDataProviderBase::execAsyncValueDirect(NOTHING, call,
                args));
        } catch (hash<ExceptionInfo> ex) {
            TenantActionRunner::checkFurtherErrors(ex);
            rethrow ex.err, ex.desc, TenantActionRunner::plainData(ex.arg);
        }
    }

    #! Makes a search of the main system's own code in the process server, as a search of trusted code is made
    /** Called by the data provider of a table for each search that is not a tenant's

        @param src the data provider
        @param conn the provider's connection, if any; its options are read only if the caller is the main system's own
        @param block_size the number of records in a block
        @param where_cond the search criteria
        @param search_options the search options
        @param cctx the context of the search
        @param call_limit the time limit of the app's calls, if it has one: the child process applies it to each block

        @return the search, or @ref nothing if the process server does not make it: the calling code is not the main
        system's own (isHostCaller()), there is no connection, it is a tenant's, or the server is not used

        @throw TS-TENANT-ERROR an argument contains a value that is not plain data
    */
    private:internal static *AbstractDataProviderBulkRecordInterface searchHost(
            TypeScriptActionRecordBasedDataProvider src, *AbstractConnection conn, int block_size,
            *hash<DataProviderExpression> where_cond, *hash<auto> search_options, hash<DataContextInfo> cctx,
            *date call_limit) {
        if (!conn || _ts_tenant_calls || !TenantActionRunner::isHostCaller()) {
            return;
        }
        # as in dispatchHost(); a search for a tenant's connection is not made here
        hash<TsPlainCount> used = <TsPlainCount>{"max_bytes": 0};
        list<auto> args = TenantActionRunner::plainCopyMembers((conn.getRealOptions(), where_cond, search_options,
            cctx), "args", \used);
        # waited for here, where the caller can be interrupted
        if (TsaiProcessState::needsServerStart() && !TenantActionRunner::isTenantSource(src)) {
            TsaiProcessState::waitForServer();
        }
        *TypeScriptBulkRecordProxyInterface search = call_function(host_search_call, src, conn.name, args[0] ?? {},
            block_size, args[1], args[2] ?? {}, args[3], call_limit);
        if (!search) {
            return;
        }
        # the code and the text of the first error, with which the search has ended
        *hash<auto> failure;
        return new HostBulkRecordInterface(src, search.getBlockSize(), auto sub () {
            if (SandboxManager::isSandboxed() && !TenantActionRunner::isHostCaller()) {
                throw ErrorContext, "the calling code is not the main system's own";
            }
            if (failure) {
                throw failure.err, failure.desc;
            }
            # the app has moved on when a call ends early, for example as its thread is cancelled: the search has
            # failed until the block is there, or the next call would leave the block out without an error
            failure = {"err": "SEARCH-ERROR", "desc": "an earlier call of this search did not end normally"};
            try {
                *hash<auto> rv = call_function(host_block_call, search);
                remove failure;
                return rv;
            } catch (hash<ExceptionInfo> ex) {
                if (ex.err == "MAX-RECORDS-EXCEEDED" || ex.err == "NO-DATA") {
                    # raised by the class of all searches when the block has arrived; they do not end a search
                    remove failure;
                } else if (!inlist(ex.err, TsaiProcessState::StopErrors)) {
                    # the codes of a call that was stopped would tell a later caller that it is stopped itself, or that
                    # it has reached a limit of its sandbox
                    failure = {"err": ex.err, "desc": ex.desc};
                }
                rethrow;
            }
        }, sub () {
            # any code can let go of the search
            call_function(host_release_call, search);
        });
    }

    #! Starts a search of the main system's own code in the process server; runs as trusted code (see init())
    private:internal static *TypeScriptBulkRecordProxyInterface startHostSearch(
            TypeScriptActionRecordBasedDataProvider src, string conn_name, hash<auto> conn_opts, int block_size,
            *hash<auto> where_cond, hash<auto> search_options, hash<auto> cctx, *date call_limit) {
        *bool host_call_before = _ts_host_call;
        _ts_host_call = True;
        on_exit _ts_host_call = host_call_before;
        try {
            if (TSAI::checkInProcessServer() || TenantActionRunner::isTenantSource(src) || !TSAI::checkServer()) {
                return;
            }
            return new TypeScriptBulkRecordProxyInterface(block_size, src, conn_name, conn_opts,
                cast<*hash<DataProviderExpression>>(where_cond), search_options, cast<hash<DataContextInfo>>(cctx),
                call_limit);
        } catch (hash<ExceptionInfo> ex) {
            TenantActionRunner::checkFurtherErrors(ex);
            rethrow ex.err, ex.desc, TenantActionRunner::plainData(ex.arg);
        }
    }

    #! Reads the next records of a search in the process server; runs as trusted code (see init())
    private:internal static *hash<auto> readHostBlock(TypeScriptBulkRecordProxyInterface search) {
        try {
            return TenantActionRunner::plainData(search.getValue());
        } catch (hash<ExceptionInfo> ex) {
            TenantActionRunner::checkFurtherErrors(ex);
            rethrow ex.err, ex.desc, TenantActionRunner::plainData(ex.arg);
        }
    }

    #! Gives the process of a search back to the server; runs as trusted code (see init())
    private:internal static endHostSearch(TypeScriptBulkRecordProxyInterface search) {
        delete search;
    }

    #! Makes a call of trusted code for a tenant's connection in the tenant's own program, if the host says so
    /** Called by TypeScriptActionDataProviderBase::execAsyncValueArgs() for every call of trusted code: a host can
        make calls for a tenant's connection from its own trusted threads (a REST handler, a test engine, a flow
        engine), which no sandbox governs.  The host's resolver decides from the connection alone: a tenant context
        means the connection is a tenant's, and the call is made by the runner in the tenant's own program, whatever
        the calling thread, with its requests under the host's sandbox for it (setTrustedCallSandbox()); without a
        connection, or for a connection that the resolver gives no context, the call is trusted and made as before.

        The call fails closed: a connection that its host marked as a sandboxed caller's (\c internal_info.sandboxed)
        never runs trusted.  Its call is refused (\c TS-TENANT-HOOK-MISSING) when no resolver is set, as when the
        host has not given its hooks to a module loaded after its startup; it is refused (\c TS-TENANT-ERROR) when the
        resolver gives it no context.  A tenant's call is refused (\c TS-TENANT-HOOK-MISSING) when the host has given
        no sandbox for the tenant calls of trusted code.

        @param src the object that makes the call: a data provider or a connection of the module, or its REST client
        @param api the call
        @param args_arg the arguments of the call; for a tenant's call, plain data only (see
        @ref tenant_plain_data "the plain-data rule"); a call that is not a tenant's is not changed
        @param tenant set to @ref True if the call was a tenant's and made here

        @return the return value of the call, if \a tenant is set

        @throw TS-TENANT-ERROR the calling code is sandboxed, the resolver gives a connection marked as a sandboxed
        caller's no context, or, for a tenant's call, \a args_arg or the context contains a value that is not plain
        data: an object, a closure, a call reference or a reference (at any depth; args: \c path and \c type)
    */
    static auto dispatchTrusted(*object src, hash<AsyncCallInfo> api, *softlist<auto> args_arg,
            reference<bool> tenant) [dom=PROCESS_CONTROL] {
        # for trusted code only: it runs the call under the host's sandbox for the connection's tenant, with no
        # caller's isolation domain to check, so sandboxed code is refused (qoretechnologies/qore#7227)
        TenantActionRunner::checkTrusted("dispatchTrusted");
        tenant = False;
        # the records function that a search returned is called as it is: the runner's closure if the search was a
        # tenant's
        if (api.type == "get_records") {
            return;
        }
        # a data provider that a tenant's code made: its call is made for a tenant's connection or not at all
        bool tenant_provider = TsaiProcessState::Internal.baseIsTenantProvider(src);
        *AbstractConnection conn = TenantActionRunner::getCallConnection(src);
        if (!conn) {
            if (tenant_provider) {
                tenant = True;
                throw ErrorContext, sprintf("%s: the data provider was created by sandboxed code and has no connection; "
                    "the call is refused", api.label);
            }
            return;
        }
        *hash<auto> ctx = TenantActionRunner::getTrustedContext(conn, api.label, \tenant, tenant_provider);
        if (!ctx) {
            return;
        }
        if (api.unlimited) {
            throw ErrorContext, sprintf("%s: events are not available for a tenant's connection %y", api.label,
                conn.name);
        }
        # plain data only: a tenant's call runs as trusted code, and only the copies are used
        # (qoretechnologies/qore#9266)
        hash<TsPlainCount> used = TenantActionRunner::newPlainCount();
        hash<TsTenantContext> tctx = TenantActionRunner::tenantContext(ctx, \used);
        # the requests of the call are made under the host's sandbox for the tenant
        V8::SandboxCapture capture = TenantActionRunner::runInTrustedSandbox(conn, tctx, api.label,
            V8::SandboxCapture sub () { return new V8::SandboxCapture(); });
        # the arguments are copied when the call has its place; the call counts for the tenant of the connection
        return TenantActionRunner::runTenantCall(conn, tctx, api, *list<auto> sub () {
            return TenantActionRunner::plainCopyMembers(args_arg, "args", \used);
        }, capture);
    }

    #! Returns a new client of a connection for requests that the module makes itself
    /** An action that is described by a schema, a generic API call and a REST value list are sent by the module and not
        by a function of the app.  The rules of the connection's tenant hold for them too: for trusted code, the client
        of a tenant's connection is created under the host's sandbox for the tenant (setTrustedCallSandbox()), which
        governs the client as long as it exists: its requests, the redirects and logins that it makes, and its new
        connections.  The host's resolver decides whose the connection is, as for dispatchTrusted(), and the call fails
        closed in the same cases.

        The client of the host's own connection is created by the connection alone, and so is that of restricted code,
        which its own sandbox governs.  If the host has set neither the resolver nor the sandbox, this is also the case
        for a connection that restricted code made: the sandbox of that code governs the connection and its client.

        A data provider that a tenant's code created, or gave a connection that has no owner, gets a client of a
        tenant's connection or none, as its calls are made by dispatchTrusted().  This also holds for the provider of a
        whole app that a tenant's code gave such a connection, and for the children that it returns.

        @param conn the connection
        @param async if @ref True, the client for asynchronous I/O is returned
        @param connect if @ref False, the client is not connected; not used if \a async is set
        @param src the data provider that makes the requests

        @return the client

        @throw TS-TENANT-ERROR the resolver gives a connection marked as a sandboxed caller's, or the connection of a
        tenant's data provider, no context, or the host's sandbox governs nothing
        @throw TS-TENANT-HOOK-MISSING the connection or the data provider is a tenant's, but the host has not set the
        resolver or the sandbox
        @throw APP-SANDBOX-ACCESS-DENIED the connection is a tenant's, and its app cannot be used in a sandbox
    */
    static object getConnectionClient(AbstractConnection conn, bool async = False, bool connect = True,
            *object src) {
        code create = object sub () {
            return async ? conn.getAsync() : conn.get(connect);
        };
        if (SandboxManager::isRestricted() || TenantActionRunner::hasOwnRules(conn)) {
            return create();
        }
        bool tenant = False;
        string label = "requests of the connection";
        *hash<auto> ctx = TenantActionRunner::getTrustedContext(conn, label, \tenant,
            TsaiProcessState::Internal.baseIsTenantProvider(src));
        if (!ctx) {
            return create();
        }
        # the connection does not see what the calling code may not do when it is called under the host's sandbox
        TenantActionRunner::checkCallerClient(conn);
        hash<TsPlainCount> used = TenantActionRunner::newPlainCount(MaxContextSize);
        return TenantActionRunner::runInTrustedSandbox(conn, TenantActionRunner::tenantContext(ctx, \used), label,
            create);
    }

    #! Lets a connection decide if code that may not use the network or files gets a client
    /** Code whose parse options refuse the network gets no synchronous client of a connection, as this client is not
        bound to the target that the connection's creator gave.  Code whose parse options refuse files may use only a
        connection that was lent to it, with the file options that its creator gave; the files that a connection's
        options name are read with the rights of the calling code.  The connection's class has these rules, and some of
        them are checked by the client itself.  So the connection is asked for a client, which is not kept or given to
        anybody, for code with such parse options, and for restricted code if the options of the connection name files.
        Other code is not checked here

        The client does not connect.  With the options \c swagger and \c openapi3 it loads the document when it is
        created, which is a request if the document is on a server

        @param conn the connection

        @return @ref True if the connection was asked, which includes its check for restricted code

        @throw PERMISSION-DENIED the connection gives the calling code no client
        @throw FILESYSTEM-ACCESS-DENIED the sandbox of the calling code denies a file of the connection
        @throw ILLEGAL-FILESYSTEM-ACCESS the calling code may not use files, and the connection has one
    */
    static bool checkCallerClient(AbstractConnection conn) {
        if (!SandboxManager::isLentToRestricted(DOM_NETWORK | DOM_FILESYSTEM)
            && !(SandboxManager::isRestricted() && TenantActionRunner::namesFiles(conn))) {
            return False;
        }
        conn.get(False);
        return True;
    }

    #! Returns @ref True if the options of a connection name files or locations that its clients read
    private:internal static bool namesFiles(AbstractConnection conn) {
        *hash<auto> opts = (conn.opts ?? {}) + conn.getRealOptions();
        return (select AbstractConnection::FilePathOptions, opts{$1}.val()) ? True : False;
    }

    #! Returns @ref True if a connection has the rules of the restricted code that made it, and the host gives no others
    /** A host that has set a hook for tenants gives others: getTrustedContext() finds the owner of the connection, or
        refuses it if the host has set no tenant context resolver
    */
    private:internal static bool hasOwnRules(AbstractConnection conn) {
        {
            AutoLock al(lock);
            # a trusted-call sandbox marks tenants_used as well
            if (context_resolver || tenants_used) {
                return False;
            }
        }
        return TsaiProcessState::Internal.isMadeByRestrictedCode(conn);
    }

    #! Returns the context that the host's resolver gives trusted code for a connection
    /** @param conn the connection
        @param label the description of the call for errors
        @param tenant set to @ref True if the connection is a tenant's, also if an exception is raised
        @param tenant_provider @ref True if a tenant's code created the data provider that makes the call, or gave it a
        connection that has no owner: the call is made for a tenant's connection or refused

        @return the context as the resolver gives it, or @ref nothing for the host's own connection

        @throw TS-TENANT-ERROR the resolver gives no context for a connection that is marked as a sandboxed caller's, or
        for the connection of a tenant's data provider
        @throw TS-TENANT-HOOK-MISSING the connection is marked as a sandboxed caller's, or the data provider is a
        tenant's, and no resolver is set
    */
    private:internal static *hash<auto> getTrustedContext(AbstractConnection conn, string label,
            reference<bool> tenant, bool tenant_provider = False) {
        # a connection that its host marked as a sandboxed caller's: never run as trusted code
        *code resolver;
        bool used;
        {
            AutoLock al(lock);
            resolver = context_resolver;
            used = tenants_used;
        }
        bool marked = TsaiProcessState::Internal.isTenantMarked(conn, exists resolver) || tenant_provider;
        if (!resolver) {
            # a host that uses tenants and has no resolver cannot tell the owner of any connection
            if (used && !marked) {
                tenant = True;
                throw ErrorHookMissing, sprintf("%s: connection %y: the host has set a hook for tenants but no tenant "
                    "context resolver (TenantActionRunner::setTenantContextResolver()), so the owner of the connection "
                    "is not known; the call is refused", label, conn.name), {"hook": "tenant_context_resolver"};
            }
            if (marked) {
                tenant = True;
                throw ErrorHookMissing, sprintf("%s: connection %y belongs to a sandboxed caller, but the host has set "
                    "no tenant context resolver (TenantActionRunner::setTenantContextResolver()); the call is refused",
                    label, conn.name), {"hook": "tenant_context_resolver"};
            }
            return;
        }
        *hash<auto> ctx = TsaiProcessState::Internal.resolveTenant(resolver, conn);
        if (!ctx) {
            if (marked) {
                tenant = True;
                if (TsaiProcessState::Internal.hasGroupKey(conn)) {
                    throw ErrorContext, sprintf("%s: connection %y is not used: its configuration has the key "
                        "\"group_namespace\", but the host gives it no tenant context", label, conn.name);
                }
                throw ErrorContext, sprintf("%s: connection %y belongs to a sandboxed caller, but the host's resolver "
                    "gives it no tenant context; the call is refused", label, conn.name);
            }
            TsaiProcessState::Internal.warnMissingOwner(conn);
            return;
        }
        tenant = True;
        return ctx;
    }

    #! Runs code of the module under the host's sandbox for a tenant
    /** @param conn the tenant's connection
        @param ctx the context of the tenant
        @param label the description of the call for errors
        @param run the code

        @return the return value of the code

        @throw TS-TENANT-ERROR the host's sandbox governs nothing; the code is not run
        @throw TS-TENANT-HOOK-MISSING the host has not set the sandbox
    */
    private:internal static auto runInTrustedSandbox(AbstractConnection conn, hash<TsTenantContext> ctx, string label,
            code run) {
        *code host_sandbox;
        {
            AutoLock al(lock);
            host_sandbox = trusted_call_sandbox;
        }
        if (!host_sandbox) {
            throw ErrorHookMissing, sprintf("%s: connection %y is a tenant's, but the host has set no sandbox for the "
                "tenant calls of trusted code (TenantActionRunner::setTrustedCallSandbox()); the call is refused",
                label, conn.name), {"hook": "trusted_call_sandbox"};
        }
        return call_function(host_sandbox, ctx, auto sub () {
            if (!(new V8::SandboxCapture()).isSandboxed()) {
                throw ErrorContext, sprintf("%s: the host's sandbox for the tenant calls of trusted code governs "
                    "nothing", label);
            }
            return run();
        });
    }

    #! Returns the next records of a search as a hash of columns with up to the given number of records
    /** The records were read in the call, in blocks of another size, until the app gave an empty answer (see
        drainRecords()).  An app's block with fewer records than asked for does not end the search: the blocks are
        joined and split as the caller asks, so that only the last result has fewer records than asked for
        (qoretechnologies/qore#10000).

        A joined result has a value for each of its records in each column of any block, also of the blocks that
        don't have the column: TenantSearchCount::pageArrived() has counted that much for every block that was read,
        before any block was joined, in the call's memory and time limits, so no join here can exceed them.

        @param blocks the blocks that were read, each a hash of columns; the blocks taken are removed
        @param pos the number of records already taken from the first block
        @param block_size the number of records asked for

        @return the records; @ref nothing if there are no more
    */
    private:internal static *hash<auto> takeRecords(reference<list<auto>> blocks, reference<int> pos,
            int block_size) {
        *hash<auto> rv;
        int count = 0;
        while (blocks && count < block_size) {
            hash<auto> block = blocks[0];
            int size = block.firstValue().lsize();
            int take = min(block_size - count, size - pos);
            if (take == size && !count && (size == block_size || blocks.size() == 1)) {
                # the whole block as it was read
                shift blocks;
                return block;
            }
            # a column is a list with a value for each record, or one value for all records of the block; the columns
            # of a joined block are lists
            hash<auto!> columns = rv ?? {};
            foreach string key in (keys (columns + block)) {
                list<auto!> column = columns{key} ?? ();
                # a column that the blocks before did not have
                for (int i = column.size(); i < count; ++i) {
                    push column, NOTHING;
                }
                auto value = block{key};
                bool is_list = value.typeCode() == NT_LIST;
                for (int i = pos; i < pos + take; ++i) {
                    push column, is_list ? value[i] : value;
                }
                columns{key} = column;
            }
            rv = columns;
            count += take;
            pos += take;
            if (pos == size) {
                shift blocks;
                pos = 0;
            }
        }
        return rv;
    }

    #! Makes the call of a tenant in the tenant's own program
    /** @param get_args returns the copies of the arguments; called when the call has its place
    */
    private:internal static auto runTenantCall(AbstractConnection conn, hash<auto> ctx, hash<AsyncCallInfo> api,
            code get_args, *V8::SandboxCapture capture) {
        date start = now_us();
        hash<TsTenantContext> tctx = cast<hash<TsTenantContext>>(ctx);
        TenantActionRunner::checkContext(tctx);
        # the functions of an action, such as its value lists and types, are refused as the action itself
        # the module calls the post-auth functions with the answer to a login
        *TenantClientScope client_scope;
        if (api.type == "post_auth" || api.type == "post_auth_code") {
            client_scope = new TenantClientScope();
        }
        on_exit delete client_scope;
        if (api.action) {
            TenantActionRunner::checkActionSupported({"app": api.app, "action": api.action});
        }
        bool search = api.type == "search_records";
        auto rv = TenantActionRunner::run(tctx, api.app, start, api.key, hash<auto> sub () {
            return {
                "ctx": tctx,
                "key": api.key,
                "action": api.action,
                "args": call_function(get_args),
                "drain": search,
            };
        }, capture, api.action, conn);
        if (search) {
            # the records were read in the call; the bulk interface reads them from this closure
            list<auto> blocks = rv ?? ();
            int pos = 0;
            return auto sub (auto cctx, auto block_size) {
                return TenantActionRunner::takeRecords(\blocks, \pos, block_size);
            };
        }
        if (rv.typeCode() == NT_HASH && rv.hasKey("connection_update")) {
            TenantActionRunner::applyConnectionUpdate(conn, remove rv.connection_update);
        }
        return rv;
    }

    #! Raises an exception if the calling code may not call dispatch() or dispatchTrusted()
    /** The functional domain of the three methods is the same, so that Qore makes the same decision for them.  An action
        that sends its request before a function of the app runs calls this method before it sends anything.

        The method does nothing else: the checks of the connection, its tenant and the limits are made with the call.

        @throw INVALID-FUNCTION-ACCESS the parse options of the calling code do not allow process control
    */
    static checkDispatchAccess() [dom=PROCESS_CONTROL] {
    }

    #! Returns @ref True if a call must be made on the direct path, which gives it to dispatch() or dispatchTrusted()
    /** The module asks before it uses the process server or a cache for a call: the calls of sandboxed code and the
        calls for a tenant's connection are always made in the tenant's context, and their results are not shared

        @param src the object that makes the call: a data provider or a connection of the module, or its REST client

        @return @ref True for sandboxed code, for a connection marked as a tenant's and for a connection that the
        host's resolver gives a tenant context; an exception of the resolver is raised to the caller
    */
    static bool isTenantCall(*object src) {
        if (_ts_tenant_calls || SandboxManager::isSandboxed()) {
            return True;
        }
        return TenantActionRunner::isTenantSource(src);
    }

    #! Returns @ref True if a call can get an answer that a data provider keeps from an earlier call
    /** The answers are those of calls for connections that are not a tenant's (isTenantCall()).  The host's own code
        that a sandbox governs gets them too: it may use uncontrolled APIs and has no isolation domain.

        @param src the data provider

        @return @ref False for other sandboxed code and for a tenant's connection; an exception of the resolver is
        raised to the caller
    */
    static bool canUseKeptAnswer(object src) {
        if (_ts_tenant_calls || TenantActionRunner::isTenantCode()) {
            return False;
        }
        return !TenantActionRunner::isTenantSource(src);
    }

    #! Refuses a connection that a tenant's code gives a data provider, unless it was created as its own tenant's
    /** The provider can be one that the host uses too, whose calls are made for the connection that it has then

        @throw TS-TENANT-ERROR the calling code is a tenant's (isTenantCode()), and the connection was not created as
        its tenant's
    */
    static checkGivenConnection(AbstractConnection conn) {
        if (!TenantActionRunner::isTenantCode()) {
            return;
        }
        *code resolver;
        {
            AutoLock al(lock);
            resolver = context_resolver;
        }
        if (!TsaiProcessState::Internal.isOwnTenant(resolver, conn)) {
            throw ErrorContext, "sandboxed code can give a data provider only a connection that was created as its own "
                "tenant's";
        }
    }

    #! Returns @ref True if the host has set a tenant context resolver
    private:internal static bool hasResolver() {
        AutoLock al(lock);
        return exists context_resolver;
    }

    #! Returns, read together under the lock, whether the host has set a tenant context resolver and a hook for tenants
    /** @return a hash with the keys \c resolver and \c tenants_used
    */
    private:internal static hash<auto> getHookState() {
        AutoLock al(lock);
        return {
            "resolver": exists context_resolver,
            "tenants_used": tenants_used,
        };
    }

    #! Returns the answer of the host's tenant context resolver for a connection; @ref nothing if none is set
    private:internal static *hash<auto> callResolver(AbstractConnection conn) {
        *code resolver;
        {
            AutoLock al(lock);
            resolver = context_resolver;
        }
        if (resolver) {
            return call_function(resolver, conn);
        }
    }

    #! Returns @ref True if the calling code is a tenant's: it is restricted, or its sandbox has an isolation domain
    /** Code with an isolation domain can have a sandbox that allows uncontrolled APIs; isRestricted() is @ref False
        for it
    */
    static bool isTenantCode() {
        return SandboxManager::isRestricted()
            || (SandboxManager::isSandboxed() && (new V8::SandboxCapture()).getIsolationDomain().val());
    }

    #! Returns @ref True if the connection or the data provider of a call is a tenant's
    private:internal static bool isTenantSource(*object src) {
        if (TsaiProcessState::Internal.baseIsTenantProvider(src)) {
            return True;
        }
        *AbstractConnection conn = TenantActionRunner::getCallConnection(src);
        if (!conn) {
            return False;
        }
        *code resolver;
        bool used;
        {
            AutoLock al(lock);
            resolver = context_resolver;
            used = tenants_used;
        }
        if (TsaiProcessState::Internal.isTenantMarked(conn, exists resolver)) {
            return True;
        }
        if (!resolver) {
            # the owner is not known in a host that uses tenants: the call is refused (getTrustedContext())
            return used;
        }
        if (TsaiProcessState::Internal.resolveTenant(resolver, conn)) {
            return True;
        }
        TsaiProcessState::Internal.warnMissingOwner(conn);
        return False;
    }

    #! Returns @ref True if the calling code is the host's own, which a sandbox governs
    /** Such code may use uncontrolled APIs (SandboxManager::isRestricted()) and has no isolation domain.  It is known
        only if the host has set a tenant context resolver.
    */
    private:internal static bool isHostCode() {
        if (!SandboxManager::isSandboxed() || SandboxManager::isRestricted()
            || (new V8::SandboxCapture()).getIsolationDomain().val()) {
            return False;
        }
        AutoLock al(lock);
        return exists context_resolver;
    }

    #! Calls the post-auth function of an app for a connection of the host that the host's own code creates
    /** Called by the constructor of the connection when it has checked the owner

        @param app the name of the app
        @param type the type of the function: \c "post_auth" or \c "post_auth_code"
        @param args the arguments of the function

        @throw TS-TENANT-ERROR the calling code is not the host's own (isHostCode())
    */
    private:internal static auto callHostPostAuth(string app, string type, hash<auto> args) {
        if (!TenantActionRunner::isHostCode()) {
            throw ErrorContext, "the calling code is not the host's own";
        }
        # waited for here, where the caller can be interrupted
        if (TsaiProcessState::needsServerStart()) {
            TsaiProcessState::waitForServer();
        }
        return call_function(host_post_auth_call, app, type, args);
    }

    #! Calls the post-auth function of an app as trusted code: the function is the app's own, found by its name
    private:internal static auto execHostPostAuth(string app, string type, hash<auto> args) {
        *hash<AsyncCallInfo> call = type == "post_auth"
            ? TsaiProcessState::getPostAuthCall(app)
            : TsaiProcessState::getPostAuthCodeCall(app);
        if (!call) {
            throw ErrorContext, sprintf("app %y has no function of type %y", app, type);
        }
        *bool host_call_before = _ts_host_call;
        _ts_host_call = True;
        on_exit _ts_host_call = host_call_before;
        return TypeScriptActionDataProviderBase::getAsyncValueArgs(NOTHING, call, args);
    }

    #! Returns @ref True if the host has set a tenant context resolver
    /** @throw TS-TENANT-ERROR the calling code is sandboxed
    */
    static bool hasTenantContextResolver() [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("hasTenantContextResolver");
        AutoLock al(lock);
        return exists context_resolver;
    }

    #! Refuses sandboxed code: the module's pools and proxies run an app's code in the full runtime
    /** Sandboxed code reaches an app's code only through dispatch(); the pools and proxies refuse it, also when it
        uses them directly
    */
    static refuseSandboxed(string what) {
        if (SandboxManager::isSandboxed()) {
            throw ErrorContext, sprintf("%s cannot be used by sandboxed code; its calls are made by the tenant "
                "runner", what);
        }
    }

    #! Returns the connection of a call
    /** The member that the module's own code set is read: a subclass of the caller's can override the public methods
    */
    private:internal static *AbstractConnection getCallConnection(*object src) {
        if (src instanceof AbstractConnection) {
            return src;
        }
        if (src instanceof TypeScriptActionDataProviderBase) {
            return TsaiProcessState::Internal.baseGetCallConnection(src) ?? _thread_conn;
        }
        if (src instanceof TypeScriptAppRestClient) {
            return TsaiProcessState::Internal.clientGetConnection(src);
        }
        return _thread_conn;
    }

    #! A failure of the handler or its logger must leave the app's original error in place
    private:internal static applyErrorUpdate(*AbstractConnection conn, hash<auto> update) {
        if (!conn) {
            TenantActionRunner::logErrorUpdate("dropped", update);
            return;
        }
        try {
            TenantActionRunner::applyConnectionUpdate(conn, update);
        } catch () {
            # it is logged; the handler's exception can include the options themselves
        }
    }

    #! Logs the names of the options of an update that the host did not take; raises no error
    private:internal static logErrorUpdate(string what, hash<auto> update) {
        try {
            # Bound the names as for TLS options and escape line breaks.
            list<string> names = map $1.substr(0, MaxLoggedTlsOption), (keys update)[0..(MaxLoggedTlsOptions - 1)];
            TSAI::error("%s connection update for options %s", what, make_json(names));
        } catch () {
            # Keep the action error even when logging fails.
        }
    }

    #! Gives a connection update to the host's handler, or refuses it if no handler is set
    /** The options can have a login that the service gives only once, so a stop of the caller must not end the handler,
        which can write to a database or wait for a lock, and the module cannot see that this happened: a handler can
        catch the error of the stop itself.  So the handler is called with the cancellation deferred, and the caller is
        stopped when it has ended.  It stays on the calling thread, as the host knows the caller by the data of this
        thread.
    */
    private:internal static applyConnectionUpdate(AbstractConnection conn, auto update) {
        defer_thread_cancel(\TenantActionRunner::applyConnectionUpdateIntern(), conn, update);
    }

    #! See applyConnectionUpdate(); called with the cancellation of the thread deferred
    /** An error is logged here, as a caller that was stopped meanwhile does not get it, and could not log it after this
    */
    private:internal static applyConnectionUpdateIntern(AbstractConnection conn, auto update) {
        try {
            TenantActionRunner::callUpdateHandler(conn, update);
        } catch () {
            if (update.typeCode() == NT_HASH) {
                TenantActionRunner::logErrorUpdate("could not store", update);
            }
            rethrow;
        }
    }

    #! Calls the host's handler, or raises an exception if none is set
    private:internal static callUpdateHandler(AbstractConnection conn, auto update) {
        *code handler;
        {
            AutoLock al(lock);
            handler = update_handler;
        }
        if (!handler) {
            throw ErrorContext, sprintf("the call returned a connection update for connection %y, but no connection "
                "update handler is set", conn.name);
        }
        if (update.typeCode() == NT_HASH && (update = drop_tls_options(update, "the connection update of an app"))) {
            call_function(handler, conn, update);
        }
    }

    #! Returns the limits of the tenants' calls
    /** @throw TS-TENANT-ERROR the calling code is sandboxed
    */
    static hash<TsTenantLimits> getTenantLimits() [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("getTenantLimits");
        AutoLock al(lock);
        return limits;
    }

    #! Sets the limits of the tenants' calls
    /** Unlike the hooks, the limits can be set again by trusted code: the last limits set apply

        @throw TS-TENANT-ERROR the calling code is sandboxed, a limit is not greater than 0, or
        \c max_waiting_calls_total is less than 2
    */
    static setTenantLimits(hash<TsTenantLimits> new_limits) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("setTenantLimits");
        TenantActionRunner::checkLimits(new_limits);
        {
            AutoLock al(lock);
            tenants_used = True;
            limits = new_limits;
        }
        # a waiting call can have room now, or never get it anymore
        defer_thread_cancel(\TenantActionRunner::grantPlaces());
    }

    #! Returns how many places the calls of a tenant hold, and how many of its calls wait (trusted code only)
    /** @param tenant the tenant

        @return a hash with \c running (the calls, single polls and event sources), \c waiting (the waiting calls) and
        \c sources (how many of \c running are event sources that have started)

        @throw TS-TENANT-ERROR the calling code is sandboxed: the numbers are those of every tenant

        @since TypeScriptActionInterface 1.6
    */
    static hash<string, int> getCallCounts(string tenant) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("getCallCounts");
        AutoLock al(lock);
        *hash<TsTenantPlaces> p = places{tenant};
        return {
            "running": p.running ?? 0,
            "waiting": p ? p.queue.size() : 0,
            "sources": p.sources ?? 0,
        };
    }

    #! Calls code of the host whose calls for tenants do not wait (trusted code only)
    /** A call that the code makes on this thread and that finds no free place or program raises \c TS-TENANT-LIMIT at
        once; see @ref tenant_waiting_calls

        @param call the code; it is called without arguments

        @return the return value of the code

        @throw TS-TENANT-ERROR the calling code is sandboxed

        @since TypeScriptActionInterface 1.6
    */
    static auto callWithoutWaiting(code call) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("callWithoutWaiting");
        *bool no_wait_before = _no_wait;
        _no_wait = True;
        on_exit _no_wait = no_wait_before;
        return call_function(call);
    }

    #! Returns the catalog information of an action, with \c tenant_available telling whether tenants can run it
    /** \c tenant_available is @ref False for each action of an app that does not load for tenants; it is @ref True for
        an app that was not probed (see getAppStatus()).
        \c possibly_unavailable is set, as a hash like @ref TsTenantUnavailableAction, if the sources of the action
        name a builtin that tenants do not get: a hint, for which no call is refused.

        Code that no sandbox governs also gets the builtin that the app or the action needs, and its package, as
        \c tenant_unsupported_builtin and \c tenant_unsupported_package, and those of \c possibly_unavailable

        @param ctx the context of the call
        @param app the app
        @param action the action

        @return the information of the action, as plain data

        @throw TS-TENANT-ERROR the context is invalid or not plain data (see @ref tenant_plain_data
        "the plain-data rule"), the app or the action is unknown, or the calling code is sandboxed and its isolation
        domain is not the tenant (or the %Qore library has no isolation domains)
    */
    static hash<auto> getActionInfo(hash<TsTenantContext> ctx, string app, string action) {
        TenantActionRunner::checkStack();
        # a sandboxed caller asks only for its own tenant (qoretechnologies/qore#7227), checked on a copy of the
        # context (qoretechnologies/qore#9266)
        hash<TsPlainCount> used = TenantActionRunner::newPlainCount(MaxContextSize);
        TenantActionRunner::checkCallerDomain(new V8::SandboxCapture(),
            TenantActionRunner::tenantContext(ctx, \used));
        hash<auto> info = TenantActionRunner::getAction(app, action);
        # the reason is for the host only (qoretechnologies/qore#10359)
        bool trusted = !SandboxManager::isSandboxed();
        *hash<TsTenantAppStatus> status = TenantAppStatuses::getJudged(info.app);
        if (*hash<TsTenantUnavailableAction> h = status.possibly_unavailable{info.action}) {
            info.possibly_unavailable = trusted ? TenantActionRunner::getNeeds(h) : {};
        }
        *hash<auto> needs;
        if (status.state == AppUnavailable) {
            needs = {"builtin": status.builtin, "package": status.package};
        } else if (*hash<TsTenantUnavailableAction> h = status.unavailable_actions{info.action}) {
            needs = TenantActionRunner::getNeeds(h);
        }
        info.tenant_available = !exists needs;
        if (trusted) {
            map info{"tenant_unsupported_" + $1.key} = $1.value, needs.pairIterator(), $1.value;
        }
        return info;
    }

    #! Runs an API or record action for a tenant and returns its response as plain data
    /** Unlike dispatch(), this method has no connection object. If an API or record action fails with a
        \c connection_update, the module drops it and logs only the option names. The error carries no update.

        @param ctx the context of the call
        @param app the app
        @param action the action
        @param request the request of the action; for a record action, a hash with:
        - \c table: the table (required)
        - \c where: the search criteria (\c search, \c search-single, \c update and \c delete)
        - \c set: the fields to set (\c update; required)
        - \c records: a record or a list of records (\c create and \c upsert; required)
        - \c options: the options of the operation
        @param request_options the request options of an API action

        @return the response, as plain data; a hash response of an API action can have the key \c connection_update
        with token fields that the action refreshed, which the caller applies to its connection itself; for a record
        action: the list of records found (\c search), the record found or nothing (\c search-single), the records
        created (\c create), the result of each record (\c upsert), or the number of records changed (\c update and
        \c delete); a record action reads or writes at most the tenant's limit of records (\c TS-TENANT-LIMIT with
        <tt>limit: "records"</tt>).  A call that ends with an error gives no \c connection_update, also if the app has
        renewed a login

        @note \a ctx, \a request and \a request_options are plain data only (see
        @ref tenant_plain_data "the plain-data rule"): no object, closure, call reference or reference, also not a
        closure of the calling tenant's own, and they are copied when the call enters; a sandboxed caller can call
        this method for its own tenant only (its sandbox's isolation domain), and is refused when the %Qore library
        has no isolation domains

        @throw TS-TENANT-ERROR the context is invalid, the app or the action is unknown, the calling code is
        sandboxed and its isolation domain is not the tenant (or isolation domains are not available), or \a ctx,
        \a request or \a request_options contains a value that is not plain data: an object, a closure, a call
        reference or a reference (at any depth; args: \c path and \c type); the call is refused before it starts
        @throw TS-TENANT-TIMEOUT the call's time limit expired; see @ref tenant_time_limits for the args
        @throw TS-TENANT-EGRESS-DENIED a request of the action was refused
        @throw TS-TENANT-LIMIT the tenant's memory limit was exceeded, or the call waited in vain for a free place or
        program, or could not wait; see @ref tenant_waiting_calls for the args
        @throw TS-TENANT-CANCELLED the runner was shut down while the call waited
        @throw TS-TENANT-APP-UNSUPPORTED the app does not load for tenants or needs a Node.js builtin
        unavailable to tenants
        @throw TS-TENANT-ACTION-ERROR the action failed
    */
    static auto exec(hash<TsTenantContext> ctx, string app, string action, auto request, *hash<auto> request_options) {
        date start = now_us();
        TenantActionRunner::checkStack();
        # all the values of the call are counted together for its limits
        hash<TsPlainCount> used = TenantActionRunner::newPlainCount();
        # a sandboxed caller runs actions only for its own tenant, checked before anything else of the call
        hash<auto> caller = TenantActionRunner::getCaller(ctx, \used);
        hash<auto> info = TenantActionRunner::getAction(app, action);
        TenantActionRunner::checkActionSupported(info);
        # plain data only, copied once when the call has its place: the call runs as trusted code, and only the copies
        # are used, so that no later change of the caller's variables reaches it (qoretechnologies/qore#9266)
        code get_values = hash<auto> sub () {
            hash<TsTenantContext> c = TenantActionRunner::getContext(caller, ctx, \used);
            return {
                "ctx": c,
                "request": TenantActionRunner::plainCopy(request, "request", \used),
                "request_options": TenantActionRunner::plainCopy(request_options, "request_options", \used),
            };
        };
        switch (info.action_code) {
            case DPAT_API:
                string key = sprintf("app-%s-%s-api_function", info.app, info.action);
                auto rv = TenantActionRunner::run(caller.limited, info.app, start, key, hash<auto> sub () {
                    hash<auto> v = call_function(get_values);
                    return {
                        "ctx": v.ctx,
                        "action": info.action,
                        "key": key,
                        "args": (v.request, v.request_options, TenantActionRunner::getDataContext(v.ctx)),
                    };
                }, NOTHING, info.action);
                if (rv.typeCode() == NT_HASH && rv.connection_update.typeCode() == NT_HASH) {
                    rv.connection_update = drop_tls_options(rv.connection_update, "the connection update of an app");
                }
                return rv;
            case DPAT_FIND:
            case DPAT_FIND_SINGLE:
            case DPAT_CREATE:
            case DPAT_UPDATE:
            case DPAT_UPSERT:
            case DPAT_DELETE:
                return TenantActionRunner::run(caller.limited, info.app, start, NOTHING, hash<auto> sub () {
                    hash<auto> v = call_function(get_values);
                    return {
                        "ctx": v.ctx,
                        "action": info.action,
                        "record": TenantActionRunner::getRecordRequest(info.action_code, v.request),
                    };
                }, NOTHING, info.action);
        }
        throw ErrorContext, sprintf("action %y of app %y is not an API or record action", action, app);
    }

    #! Returns the builtin and the package that an action needs, each only if it is set
    private:internal static hash<auto> getNeeds(hash<TsTenantUnavailableAction> h) {
        hash<auto> rv = {};
        map rv{$1.key} = $1.value, h.pairIterator(), exists $1.value;
        return rv;
    }

    #! Returns the status of an app for tenants
    /** The status is read from a table: no app is loaded, no program is made and no file is read, and the call never
        waits for a probe, so it can be made on any thread.

        Trusted code can also read it while it serves the request of a workspace.  While a sandbox governs the thread,
        the status has neither \c builtin nor \c package nor \c error.  \c unavailable_actions and
        \c possibly_unavailable have only the names of the actions, \c refused_at_runtime is empty, and \c probed is
        not set if a call found that the app is unavailable.

        A host offers an app if its state is @ref AppAvailable.  The module itself makes the calls of an app that was
        not probed: the host decides if it offers such an app.

        @param app the name of the app

        @return the status, or @ref nothing if the name is not the one of a TypeScript app

        @throw TS-TENANT-ERROR the calling code is the code of a sandboxed %Program

        @par Example
        @code{.py}
        background sub () {
            try {
                TenantActionRunner::probeApps(app);
            } catch (hash<ExceptionInfo> ex) {
                # the app has the status from before the probe
                log("cannot probe %y: %s: %s", app, ex.err, ex.desc);
            }
            # to the other processes, over the host's own channel
            publish(TenantActionRunner::getAppStatus(app));
        }();
        @endcode

        @see
        - getAppStatuses()
        - getAppStatusGeneration()
        - probeApps()

        @since TypeScriptActionInterface 1.5.3
    */
    static *hash<TsTenantAppStatus> getAppStatus(string app) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkStatusCaller("getAppStatus");
        *hash<TsTenantAppStatus> rv = TenantAppStatuses::get(app);
        return rv && SandboxManager::isSandboxed() ? TenantActionRunner::withoutReasons(rv) : rv;
    }

    #! Returns the statuses of all TypeScript apps for tenants, by the name of the app
    /** All of them are of the same moment; see getAppStatus()

        @throw TS-TENANT-ERROR the calling code is the code of a sandboxed %Program

        @since TypeScriptActionInterface 1.5.3
    */
    static hash<string, hash<TsTenantAppStatus>> getAppStatuses() [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkStatusCaller("getAppStatuses");
        hash<string, hash<TsTenantAppStatus>> rv = TenantAppStatuses::getAll();
        if (SandboxManager::isSandboxed()) {
            map rv{$1} = TenantActionRunner::withoutReasons(rv{$1}), keys rv;
        }
        return rv;
    }

    #! Returns a number of the process that grows with every change of an app's status, and with nothing else
    /** A host that reads it from time to time sees if it has to read the statuses again.  A probe changes it too, so a
        change is no reason to start one

        @throw TS-TENANT-ERROR the calling code is the code of a sandboxed %Program

        @see getAppStatus()

        @since TypeScriptActionInterface 1.5.3
    */
    static int getAppStatusGeneration() [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkStatusCaller("getAppStatusGeneration");
        return TenantAppStatuses::getGeneration();
    }

    #! Forgets what is known of apps, for example after their files were changed: they are @ref AppUnprobed then
    /** The result of a probe that runs is discarded

        @param apps the apps; if not given, all of them; a name that is not the one of a TypeScript app is ignored

        @return the new generation (see getAppStatusGeneration())

        @throw TS-TENANT-ERROR the calling code is sandboxed

        @since TypeScriptActionInterface 1.5.3
    */
    static int invalidateAppStatuses(*softlist<string> apps) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("invalidateAppStatuses");
        return TenantAppStatuses::reset(apps ?? TenantAppStatuses::getNames());
    }

    #! Refuses the code of a sandboxed %Program: trusted code can read the statuses while it serves such code
    private:internal static checkStatusCaller(string what) {
        if (SandboxManager::isCallingCodeSandboxed()) {
            throw ErrorContext, sprintf("%s() cannot be called by sandboxed code", what);
        }
    }

    #! Returns a status without what is for host code only that no sandbox governs
    private:internal static hash<TsTenantAppStatus> withoutReasons(hash<TsTenantAppStatus> status) {
        remove status.builtin;
        remove status.package;
        remove status.error;
        map status.unavailable_actions{$1} = <TsTenantUnavailableAction>{}, keys status.unavailable_actions;
        map status.possibly_unavailable{$1} = <TsTenantUnavailableAction>{}, keys status.possibly_unavailable;
        # these tell what the calls of other tenants did, or when
        status.refused_at_runtime = ();
        if (status.source == "call") {
            remove status.probed;
        }
        return status;
    }

    #! Refuses the calls of an app that does not load for tenants; can be called with any lock held
    private:internal static checkAppAvailable(string app) {
        if (TenantAppStatuses::getJudged(app).state == AppUnavailable) {
            throw ErrorUnsupported, TenantActionRunner::getAppRefusal(app), TenantActionRunner::getRefusalArg(app);
        }
    }

    #! Returns the args of a refusal before the function of a call is called
    /** If the module has made a client of the connection for the call, it can have logged in (see TenantClientScope)
    */
    private:internal static hash<auto> getRefusalArg(string app, *string action) {
        hash<auto!> rv = {"app": app};
        if (action) {
            rv.action = action;
        }
        rv.started = TenantClientScope::isActive();
        if (rv.started) {
            rv.requests_sent = 0;
        }
        return rv;
    }

    #! Returns the text of the refusal of an app, whatever the reason
    /** The reason is for the host: it is in its log and in the result of probeApps() (qoretechnologies/qore#10359)
    */
    private:internal static string getAppRefusal(string app) {
        return sprintf("app %y is not available for tenants", app);
    }

    #! Refuses an action that is known to need a builtin that tenants do not get
    private:internal static checkActionSupported(hash<auto> info) {
        if (exists TenantAppStatuses::getJudged(info.app).unavailable_actions{info.action}) {
            throw ErrorUnsupported, sprintf("action %y of app %y is not available for tenants", info.action, info.app),
                TenantActionRunner::getRefusalArg(info.app, info.action);
        }
    }

    #! Validates the request of a record action; returns it as the plain data of the call
    private:internal static hash<auto> getRecordRequest(int code, auto request) {
        if (request.typeCode() != NT_HASH || request.table.typeCode() != NT_STRING || !request.table.val()) {
            throw ErrorContext, "the request of a record action is a hash with the table (\"table\")";
        }
        hash<auto> rv = {
            "code": code,
            "table": request.table,
            "options": request.options,
        };
        foreach string k in ("where", "set", "records", "options") {
            if (exists request{k} && request{k}.typeCode() != NT_HASH && (k != "records"
                || request{k}.typeCode() != NT_LIST)) {
                throw ErrorContext, sprintf("the request's %y of a record action must be a hash", k);
            }
        }
        switch (code) {
            case DPAT_FIND:
            case DPAT_FIND_SINGLE:
            case DPAT_DELETE:
                rv.where = request.where;
                break;
            case DPAT_UPDATE:
                if (!request.set) {
                    throw ErrorContext, "the request of an update gives the fields to set (\"set\")";
                }
                rv.set = request.set;
                rv.where = request.where;
                break;
            case DPAT_CREATE:
            case DPAT_UPSERT:
                if (!request.records) {
                    throw ErrorContext, "the request gives the records (\"records\": a hash or a list of hashes)";
                }
                rv.records = request.records.typeCode() == NT_HASH ? (request.records,) : request.records;
                foreach auto r in (rv.records) {
                    if (r.typeCode() != NT_HASH) {
                        throw ErrorContext, "each record is a hash";
                    }
                }
                break;
        }
        return rv;
    }

    #! Starts an event source of a tenant: the app's event function, which runs until it is stopped
    /** The function runs in a restricted program of the tenant's own, held for the subscription, on a thread of the
        runner, with no time limit and with the tenant's heap cap; its requests go through the bridge under the
        calling code's sandbox, captured here.  Its events are queued until they are polled with pollEvents().

        CPU: each program has its own isolate, and the function runs on its own thread; an event source counts
        toward the tenant's limit of concurrent calls (\c max_concurrent) while it runs, so that a tenant's spinning
        functions occupy at most that many threads, and a tenant's functions never hold an isolate of another
        tenant's programs.

        @param ctx the context of the subscription; the subscription belongs to its tenant
        @param app the app
        @param action the event action
        @param options the options of the event function
        @param checkpoint the state that the host stored last, which the function's \c checkpoint.get() returns

        @return the subscription ID

        @note \a ctx, \a options and \a checkpoint are plain data only (see
        @ref tenant_plain_data "the plain-data rule"), and they are copied when the call enters; the event function
        gets the runner's own functions to emit events, to check whether it is stopped and to read and set its
        checkpoint

        @throw TS-TENANT-ERROR the context is invalid, the action is unknown or not an event action of a function
        (webhook events are not available to tenants), the calling code is sandboxed and its isolation domain is not
        the tenant (or isolation domains are not available), or \a ctx, \a options or \a checkpoint contains a value
        that is not plain data: an object, a closure, a call reference or a reference (at any depth; args: \c path and
        \c type)
        @throw TS-TENANT-LIMIT the tenant runs its limit of event sources or of concurrent calls
        @throw TS-TENANT-CANCELLED the runner was shut down
        @throw TS-TENANT-APP-UNSUPPORTED the app does not load for tenants or needs a Node.js builtin
        unavailable to tenants
    */
    static string startEvents(hash<TsTenantContext> ctx, string app, string action, *hash<auto> options,
            auto checkpoint) {
        TenantActionRunner::checkStack();
        # all the values of the call are counted together for its limits
        hash<TsPlainCount> used = TenantActionRunner::newPlainCount();
        # a sandboxed caller starts sources only for its own tenant, checked before anything else of the call
        hash<auto> caller = TenantActionRunner::getCaller(ctx, \used);
        V8::SandboxCapture capture = caller.capture;
        string tenant = caller.tenant;
        hash<auto> info = TenantActionRunner::checkEventCall(app, action);
        string key = TenantActionRunner::getEventFunctionKey(info);
        hash<TsTenantLimits> lim;
        int seen;
        # restored after the last release on this thread
        *list<hash<TsHeldPlace>> held_before = _held_places;
        on_exit _held_places = held_before;
        {
            AutoLock al(lock);
            seen = shutdowns;
            TenantActionRunner::checkOpenLocked(seen);
            TenantActionRunner::checkAppAvailable(info.app);
            lim = limits;
            int n = (select sources.iterator(), $1.tenant == tenant).size();
            if (n >= lim.max_event_sources) {
                throw ErrorLimit, sprintf("the tenant runs %d event sources already, its limit", n),
                    {"limit": "event_sources", "max": lim.max_event_sources};
            }
            TenantActionRunner::checkConcurrencyLocked(tenant, lim);
            TenantActionRunner::addPlaceLocked(tenant);
        }
        bool started;
        # until the source has started, its place and its program can become free as those of a call
        on_exit if (!started) {
            TenantActionRunner::releaseConcurrencyInternal(tenant);
        }
        TenantActionRunner::holdPlace(tenant);
        # plain data only, copied once when the call has its place: the source runs as trusted code, and only the copies
        # are used, so that no later change of the caller's variables reaches it, also while its program is built
        # (qoretechnologies/qore#9266)
        TenantActionRunner::placeTaken();
        hash<TsTenantContext> c = TenantActionRunner::getContext(caller, ctx, \used);
        auto cp;
        hash<DataContextInfo> dctx = TenantActionRunner::getDataContext(c);
        dctx.opts = TenantActionRunner::plainCopy(options, "options", \used);
        cp = TenantActionRunner::plainCopy(checkpoint, "checkpoint", \used);
        # the values that the source gives its program, checked as the trusted call checks them (startEventThread()),
        # so that it refuses none that the entry took
        {
            hash<auto> vals = TenantActionRunner::checkEventValues(cp, dctx, lim.heap_limit);
            cp = vals.checkpoint;
            dctx = vals.dctx;
        }
        hash<auto> pgm = TenantActionRunner::getProgram(tenant, info.app);
        on_exit if (!started) {
            TenantActionRunner::releaseProgram(tenant, info.app, pgm);
        }
        pgm.action = info.action;
        *code func = TenantActionRunner::getFunction(pgm, key);
        if (!func) {
            throw ErrorContext, sprintf("action %y of app %y has no event function (webhook events are not "
                "available to tenants)", action, app);
        }
        hash<AsyncCallInfo> api = TsaiProcessState::getCall(key);
        api.async_call = func;
        api.label = sprintf("tenant events: %s", key);
        # the source is created in the trusted call: an object that is created while sandboxed code is on the stack
        # carries its sandbox, and every method of the object would run under it
        TenantEventSource src = call_function(events_call, c.tenant, info.app, pgm, lim.max_queued_events,
            lim.heap_limit, cp, api, dctx, {
                "tenant": c.tenant,
                "connection": c.connection,
                "capture": capture,
                "tls": TenantActionRunner::getConnectionTls(c, info.app),
            }, seen);
        # the source's own thread releases the call and the program from now on; no loop and no call that can wait may
        # stand between its start and this line: a cancellation raised there would release both twice
        started = True;
        return src.id;
    }

    #! Returns the events of a subscription that are queued, oldest first
    /** @param ctx the context of the call; the subscription must belong to its tenant
        @param id the subscription ID
        @param max the maximum number of events to return
        @param wait how long to wait for an event when none is queued (none: no wait)

        @return a hash with \c events (a list of plain-data events), \c running (if the function still runs) and
        \c checkpoint, if the function set a state since the previous poll

        @throw TS-TENANT-ERROR the context is invalid or not plain data (see @ref tenant_plain_data
        "the plain-data rule"), the subscription is unknown for the tenant, or the calling code is sandboxed and its
        isolation domain is not the tenant (or the %Qore library has no isolation domains)
        @throw TS-TENANT-LIMIT the source queued its limit of events and was stopped (once, after its events)
        @throw TS-TENANT-ACTION-ERROR, TS-TENANT-EGRESS-DENIED, TS-TENANT-APP-UNSUPPORTED the function failed (once,
        after its events)
    */
    static hash<auto> pollEvents(hash<TsTenantContext> ctx, string id, int max = 100, *timeout wait) {
        TenantActionRunner::checkStack();
        hash<TsPlainCount> used = TenantActionRunner::newPlainCount(MaxContextSize);
        hash<TsTenantContext> c = TenantActionRunner::tenantContext(ctx, \used);
        # a source's ID is no authorization: a sandboxed caller polls only its own tenant's sources
        # (qoretechnologies/qore#7227)
        TenantActionRunner::checkCallerDomain(new V8::SandboxCapture(), c);
        TenantEventSource src = TenantActionRunner::getSource(c, id);
        # the function can run for long: its rejections so far are read with each poll
        on_exit src.noteRejections();
        return src.poll(max, wait);
    }

    #! Returns the information of an action whose event function a tenant's call runs
    /** The context of the call is checked before, with the domain of a sandboxed caller

        @param app the app
        @param action the event action

        @return the information of the action, as plain data

        @throw TS-TENANT-ERROR the action is unknown or not an event action
        @throw TS-TENANT-APP-UNSUPPORTED tenants cannot run the action
    */
    private:internal static hash<auto> checkEventCall(string app, string action) {
        hash<auto> info = TenantActionRunner::getAction(app, action);
        TenantActionRunner::checkActionSupported(info);
        if (info.action_code != DPAT_EVENT) {
            throw ErrorContext, sprintf("action %y of app %y is not an event action", action, app);
        }
        return info;
    }

    #! Returns the key of the event function of an action in the call maps
    private:internal static string getEventFunctionKey(hash<auto> info) {
        return sprintf("app-%s-%s-event_function", info.app, info.action);
    }

    #! Returns if a trigger can run for single polls (see startPoll())
    /** No program is built to find it out; the app is loaded in the module's own catalogue if it was not used yet.

        @param app the app
        @param action the event action

        @return \c False for a webhook event, for a trigger that does not support single polls, for an app or an action
        that tenants cannot run, and for an action that is not an event action

        @throw TS-TENANT-ERROR the app or the action is unknown
        @throw APP-SANDBOX-ACCESS-DENIED the calling code is restricted and may not use the app

        @par Example
        @code{.py}
        if (TenantActionRunner::supportsPoll("Zoom", "new_meeting")) {
            string id = TenantActionRunner::startPoll(ctx, "Zoom", "new_meeting", options, position,
                <TsTenantPollOptions>{"timeout": 2m});
            hash<TsTenantPollResult> result = TenantActionRunner::waitPoll(ctx, id);
        }
        @endcode
    */
    static bool supportsPoll(string app, string action) {
        hash<auto> info = TenantActionRunner::getAction(app, action);
        if (!TenantActionRunner::isSinglePoll(info)) {
            return False;
        }
        *hash<TsTenantAppStatus> status = TenantAppStatuses::getJudged(info.app);
        return status.state != AppUnavailable && !exists status.unavailable_actions{info.action};
    }

    #! Returns if the catalogue registered an action as a trigger that can run for single polls
    private:internal static bool isSinglePoll(hash<auto> info) {
        return info.action_code == DPAT_EVENT
            && (TsaiProcessState::acmap{TenantActionRunner::getEventFunctionKey(info)}.single_poll ?? False);
    }

    #! Starts a single poll of a trigger: its event function asks the app once for what is new, and ends
    /** The function runs in a restricted program of the tenant's own, on a thread of the runner; its requests go
        through the bridge under the calling code's sandbox, captured here.  The call returns at once; the events come
        with waitPoll(), which has to be called for each poll, and stopEvents() ends a poll early.

        The host keeps the position between two polls: it gives each poll the position that the previous one returned,
        and stores a position only when it has taken the events that came with it.  The runner keeps nothing.  A
        position belongs to one trigger with its options and its connection; a poll without a position is a first
        poll, which returns no events, except for those created since \c poll.since.  The next poll counts the
        position together with its context and options (see @ref tenant_plain_data "the plain-data rule"), so it can
        refuse a position that is only just below the limit of the size by itself.

        A poll counts toward the tenant's limit of concurrent calls (\c max_concurrent), not toward its limit of event
        sources.  Polls share this limit, and the tenant's programs of the app (\c max_programs), with the tenant's
        other calls.  The program is taken after the start, so waitPoll() can raise \c TS-TENANT-LIMIT as well as this
        call; in both cases the host keeps its position and polls again later.

        A poll never waits for a place or a program (see @ref tenant_waiting_calls), and what becomes free goes to the
        waiting calls first.  There is no upper bound for this: as long as calls for the app always wait, no poll gets a
        program.  The events then come late, but none is lost, as the host keeps its position.

        @param ctx the context of the poll; the poll belongs to its tenant
        @param app the app
        @param action the event action; see supportsPoll()
        @param options the options of the event function
        @param position the position that the previous poll of the trigger returned, if any
        @param poll the options of the poll

        @return the ID of the poll, for waitPoll() and stopEvents()

        @throw TS-TENANT-ERROR the context is invalid, a value is not plain data (see @ref tenant_plain_data
        "the plain-data rule"), the action is unknown, it is not a trigger that can run for single polls, an option of
        the poll is out of range, or the calling code is sandboxed and its isolation domain is not the tenant (or the
        %Qore library has no isolation domains)
        @throw APP-SANDBOX-ACCESS-DENIED the calling code is restricted and may not use the app
        @throw TS-TENANT-LIMIT the tenant runs its limit of concurrent calls, or has its limit of polls whose results
        were not fetched
        @throw TS-TENANT-CANCELLED the runner was shut down
        @throw TS-TENANT-APP-UNSUPPORTED the app does not load for tenants or needs a Node.js builtin
        unavailable to tenants
    */
    static string startPoll(hash<TsTenantContext> ctx, string app, string action, *hash<auto> options,
            *hash<auto> position, hash<TsTenantPollOptions> poll) {
        # the time limit runs from here on
        date now = now_us();
        TenantActionRunner::checkStack();
        # all the values of the call are counted together for its limits
        hash<TsPlainCount> used = TenantActionRunner::newPlainCount();
        # a sandboxed caller polls only for its own tenant, checked before anything else of the call
        hash<auto> caller = TenantActionRunner::getCaller(ctx, \used);
        V8::SandboxCapture capture = caller.capture;
        string tenant = caller.tenant;
        hash<auto> info = TenantActionRunner::checkEventCall(app, action);
        if (!TenantActionRunner::isSinglePoll(info)) {
            throw ErrorContext, sprintf("This trigger isn't available in cloud workspaces yet: action %y of app %y "
                "does not support single polls", action, app);
        }
        hash<TsTenantLimits> lim;
        int seen;
        # as in startEvents()
        *list<hash<TsHeldPlace>> held_before = _held_places;
        on_exit _held_places = held_before;
        {
            AutoLock al(lock);
            seen = shutdowns;
            TenantActionRunner::checkOpenLocked(seen);
            TenantActionRunner::checkAppAvailable(info.app);
            lim = limits;
            TenantActionRunner::dropOldPollsLocked();
            TenantActionRunner::checkConcurrencyLocked(tenant, lim);
            int unfetched = TenantActionRunner::countUnfetchedLocked(tenant, lim.max_unfetched_polls);
            if (unfetched >= lim.max_unfetched_polls) {
                throw ErrorLimit, sprintf("the results of %d polls of the tenant were not fetched, its limit; each "
                    "poll is fetched with waitPoll()", unfetched),
                    {"limit": "unfetched_polls", "max": lim.max_unfetched_polls, "waited_ms": 0, "retry": True};
            }
            TenantActionRunner::addPlaceLocked(tenant);
        }
        bool started;
        on_exit if (!started) {
            TenantActionRunner::releaseConcurrencyInternal(tenant);
        }
        TenantActionRunner::holdPlace(tenant);
        # plain data only, copied once when the call has its place, as in startEvents() (qoretechnologies/qore#9266)
        TenantActionRunner::placeTaken();
        hash<TsTenantContext> c = TenantActionRunner::getContext(caller, ctx, \used);
        hash<TsTenantPollOptions> popts = cast<hash<TsTenantPollOptions>>(TenantActionRunner::plainCopy(poll, "poll",
            \used));
        if (popts.max_events < 1 || popts.max_events > lim.max_queued_events) {
            throw ErrorContext, sprintf("the option \"max_events\" of a poll is 1 to %d; got %d",
                lim.max_queued_events, popts.max_events);
        }
        if (popts.timeout <= 0) {
            throw ErrorContext, sprintf("the option \"timeout\" of a poll is greater than 0; got %d", popts.timeout);
        }
        hash<DataContextInfo> dctx = TenantActionRunner::getDataContext(c);
        dctx.opts = TenantActionRunner::plainCopy(options, "options", \used);
        *hash<auto> pos = TenantActionRunner::plainCopy(position, "position", \used);
        # the values that the poll gives its program, checked as the trusted call checks them (startPollThreads())
        {
            hash<auto> vals = TenantActionRunner::checkEventValues(pos, dctx, lim.heap_limit);
            pos = vals.checkpoint;
            dctx = vals.dctx;
        }
        # the program is taken on the thread of the poll, as its build can take longer than the caller waits; the poll
        # is created in the trusted call for the reason given in startEvents(), and listed there before its threads start
        string id = call_function(poll_call, {
            "tenant": c.tenant,
            "app": info.app,
            "heap_limit": lim.heap_limit,
            "position": pos,
            "max_events": popts.max_events,
            "since": popts.since,
            "limit": TenantActionRunner::getTimeLimit(caller.limited, "poll", popts.timeout, lim.max_timeout, now),
            "capture": capture,
        }, TenantActionRunner::getEventFunctionKey(info), dctx, {
            "tenant": c.tenant,
            "connection": c.connection,
            "capture": capture,
            "tls": TenantActionRunner::getConnectionTls(c, info.app),
            "held": (<TsHeldPlace>{"tenant": tenant, "app": info.app},),
        }, seen);
        # the poll's own thread releases the call and the program from now on; no loop and no call that can wait may
        # stand between its start and this line: a cancellation raised there would release the call twice
        started = True;
        return id;
    }

    #! Waits for the end of a single poll, and returns its events and the position after them
    /** Each poll is fetched once: its ID is unknown afterwards, also after an error.

        If the function fails after it has delivered events and stored their position, these events are returned with
        \c more set, and the next poll gets the error, if it is still there.  Events that the function delivered after
        it stored its position are not returned: the next poll delivers them again.

        After an error there is no new position: the host keeps the one that it has and polls again with it, also after
        \c TS-TENANT-LIMIT, which this call raises if the tenant's other calls use all of its programs for the app.

        The program of the poll is discarded when the poll ends, as after every call.

        @param ctx the context of the call; the poll must belong to its tenant
        @param id the ID of the poll

        @return the events, the position and whether there is more

        @throw TS-TENANT-ERROR the context is invalid or not plain data (see @ref tenant_plain_data
        "the plain-data rule"), the poll is unknown for the tenant, the trigger ended without a position, or the calling
        code is sandboxed and its isolation domain is not the tenant (or the %Qore library has no isolation domains)
        @throw TS-TENANT-TIMEOUT the poll exceeded its time limit; see @ref tenant_time_limits for the args
        @throw TS-TENANT-CANCELLED the poll was stopped: with stopEvents(), by a shutdown of the runner, or because
        the code that started the poll or waited for it was stopped
        @throw TS-TENANT-LIMIT the tenant uses its limit of programs for the app already, or the function exceeded the
        tenant's memory limit
        @throw TS-TENANT-EGRESS-DENIED a request of the function was refused
        @throw TS-TENANT-ACTION-ERROR the function failed; if the last request that failed was answered, the args are a
        hash with \c http_status, the status code of the answer
        @throw TS-TENANT-APP-UNSUPPORTED the app needs a Node.js builtin unavailable to tenants
    */
    static hash<TsTenantPollResult> waitPoll(hash<TsTenantContext> ctx, string id) {
        TenantActionRunner::checkStack();
        hash<TsPlainCount> used = TenantActionRunner::newPlainCount(MaxContextSize);
        hash<TsTenantContext> c = TenantActionRunner::tenantContext(ctx, \used);
        # a poll's ID is no authorization, as for an event source (see pollEvents())
        TenantActionRunner::checkCallerDomain(new V8::SandboxCapture(), c);
        TenantPoll p;
        {
            AutoLock al(lock);
            *TenantPoll found = polls{id};
            if (!found || found.tenant != c.tenant || !found.claim()) {
                throw ErrorContext, sprintf("unknown subscription %y", id);
            }
            p = found;
        }
        # the ID is known until the poll has ended, so that it can be stopped; it is removed also if this thread was
        # cancelled or interrupted
        on_exit defer_thread_cancel(\TenantActionRunner::removePoll(), id);
        # a poll that nobody waits for anymore is ended by its own watchdog: this thread can have been interrupted with
        # the program of the calling code, and could not do it itself
        on_exit p.abandon();
        return p.getResult();
    }

    #! Removes a single poll from the list; called with the cancellation of the thread deferred
    private:internal static removePoll(string id) {
        AutoLock al(lock);
        remove polls{id};
    }

    #! Stops a subscription: ends the event function, waits for it, and frees its program
    /** The function is ended whether or not it cooperates: its program is terminated, and its thread is cancelled
        if it waits in a request of the bridge

        The ID can also be the one of a single poll (see startPoll()): waitPoll() then raises
        \c TS-TENANT-CANCELLED.  A poll that has ended already keeps its result, and nothing is done for the ID of a
        poll that is not known (any more).  A poll that was stopped does not count toward \c max_unfetched_polls; of
        those that nobody waits for, the tenant's last ones up to this number are kept, and the others are unknown.

        @throw TS-TENANT-ERROR the context is invalid or not plain data (see @ref tenant_plain_data
        "the plain-data rule"), the subscription is unknown for the tenant, or the calling code is sandboxed and its
        isolation domain is not the tenant (or the %Qore library has no isolation domains)
    */
    static stopEvents(hash<TsTenantContext> ctx, string id) {
        TenantActionRunner::checkStack();
        hash<TsPlainCount> used = TenantActionRunner::newPlainCount(MaxContextSize);
        hash<TsTenantContext> c = TenantActionRunner::tenantContext(ctx, \used);
        # a source's ID is no authorization: a sandboxed caller stops only its own tenant's sources
        # (qoretechnologies/qore#7227)
        TenantActionRunner::checkCallerDomain(new V8::SandboxCapture(), c);
        if (id.substr(0, PollIdPrefix.size()) == PollIdPrefix) {
            *TenantPoll p;
            {
                AutoLock al(lock);
                p = polls{id};
            }
            # another tenant's poll gets the answer of an unknown one
            if (p && p.tenant == c.tenant) {
                call_function(stop_call, p);
            }
            return;
        }
        TenantEventSource src = TenantActionRunner::getSource(c, id);
        call_function(stop_call, src);
    }

    #! Stops an event source; runs as trusted code (see init())
    private:internal static stopSource(TenantEventSource src) {
        # a source that is no longer listed is always told to stop, also if this thread is cancelled or interrupted
        defer_thread_cancel(\TenantActionRunner::endSource(), src);
        src.stop();
    }

    #! Ends a request of an event source; runs as trusted code (see init())
    private:internal static leaveSourceRequest(TenantEventSource src) {
        src.leaveRequest();
    }

    #! Tells an event source to stop, without waiting for it, and removes it from the list
    private:internal static endSource(TenantEventSource src) {
        src.requestStop();
        TenantActionRunner::removeSource(src.id);
    }

    #! Raises STACK-LIMIT-EXCEEDED if the thread does not have the stack that giving back what a call takes needs
    /** Called before a call takes a lock or a place: code that recurses can call the runner at any depth, and nothing
        must be taken where it cannot be given back.  The releases are nested calls of defer_thread_cancel(), at most
        five deep, and so is this check, with many more levels (a level can use half the stack of a level of the
        releases, as code that is called often is compiled).  A call needs more stack than this to run JavaScript.
    */
    private:internal static checkStack(int levels = 16) {
        if (levels) {
            defer_thread_cancel(\TenantActionRunner::checkStack(), levels - 1);
        }
    }

    #! The exit hook of the runner: stops every event source (see init())
    private:internal static exitHook() {
        TenantActionRunner::close();
    }

    #! Stops every event source and every single poll, and refuses each later start; called when the module is unloaded
    #! and when the process ends
    /** A start that ran afterwards would keep the process from ending until its time limit
    */
    static close() [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("close");
        defer_thread_cancel(\TenantActionRunner::setClosed());
        TenantActionRunner::shutdown();
        # the sums that no line has given yet; the calls that still run are not waited for
        # also when the thread is cancelled: the cancellation is raised by the next operation of the caller
        defer_thread_cancel(\TenantActionRunner::logRejections(), NOTHING, NOTHING, NOTHING, NOTHING, False, True);
    }

    #! Refuses every later start; called with the cancellation of the thread deferred
    private:internal static setClosed() {
        AutoLock al(lock);
        closed = True;
    }

    #! Raises TS-TENANT-CANCELLED if nothing may be started anymore, or after a shutdown since a start was checked
    /** The caller holds the lock.  A start is checked when it takes its call, and again when it is listed: a shutdown
        between the two did not find it

        @param seen the number of shutdowns when the start was checked
    */
    private:internal static checkOpenLocked(int seen) {
        if (closed || seen != shutdowns) {
            throw ErrorCancelled, "the tenant action runner was shut down";
        }
    }

    #! Stops every event source and every single poll, and frees their programs
    /** The build of a program cannot be broken off: a poll that is still building its program ends only after that
        build, and this call does not wait for it.  A startEvents() or startPoll() call that runs meanwhile raises
        \c TS-TENANT-CANCELLED, and so does every call that waits for a free place; later calls start as before.
    */
    static shutdown() [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("shutdown");
        # every source and poll is told to stop before the first is waited for: a wait can be cancelled
        list<TenantEventSource> all = defer_thread_cancel(\TenantActionRunner::endSources());
        map $1.stop(), all;
    }

    #! Removes every event source and every single poll from the lists and tells it to stop, without waiting for it;
    #! returns them
    private:internal static list<TenantEventSource> endSources() {
        list<TenantEventSource> all = ();
        {
            AutoLock al(lock);
            ++shutdowns;
            map all += $1, sources.iterator();
            sources = {};
            map all += $1, polls.iterator();
            polls = {};
            TenantActionRunner::refuseWaitingLocked();
        }
        TenantActionRunner::logGrantErrors();
        map $1.requestStop(), all;
        return all;
    }

    #! Drops the results that nobody fetched in the maximum time limit of a call; the caller holds the lock
    private:internal static dropOldPollsLocked() {
        date oldest = now_us() - milliseconds(limits.max_timeout);
        foreach string id in (keys polls) {
            if (polls{id}.endedBefore(oldest)) {
                remove polls{id};
            }
        }
    }

    #! Returns the number of a tenant's polls that are still to be fetched; the caller holds the lock
    /** A poll that was stopped does not count: its host has given it up, or is gone.  Only the last ones are kept, so
        that polls that are started and stopped again and again do not pile up
    */
    private:internal static int countUnfetchedLocked(string tenant, int max_stopped) {
        int rv = 0;
        list<string> stopped = ();
        foreach hash<auto> i in (polls.pairIterator()) {
            TenantPoll p = i.value;
            if (p.tenant != tenant || p.isClaimed()) {
                continue;
            }
            if (!p.isStopped()) {
                ++rv;
            } else if (p.isFinished()) {
                stopped += i.key;
            }
        }
        # the order is the one of the starts
        for (int i = 0; i < stopped.size() - max_stopped; ++i) {
            remove polls{stopped[i]};
        }
        return rv;
    }

    #! Returns a copy of the position of a single poll that is checked as startPoll() checks it, which gets it back
    private:internal static hash<auto> positionCopy(hash<auto> position) {
        hash<TsPlainCount> used = TenantActionRunner::newPlainCount();
        return TenantActionRunner::plainCopy(position, "position", \used);
    }

    #! Returns the subscription of a tenant, or raises TS-TENANT-ERROR as for an unknown ID
    private:internal static TenantEventSource getSource(hash<TsTenantContext> ctx, string id) {
        AutoLock al(lock);
        *TenantEventSource src = sources{id};
        if (!src || src.tenant != ctx.tenant) {
            throw ErrorContext, sprintf("unknown subscription %y", id);
        }
        return src;
    }

    #! Releases a call of a tenant's concurrency limit (trusted code only)
    /** @throw TS-TENANT-ERROR the calling code is sandboxed: the limits are those of every tenant, and only the runner
        releases a tenant's calls (qoretechnologies/qore#7227)
    */
    static releaseConcurrency(string tenant) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("releaseConcurrency");
        TenantActionRunner::releaseConcurrencyInternal(tenant);
    }

    #! Releases a call of a tenant's concurrency limit, for the module's own code; never below none
    /** The thread can be cancelled, or its %Program interrupted: the release is made in either case
    */
    private:internal static releaseConcurrencyInternal(string tenant, bool source = False) {
        defer_thread_cancel(\TenantActionRunner::doReleaseConcurrency(), tenant, source);
    }

    #! Releases a call of a tenant's concurrency limit, and gives what is free to the tenant's waiting calls; called
    #! with the cancellation of the thread deferred
    private:internal static doReleaseConcurrency(string tenant, bool source) {
        {
            AutoLock al(lock);
            *hash<TsTenantPlaces> p = places{tenant};
            if (!p.running) {
                return;
            }
            --p.running;
            # a host can release a place without telling whose it was
            if (p.sources && (source || p.sources > p.running)) {
                --p.sources;
            }
            # the release first: an error of the grant does not undo it
            TenantActionRunner::setPlacesLocked(tenant, p);
            TenantActionRunner::grantLocked(tenant);
        }
        TenantActionRunner::logGrantErrors();
    }

    #! Releases the program of an event source; it is discarded (trusted code only)
    /** What the tenant's event sources that have started hold stays counted as theirs, as far as the tenant has as many
        programs for the app

        @throw TS-TENANT-ERROR the calling code is sandboxed: the programs are those of every tenant
        (qoretechnologies/qore#7227)
    */
    static releaseEventProgram(string tenant, string app, hash<auto> pgm) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("releaseEventProgram");
        # only the module knows if a source was counted
        TenantActionRunner::releaseProgram(tenant, app, pgm);
    }

    #! Releases the program of an event source, for the module's own code
    /** @param counted if countSource() counted the source
    */
    private:internal static releaseEventProgramInternal(string tenant, string app, hash<auto> pgm, bool counted) {
        on_exit if (pgm.bridge_key) {
            defer_thread_cancel(\TenantActionRunner::forgetRequests(), pgm.bridge_key);
        }
        TenantActionRunner::releaseProgram(tenant, app, pgm, counted);
    }

    #! Counts the place and the program of an event source as those of a source, as it has started; called on the thread
    #! of the source, with the cancellation of the thread deferred
    private:internal static countSource(string tenant, string app) {
        {
            AutoLock al(lock);
            hash<TsTenantPlaces> p = places{tenant} ?? <TsTenantPlaces>{};
            ++p.sources;
            ++p.source_programs{app};
            TenantActionRunner::setPlacesLocked(tenant, p);
            # a call that waits only for what event sources hold is refused now
            TenantActionRunner::grantLocked(tenant);
        }
        TenantActionRunner::logGrantErrors();
    }

    #! Creates an event source and starts its thread; runs as trusted code (see init())
    /** Either an exception is raised and nothing runs, or the source runs and is listed: once its thread runs, that
        thread releases the call and the program, so a cancellation or an interrupt is deferred until it is listed
    */
    private:internal static TenantEventSource startEventThread(string tenant, string app, hash<auto> pgm,
            int max_queued, int heap_limit, auto checkpoint, hash<AsyncCallInfo> api, hash<DataContextInfo> dctx,
            hash<auto> call, int seen) {
        # the values of the tenant that enter the program: plain data only, whatever the entry, and copied again here,
        # in the trusted call itself, so that only this copy reaches the program (qoretechnologies/qore#9266)
        # as startEvents() checked them, so that this check refuses no value that the entry took
        {
            hash<auto> vals = TenantActionRunner::checkEventValues(checkpoint, dctx, heap_limit);
            checkpoint = vals.checkpoint;
            dctx = vals.dctx;
        }
        TenantEventSource src(tenant, app, pgm, max_queued, heap_limit, checkpoint);
        defer_thread_cancel(\TenantActionRunner::beginSource(), src, api, dctx, call, seen);
        return src;
    }

    #! Creates and lists a single poll, starts its threads, and returns its ID; runs as trusted code (see init())
    private:internal static string startPollThreads(hash<auto> args, string key, hash<DataContextInfo> dctx,
            hash<auto> call, int seen) {
        # the values of the tenant that enter the program, copied again here (see startEventThread())
        {
            hash<auto> vals = TenantActionRunner::checkEventValues(args.position, dctx, args.heap_limit);
            args.position = vals.checkpoint;
            dctx = vals.dctx;
        }
        string id = PollIdPrefix + UUID::get();
        TenantPoll p(args);
        # a poll whose caller is cancelled now must not run without being listed: nothing could stop it
        defer_thread_cancel(\TenantActionRunner::beginPoll(), p, id, key, dctx, call, seen);
        return id;
    }

    #! Lists a single poll and starts its threads; called with the cancellation of the thread deferred
    private:internal static beginPoll(TenantPoll p, string id, string key, hash<DataContextInfo> dctx,
            hash<auto> call, int seen) {
        # listed first, so that a shutdown finds every poll that runs
        {
            AutoLock al(lock);
            TenantActionRunner::checkOpenLocked(seen);
            polls{id} = p;
        }
        on_error TenantActionRunner::removePoll(id);
        # the watchdog's thread first: if one of the two cannot be started, the function does not run, and only the
        # caller gives back the call
        background p.watch();
        on_error p.finish();
        background TenantActionRunner::runPoll(p, key, dctx, call);
    }

    #! Runs a single poll; the thread of the poll
    private:internal static runPoll(TenantPoll p, string key, hash<DataContextInfo> dctx, hash<auto> call) {
        # the program and the call are given back before the end is announced: the tenant's next poll finds both.  It is
        # announced also if this thread is cancelled, as the caller waits for it
        on_exit defer_thread_cancel(\p.finish());
        on_exit TenantActionRunner::releaseConcurrencyInternal(p.tenant);
        # the thread holds the place of the poll until it ends, also in the releases (see getHeldPlaces())
        TenantActionRunner::holdPlace(p.tenant);
        # kept until the error of the function is mapped, which has the number of its requests
        *string bridge_key;
        on_exit if (bridge_key) {
            defer_thread_cancel(\TenantActionRunner::forgetRequests(), bridge_key);
        }
        try {
            hash<auto> pgm = TenantActionRunner::getProgram(p.tenant, p.app);
            bridge_key = pgm.bridge_key;
            # terminated and discarded, as after every call: a program serves one call (see run())
            on_exit TenantActionRunner::releaseProgram(p.tenant, p.app, pgm);
            pgm.action = TsaiProcessState::acmap{key}.action;
            on_exit {
                V8::JavaScriptProgram js = pgm.pgm;
                js.terminate();
            }
            TenantActionRunner::programBuilt();
            # a build cannot be broken off: a poll that ended meanwhile runs nothing
            if (!p.begin(pgm)) {
                return;
            }
            *code func = TenantActionRunner::getFunction(pgm, key);
            if (!func) {
                throw ErrorContext, sprintf("app %y has no such event function (%y)", p.app, key);
            }
            hash<AsyncCallInfo> api = TsaiProcessState::getCall(key);
            api.async_call = func;
            api.label = sprintf("tenant poll: %s", key);
            p.runFunction(api, dctx, call);
            p.end();
        } catch (hash<ExceptionInfo> ex) {
            defer_thread_cancel(\TenantActionRunner::endFailedPoll(), p, key, ex, call.capture.isSandboxed(),
                bridge_key);
        }
    }

    #! Ends a poll with the error of its function; called with the cancellation of the thread deferred
    /** The error is mapped here, not in the argument of the call that defers the cancellation: the arguments are
        calculated before that begins
    */
    private:internal static endFailedPoll(TenantPoll p, string key, hash<ExceptionInfo> ex, bool governed,
            *string bridge_key) {
        p.end(TenantActionRunner::mapErrorInternal(p.app, ex, TsaiProcessState::acmap{key}.action, governed,
            bridge_key));
    }

    #! Starts an event source and lists it; called with the cancellation of the thread deferred
    private:internal static beginSource(TenantEventSource src, hash<AsyncCallInfo> api, hash<DataContextInfo> dctx,
            hash<auto> call, int seen) {
        # listed first, so that a shutdown finds every source that runs; one that is told to stop before its start does
        # not start (see TenantEventSource::start())
        {
            AutoLock al(lock);
            TenantActionRunner::checkOpenLocked(seen);
            sources{src.id} = src;
        }
        on_error TenantActionRunner::removeSource(src.id);
        src.start(api, dctx, call);
    }

    #! Removes an event source from the list
    private:internal static removeSource(string id) {
        AutoLock al(lock);
        remove sources{id};
    }


    #! Checks the isolation domain of a sandboxed caller (qoretechnologies/qore#6536)
    private:internal static checkCallerDomain(V8::SandboxCapture capture, hash<TsTenantContext> ctx) {
        # the tenant of a sandboxed caller is its sandbox's isolation domain: a caller with no domain, or with the
        # domain of another tenant, is refused
        if (capture.isSandboxed()) {
            # fail closed: with a Qore library that has no isolation domains (the module was built without
            # QORE_V8_HAVE_ISOLATION_DOMAIN), a sandboxed caller could name any tenant (qoretechnologies/qore#9266)
            if (!V8::SandboxCapture::hasIsolationDomains()) {
                throw ErrorContext, "isolation domains are not available, so a sandboxed caller's tenant cannot be "
                    "checked";
            }
            *string domain = capture.getIsolationDomain();
            if (!domain) {
                throw ErrorContext, "the sandbox of the calling code has no isolation domain";
            }
            if (domain != ctx.tenant) {
                throw ErrorContext, "the tenant of the call is not the isolation domain of the calling code's "
                    "sandbox";
            }
        }
    }

    #! Maps an exception of an event function to the defined error, as an exception hash
    static hash<ExceptionInfo> mapError(string app, hash<ExceptionInfo> ex) [dom=PROCESS_CONTROL] {
        return TenantActionRunner::mapErrorInternal(app, ex);
    }

    #! Maps an exception of an event function to the defined error, for the module's own code
    /** The thread of an event function has the restrictions of the Program that started it, which can be one that must
        not call mapError()
    */
    private:internal static hash<ExceptionInfo> mapErrorInternal(string app, hash<ExceptionInfo> ex, *string action,
            bool governed = True, *string bridge_key) {
        try {
            TenantActionRunner::rethrowMapped(app, ex, NOTHING, action, governed, bridge_key);
        } catch (hash<ExceptionInfo> mapped) {
            return mapped;
        }
        return ex;
    }

    #! Probes which apps tenants can run; for the host, when its catalogue is built
    /** Each app is loaded in a restricted program, in a trusted build, as for a tenant's first call.  An app that
        does not load has the state @ref AppUnavailable then: its calls are refused with \c TS-TENANT-APP-UNSUPPORTED,
        and getActionInfo() reports it, so that the host knows it up front.  See getAppStatus() for the status of an
        app.

        The app's sources and the packages that they depend on are scanned too (see scanBuiltins()) for the builtins
        that a restricted program refuses once it is sealed.  What the scan finds is a hint, \c possibly_unavailable:
        no action is called, and an action whose sources name a refused builtin can work, as it need not use it.  No
        call is refused for it.  A function that uses such a builtin is refused when it does (see
        @ref tenant_app_refusals).  A builtin that a source requires at its top is required before the seal, and is only
        reported in \c builtin_sources.  The packages are resolved as the restricted program resolves them, with its
        roots: the names that a package gives with \c exports in its \c package.json, with the conditions \c require,
        \c node and \c default in the order of the package, else \c main, and bare names from the roots that are
        \c node_modules directories too.  A dynamic \c import(), which the restricted program refuses whatever it
        imports, is a finding as a refused builtin is (reported as \c "import()"; for the one that is left out see
        @ref GoogleClientFile).  A package outside of the program's roots, which the program refuses to load, is also
        a finding.

        The call loads code and can take seconds for each app: it must not be made on an I/O thread.  The result of an
        app replaces its whole status when the app was probed.  While it is probed, its state is @ref AppPending, and
        its calls are judged by the status from before.  If another thread probes an app already, the call waits for
        that result and returns it.  An app that cannot be loaded or scanned does not end the call: the others are
        probed.  If the thread is cancelled, the call ends with this error: the apps that were probed keep their new
        status, and the others have the one from before.  The result of a probe is not taken over if the app is
        registered again, removed or invalidated (invalidateAppStatuses()) meanwhile; it is returned nevertheless.

        @param apps the apps to probe; if not given, every app of the catalogues

        @return a hash by app: \c available (if the app loads for tenants), \c builtin and \c package (the builtin
        that the load needs, and the package that requires it, if known), \c error (a load or dependency scan
        error, if any), \c possibly_unavailable (the actions whose sources name a refused builtin that they can require
        when they run: action -> \c builtin and \c package; the name of the file if it is not certain which registered
        action it defines; all registered actions if it is the shared code of the app), \c runtime_builtins (the refused
        builtins that the app or its packages require, anywhere) and \c builtin_sources (the findings: \c shared and
        \c actions, each a list of \c package, \c builtin and \c lazy)

        @throw TS-TENANT-ERROR the calling code is sandboxed
    */
    static hash<string, hash<auto>> probeApps(*softlist<string> apps) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("probeApps");
        hash<string, hash<auto>> rv = {};
        string js_dir = get_script_dir() + "/js/";
        V8::JavaScriptProgram scanner(sprintf("const scanDependencies = require(%s);\nconst makeResolver = require(%s);\n",
                make_json(js_dir + "scan-dependencies.cjs"), make_json(js_dir + "resolve-modules.cjs"))
            + replace(replace(ScannerSource, "%REFUSED%", make_json(RefusedBuiltins)), "%GAXIOS_VERSION%",
                make_json(GaxiosVersion)),
            "qore-tenant-scan.js");
        foreach string app in (apps ?? TsaiProcessState::getCatalogueAppNames()) {
            *hash<auto> result;
            *TenantAppProbe probe;
            while (!result) {
                *TenantAppProbe other;
                probe = TenantAppStatuses::begin(app, \other);
                if (!other) {
                    break;
                }
                TenantActionRunner::callProbeHook("wait", app);
                # nothing if that probe failed: one of the threads that waited probes the app
                result = TenantAppStatuses::wait(other);
            }
            if (!result) {
                *hash<TsTenantAppStatus> status;
                # also if the thread is cancelled, or if an exception is raised: the status from before is valid again
                on_exit if (probe) {
                    defer_thread_cancel(\TenantAppStatuses::end(), app, probe, status, result);
                }
                (hash<auto> r, hash<TsTenantAppStatus> st) = TenantActionRunner::probeApp(scanner, app);
                status = st;
                result = r;
            }
            rv{app} = result;
        }
        return rv;
    }

    #! Probes one app
    /** @param scanner the program that scans the sources
        @param app the app

        @return a list: what probeApps() returns for the app, and its new status
    */
    private:internal static list<auto> probeApp(V8::JavaScriptProgram scanner, string app) {
        # mixed value types: not inferred from a literal
        hash<auto> r = {};
        r.available = True;
        hash<TsTenantAppStatus> status = TenantAppStatuses::newStatus(app);
        status.source = "probe";
        status.state = AppAvailable;
        remove status.reason;
        try {
            hash<auto> pgm = call_function(build, app);
            TsaiProcessState::Internal.poolUnmapProgram(pgm.id);
            TenantActionRunner::endRejections(pgm.id);
            TenantActionRunner::callProbeHook("probe", app);
        } catch (hash<ExceptionInfo> ex) {
            if (StopErrors{ex.err} || TSAI::isStopped()) {
                # nothing was found out about the app
                rethrow;
            }
            TenantActionRunner::logBuildError(app, ex);
            r.available = False;
            if (*string builtin = TenantActionRunner::getBuildBuiltin(ex)) {
                r.builtin = builtin;
                status.reason = "builtin";
            } else {
                # for the host only: the text can hold paths of the host
                r.error = sprintf("%s: %s", ex.err, ex.desc);
                status.reason = "load";
            }
        }
        hash<auto> scan = {"shared": (), "actions": {}};
        try {
            scan = TenantActionRunner::scanBuiltins(scanner, app);
        } catch (hash<ExceptionInfo> ex) {
            if (StopErrors{ex.err} || TSAI::isStopped()) {
                rethrow;
            }
            r.available = False;
            r.error = r.error ?? sprintf("%s: %s", ex.err, ex.desc);
            status.reason = status.reason ?? "scan";
        }
        list<hash<auto>> all = scan.shared;
        map all += $1, scan.actions.iterator();
        if (all) {
            r.runtime_builtins = sort(keys (map {$1.builtin: True}, all));
            r.builtin_sources = scan;
        }
        if (r.builtin && (*string package = (select all, $1.builtin == r.builtin && $1.package.val())[0].package)) {
            r.package = package;
        }
        # a builtin that a function requires lazily is refused when the function runs (qoretechnologies/qore#6932);
        # requires at the top of a source run before the seal, and are reported only
        code get_lazy = *hash<auto> sub (list<auto> findings) {
            *hash<auto> lazy = (sort((select findings, $1.lazy), int sub (hash<auto> a, hash<auto> b) {
                return a.builtin <=> b.builtin;
            }))[0];
            return lazy ? {"builtin": lazy.builtin} + (lazy.package.val() ? {"package": lazy.package} : {}) : NOTHING;
        };
        # what the shared code requires, any action can need
        if (*hash<auto> lazy = get_lazy(scan.shared)) {
            map r.possibly_unavailable{$1} = lazy, TenantActionRunner::getRegisteredActions(app);
        }
        foreach hash<auto> i in (scan.actions.pairIterator()) {
            if (*hash<auto> lazy = get_lazy(i.value)) {
                r.possibly_unavailable{i.key} = lazy;
            }
        }
        if (!r.available) {
            status.state = AppUnavailable;
        }
        status.probed = now_us();
        map status{$1} = r{$1}, ("builtin", "package", "error"), exists r{$1};
        # the status has registered actions only: a name of a file has no meaning there
        map status.possibly_unavailable{$1.key} = cast<hash<TsTenantUnavailableAction>>($1.value),
            r.possibly_unavailable.pairIterator(), TenantActionRunner::isRegisteredAction(app, $1.key);
        return (r, status);
    }

    #! the builtins of Node.js that a sealed restricted program refuses
    const RefusedBuiltins = ("fs", "fs/promises", "child_process", "net", "tls", "dns", "dns/promises", "dgram",
        "cluster", "worker_threads", "vm", "v8", "inspector", "repl", "readline", "module", "wasi", "trace_events",
        "sqlite");

    #! the names of a refusal that are recorded: the builtins of Node.js, and what restricted-bootstrap.js names itself
    /** The only other refusals of a restricted program are those of files, whose names are not recorded (see
        isBuiltinName())
    */
    const RefusedNames = map {$1: True}, (RefusedBuiltins + ("_http_agent", "_http_client", "_http_common",
        "_http_incoming", "_http_outgoing", "_http_server", "_stream_duplex", "_stream_passthrough",
        "_stream_readable", "_stream_transform", "_stream_wrap", "_stream_writable", "_tls_common", "_tls_wrap",
        "assert", "assert/strict", "async_hooks", "buffer", "console", "constants", "crypto", "diagnostics_channel",
        "domain", "events", "http", "http2", "https", "inspector/promises", "os", "path", "path/posix", "path/win32",
        "perf_hooks", "process", "punycode", "querystring", "readline/promises", "sea", "stream", "stream/consumers",
        "stream/promises", "stream/web", "string_decoder", "sys", "test", "test/reporters", "timers",
        "timers/promises", "tty", "url", "util", "util/types", "zlib",
        # no modules
        "import()", "process.exit", "the network", "fs.openAsBlob()", "crypto.setEngine()", "tls.getCACertificates()",
        "the option privateKeyEngine", "the option clientCertEngine",
        "the transfer of an object other than an ArrayBuffer"));

    #! the file of the module's catalogue that gives the clients of Google's libraries the fetch() of the program
    /** The import() of the libraries' HTTP client (gaxios, @ref GaxiosVersion) is no finding of @ref probeApps() for
        code of the module's catalogue that gets its client from this file, as it is not reached then
    */
    const GoogleClientFile = "global/google-client.js";

    #! the version of gaxios whose import() is not reached with such a client (see scanBuiltins())
    const GaxiosVersion = "7.1.3";

    #! Scans an app and the packages that it depends on for the builtins that a sealed restricted program refuses
    /** The app's sources and, transitively, the packages that they require from node_modules directories (as Node.js
        resolves them) are scanned for the builtins of Node.js that a sealed restricted program refuses, with whether
        each is required in a function (\c lazy: when the function runs, after the seal) or at the top of a source
        (when it loads, before the seal) (qoretechnologies/qore#6932).  The app's shared code (its entry, without its
        action and trigger files) and each action (the closure of its file) are scanned apart, so that a finding can
        be attributed to the actions that reach it.  The scanner runs in a program of the full runtime, with the
        probe's trust.

        One finding is left out: the import() in gaxios, the HTTP client of Google's libraries.  gaxios reaches it only
        without a fetch implementation, with a proxy, or for its own option \c multipart if there is no
        \c crypto.randomUUID(); Google's libraries do not use that option.  This holds only for code of an app of the
        module's own catalogue that gets its client from the catalogue's @ref GoogleClientFile, and only for the file
        and the version of gaxios that this was checked for (@ref GaxiosVersion).  The program refuses import() in any
        case.

        @return a hash: \c shared (the findings of the shared code), \c actions (the findings by action, or by the name
        of the file if it is not certain which action the file defines) and \c registered (the registered actions among
        them, with @ref True); a finding is a hash: \c package (empty for the app's own sources), \c builtin and
        \c lazy
    */
    private:internal static hash<auto> scanBuiltins(V8::JavaScriptProgram scanner, string app) {
        *hash<auto> src = TenantActionRunner::getSource(app);
        hash<auto> rv = {"shared": (), "actions": {}};
        if (!src) {
            return rv;
        }
        string entry;
        if (src.master) {
            *string dir = TenantActionRunner::getAppDir(app);
            if (!dir) {
                return rv;
            }
            entry = dir;
        } else {
            entry = src.script;
        }
        # the directories that the app's programs may load, as buildProgram() gives them: the scan resolves the
        # modules as the program does, also from a root that is a node_modules directory (qoretechnologies/qore#6932)
        list<string> roots = src.roots ?? TenantActionRunner::getScriptRoots(dirname(src.script));
        # only for an app of the module's own catalogue, whose files no one else writes
        *string google_client = src.master ? dirname(src.script) + DirSep + GoogleClientFile : NOTHING;
        hash<auto> h = parse_json(scanner.getGlobal().getProperty("qoreTenantScan").callAsFunctionArgs(NOTHING,
            (entry, roots, google_client)));
        code to_finding = hash<auto> sub (list<auto> f) {
            return {"package": f[0], "builtin": f[1], "lazy": f[2]};
        };
        rv.shared = map to_finding($1), h.shared;
        # the names are found in the text of a file, where one can also be in a comment or in the data of a request, and
        # the files of a script are those of all its apps: a file defines a registered action for certain only if it has
        # no other registered name, no other file has the name, and no other app of the script has such an action.  What
        # is not certain is reported with the name of the file; the action is refused when it reaches the builtin
        list<string> others = src.master ? () : ((map $1, TsaiProcessState::getCatalogueAppNames(), $1 != app
            && TenantActionRunner::getSource($1).script == src.script) ?? ());
        hash<string, int> files = {};
        foreach hash<auto> i in (\h.actions) {
            i.names = (select i.names, TenantActionRunner::isRegisteredAction(app, $1)) ?? ();
            map ++files{$1}, i.names;
        }
        foreach hash<auto> i in (h.actions) {
            string action = i.file;
            if (i.names.size() == 1 && files{i.names[0]} == 1
                && !(select others, TenantActionRunner::isRegisteredAction($1, i.names[0]))) {
                action = i.names[0];
                rv.registered{action} = True;
            }
            rv.actions{action} = (rv.actions{action} ?? ()) + (map to_finding($1), i.findings);
        }
        return rv;
    }

    #! Returns the names of the registered actions of an app
    private:internal static list<string> getRegisteredActions(string app) {
        try {
            # completes the registration of the actions
            DataProviderActionCatalog::getActions(app, False);
        } catch (hash<ExceptionInfo> ex) {
            if (StopErrors{ex.err}) {
                rethrow;
            }
            # those that are registered are known, for example if the output type of one of them cannot be built
        }
        return (map $1.action, DataProviderActionCatalog::getActionsNoInit(app)) ?? ();
    }

    #! Returns @ref True if an app has a registered action
    private:internal static bool isRegisteredAction(string app, string name) {
        try {
            return exists DataProviderActionCatalog::getAppAction(app, name, False);
        } catch (hash<ExceptionInfo> ex) {
            if (ex.err == "THREAD-CANCELLED") {
                rethrow;
            }
            # the app has no registered actions
            return False;
        }
    }

    #! the scanner of probeApps(): JavaScript of the full runtime that reads the sources (see scanBuiltins())
    const ScannerSource = '(function () {
const fs = require("fs");
const path = require("path");
const REFUSED = new Set(%REFUSED%);
const GAXIOS_VERSION = %GAXIOS_VERSION%;
const OTHER = new Set(["assert", "assert/strict", "buffer", "events", "stream", "stream/promises", "stream/web",
    "string_decoder", "url", "util", "util/types", "querystring", "punycode", "zlib", "crypto", "path", "path/posix",
    "timers", "timers/promises", "perf_hooks", "async_hooks", "diagnostics_channel", "http", "https", "http2", "os",
    "process", "tty"]);
const DYNAMIC_IMPORT = "import()";
// the refusal of a file, as in the restricted program (src/restricted-bootstrap.js)
const denied = (what) => Object.assign(new Error(what), {builtin: what});
// the file of gaxios with import(), if it is the package in the node_modules directory of the program, in the version
// that was checked (see GaxiosVersion)
function isCheckedGaxios(f, roots) {
    for (const r of roots) {
        const dir = path.join(r, "node_modules", "gaxios");
        if (f === path.join(dir, "build", "cjs", "src", "gaxios.js")) {
            try {
                const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
                return pkg.name === "gaxios" && pkg.version === GAXIOS_VERSION;
            } catch (e) {
                return false;
            }
        }
    }
    return false;
}
// the modules that a file requires and the refused builtins that it requires: {deps: [file], refused: [[name, lazy]],
// with_client: [[name, lazy]]}; the last are not reached with a client of client_file
function fileInfo(f, resolver, roots, memo) {
    let info = memo.get(f);
    if (info) {
        return info;
    }
    info = {deps: [], refused: [], with_client: [], pkg: ""};
    memo.set(f, info);
    const nm = f.lastIndexOf(path.sep + "node_modules" + path.sep);
    if (nm >= 0) {
        const rest = f.slice(nm + 14).split(path.sep);
        info.pkg = rest[0].startsWith("@") ? rest[0] + "/" + rest[1] : rest[0];
    }
    if (f.endsWith(".json")) {
        return info;
    }
    let text;
    try {
        text = fs.readFileSync(f, "utf8");
    } catch (e) {
        return info;
    }
    let dependencies;
    try {
        dependencies = scanDependencies(text, f);
    } catch (e) {
        // A package can try to load optional data and handle its syntax error itself.
        if (e instanceof SyntaxError && !f.endsWith(".js") && !f.endsWith(".cjs")) {
            return info;
        }
        throw e;
    }
    info.text = text;
    for (const [name, lazy] of dependencies) {
        if (name === DYNAMIC_IMPORT && lazy && isCheckedGaxios(f, roots)) {
            info.with_client.push([name, lazy]);
        } else if (name === DYNAMIC_IMPORT || REFUSED.has(name)) {
            info.refused.push([name, lazy]);
        } else if (!OTHER.has(name)) {
            try {
                info.deps.push(resolver.resolveFile(name, path.dirname(f)));
            } catch (e) {
                if (e.builtin) {
                    // the program refuses to load it, with the error of a refused builtin
                    info.refused.push([e.builtin, lazy]);
                } else if (!resolver.isNotFound(e)) {
                    throw e;
                }
            }
        }
    }
    return info;
}
const ACTION_FILE = /\.(action|trigger)\.c?js$/;
// the refused builtins in the modules that a module reaches: [package, builtin, lazy]; action files are not followed
// when skip_actions is set, and are collected in actions instead
function closure(start, resolver, roots, memo, skip_actions, actions, client) {
    const found = new Map();
    const seen = new Set([start]);
    const queue = [start];
    const with_client = [];
    const add = (pkg, list) => {
        for (const [name, lazy] of list) {
            const key = pkg + "\u0000" + name;
            const old = found.get(key);
            found.set(key, [pkg, name, (old && old[2]) || lazy]);
        }
    };
    while (queue.length) {
        const info = fileInfo(queue.pop(), resolver, roots, memo);
        add(info.pkg, info.refused);
        with_client.push([info.pkg, info.with_client]);
        for (const d of info.deps) {
            if (seen.has(d)) {
                continue;
            }
            seen.add(d);
            if (skip_actions && ACTION_FILE.test(d) && d.indexOf(path.sep + "node_modules" + path.sep) < 0) {
                actions.push(d);
                continue;
            }
            queue.push(d);
        }
    }
    if (!client || !seen.has(client)) {
        for (const [pkg, list] of with_client) {
            add(pkg, list);
        }
    }
    return Array.from(found.values());
}
// the names that an action file can register its action with: the constant "action", the value of a key "action" (a
// string, or the name of a constant), and the name of the file, as it is and with underscores
function actionNames(file, text) {
    const names = [];
    const constant = (name) => {
        const re = "\\bconst " + name.replace(/\$/g, "\\$&") + "\\s*=\\s*[\"\x27]([^\"\x27]+)[\"\x27]";
        const m = new RegExp(re).exec(text);
        if (m) {
            names.push(m[1]);
        }
    };
    constant("action");
    for (const m of text.matchAll(/\baction["\x27]?\s*:\s*(?:["\x27]([^"\x27]+)["\x27]|([A-Za-z_$][\w$]*)\s*[,}\n])/g)) {
        if (m[1]) {
            names.push(m[1]);
        } else {
            constant(m[2]);
        }
    }
    const base = path.basename(file).replace(ACTION_FILE, "");
    names.push(base, base.replace(/-/g, "_"));
    return Array.from(new Set(names));
}
// the findings of an app: those of its shared code (its entry, without its actions), and those of each action file
// client_file creates the clients of the Google libraries; it is given only for an app of the catalogue of the module
globalThis.qoreTenantScan = function (entry, root_list, client_file) {
    // the real paths of the roots, as the program compares them
    const roots = [];
    for (const r of root_list) {
        try {
            roots.push(fs.realpathSync(r));
        } catch (e) {
        }
    }
    // finds the files as the restricted program does: the program has the same resolver
    const resolver = makeResolver(fs, path, roots, denied);
    const client = client_file ? resolver.insideRoots(client_file) : null;
    const memo = new Map();
    const action_files = [];
    let start = entry;
    try {
        if (fs.statSync(entry).isDirectory()) {
            start = path.join(entry, "index.js");
        }
    } catch (e) {
        return JSON.stringify({shared: [], actions: []});
    }
    const real_start = resolver.insideRoots(start) || start;
    const shared = closure(real_start, resolver, roots, memo, true, action_files, client);
    const actions = [];
    for (const af of action_files) {
        const info = fileInfo(af, resolver, roots, memo);
        actions.push({file: path.basename(af), names: actionNames(af, info.text || ""),
            findings: closure(af, resolver, roots, memo, false, null, client)});
    }
    return JSON.stringify({shared: shared, actions: actions});
};
})();
';

    #! Raises TS-TENANT-ERROR if the calling code is sandboxed
    private:internal static checkTrusted(string what) {
        if (SandboxManager::isSandboxed()) {
            throw ErrorContext, sprintf("%s() cannot be called by sandboxed code", what);
        }
    }

    #! Validates the context
    private:internal static checkContext(hash<TsTenantContext> ctx) {
        if (!ctx.tenant.val()) {
            throw ErrorContext, "the context has no tenant";
        }
        if (exists ctx.timeout_source) {
            if (!TimeoutSources{ctx.timeout_source}) {
                throw ErrorContext, sprintf("the source of the time limit in the context is one of %y; got %y",
                    keys TimeoutSources, ctx.timeout_source);
            }
            if (!exists ctx.timeout) {
                throw ErrorContext, "the context has the source of a time limit, but no time limit";
            }
        }
    }

    #! Returns the time limit of a call or a single poll, before it waits for anything
    /** @param ctx the context, or the part of it that the limit depends on: \c timeout and \c timeout_source
        @param own_binding whose limit \a own is: \c "app" or \c "poll"
        @param own the limit of the action or of the poll in milliseconds, if there is one
        @param max the runner's maximum in milliseconds
        @param start the start of the call

        @return the limit; the first of the caller, the action or poll and the module if several are equal
    */
    private:internal static hash<TsTimeLimit> getTimeLimit(hash<TsTenantContext> ctx, string own_binding, *int own,
            int max, date start) {
        bool poll = own_binding == "poll";
        bool source = exists ctx.timeout_source;
        # without a source, the limit of the context replaces the action's own, and a poll does not use it
        bool use_caller = exists ctx.timeout && (source || !poll);
        hash<TsTimeLimit> rv = <TsTimeLimit>{"ms": max, "binding": "module"};
        if (exists own && (source || !use_caller) && own <= rv.ms) {
            rv.ms = own;
            rv.binding = own_binding;
        }
        if (use_caller && ctx.timeout <= rv.ms) {
            rv.ms = ctx.timeout;
            rv.binding = "caller";
            if (source) {
                rv.source = ctx.timeout_source;
            }
        }
        rv.run_ms = rv.ms;
        if (source || poll) {
            rv.end = start + milliseconds(rv.ms);
        }
        return rv;
    }

    #! Raises the error of a call whose time is used up (see get_timeout_error())
    private:internal static throwTimeout(hash<TsTimeLimit> limit, bool may_have_completed) {
        hash<ExceptionInfo> ex = get_timeout_error("call", limit, may_have_completed);
        throw ex.err, ex.desc, ex.arg;
    }

    #! Returns the catalog information of an action as plain data, or raises TS-TENANT-ERROR if there is no such action
    private:internal static hash<auto> getAction(string app, string action) {
        *hash<auto> info;
        try {
            info = DataProviderActionCatalog::getAppActionEx(app, action);
        } catch (hash<ExceptionInfo> ex) {
            # only these two say that there is no such app or action; any other error has another reason, such as the end
            # of the stack or the cancellation of the thread, and it is raised as it is
            if (ex.err != "APP-ACTION-ERROR" && ex.err != "ACTION-ERROR") {
                rethrow;
            }
            throw ErrorContext, sprintf("unknown app %y or action %y", app, action);
        }
        if (!info || !TenantActionRunner::getSource(info.app)) {
            throw ErrorContext, sprintf("app %y is not a TypeScript app that tenants can run", app);
        }
        if (SandboxManager::isRestricted()) {
            # the action can come from the provider index: the declarations of the app are known when it has started
            TsaiProcessState::Internal.initApp(info.app);
            TsaiProcessState::Internal.checkAppAccess(info.app);
        }
        # plain data only
        return (map {$1.key: $1.value}, info.pairIterator(),
            $1.value.typeCode() != NT_OBJECT && $1.value.typeCode() != NT_CLOSURE && $1.value.typeCode() != NT_CALLREF)
            ?? {};
    }

    #! Returns the data context that the action gets: the tenant's own connection options and options
    private:internal static hash<DataContextInfo> getDataContext(hash<TsTenantContext> ctx) {
        return <DataContextInfo>{
            "conn_name": ctx.connection,
            "conn_opts": ctx.conn_opts,
            "opts": ctx.opts,
            "dynamic_path": ctx.dynamic_path,
        };
    }

    #! Runs a call of a tenant's program for an app
    /** @param caller the tenant (for a sandboxed caller, the isolation domain of its sandbox) and the caller's time
        limit; nothing else of the context is used, as it need not be the copy (see getCaller())
        @param app the app
        @param start the start of the call
        @param key the key of the function, if the call is one of a function; the function's own time limit is used
        @param get_work returns the copies of the values of the call, with its context (\c ctx); called when the call
        has its place among the tenant's concurrent calls, so that the calls of a tenant that wait or are refused hold
        no copies
        @param call_capture the sandbox of the requests, if it is not that of the calling code
        @param action the action, if the function of the call belongs to one
        @param conn the connection that accepts updates, if the call has one
    */
    private:internal static auto run(hash<TsTenantContext> caller, string app, date start, *string key, code get_work,
            *V8::SandboxCapture call_capture, *string action, *AbstractConnection conn) {
        # As for a successful response, call the host after releasing the program and restoring the caller's context.
        *hash<auto> update;
        on_error if (update) {
            TenantActionRunner::applyErrorUpdate(conn, update);
        }
        string tenant = caller.tenant;
        # the sandbox that governs the requests that the program makes for the call: the calling code's own, or, for
        # a call of trusted code for a tenant's connection, the one dispatchTrusted() took (the host chose the tenant
        # from the connection, so there is no caller's domain to check)
        V8::SandboxCapture capture;
        if (call_capture) {
            capture = call_capture;
        } else {
            capture = new V8::SandboxCapture();
            TenantActionRunner::checkCallerDomain(capture, <TsTenantContext>{"tenant": tenant});
        }
        TenantActionRunner::checkStack();
        *date own = key ? TsaiProcessState::acmap{key}.to : NOTHING;
        # the place and the program of the call are taken together, and given back together when the call ends; before
        # the call asks for them, so that it leaves the queue however its wait ends
        TenantPlace place = call_function(place_call, tenant, app);
        on_exit defer_thread_cancel(\TenantActionRunner::leavePlace(), place);
        hash<TsPlaceEntry> entry = defer_thread_cancel(\TenantActionRunner::enterPlace(), place, caller,
            own ? own.durationMilliseconds() : NOTHING, start, TenantActionRunner::mayWait());
        hash<TsTenantLimits> lim = entry.lim;
        hash<TsTimeLimit> limit = entry.waits
            ? TenantActionRunner::waitForPlace(place, entry, capture)
            : entry.limit;
        # a call that the host's code makes from here on, on this thread or on one that serves this call, is a call in a
        # call
        *list<hash<TsHeldPlace>> held_before = _held_places;
        on_exit _held_places = held_before;
        TenantActionRunner::holdPlace(tenant, app);
        TenantActionRunner::placeTaken();
        if (entry.waits) {
            # the limits can have changed meanwhile, but not the time limit, which the wait is a part of
            lim = TenantActionRunner::checkWaited(app, entry.seen, capture);
        }

        hash<auto> work = call_function(get_work);
        hash<TsTenantContext> ctx = remove work.ctx;
        # the values that the call gives the program, checked before the program is taken as the trusted call checks
        # them (execCall()), so that it refuses none that this check took (qoretechnologies/qore#9266)
        hash<auto> vals = TenantActionRunner::checkCallValues((work.record
            ? {"record": work.record, "dctx": TenantActionRunner::getDataContext(ctx)}
            : {"args": work.args}) + {"data_context": DataProviderDataContextHelper::get()}, lim.heap_limit);
        # until the call returns or fails, the data context of the thread is the copy, or nothing if it is refused:
        # the module's code reads it in the call for the functions of the app (see TSAI::getDataContext())
        DataProviderDataContextHelper dch(vals.data_context);
        # the module's code calls the provider in context for the type of a field: no provider of the caller is called
        DataProviderContextHelper pch();
        if (limit.end && now_us() >= limit.end) {
            TenantActionRunner::throwTimeout(limit, False);
        }
        hash<auto> pgm = TenantActionRunner::newProgram(app);
        # the program is discarded after the call, never used again: work that the call left (a timer, an immediate,
        # a promise) runs when a program's event loop runs next, and nothing tells its requests from those of a later
        # call, which could have another sandbox; so it never meets a later call, and its requests are refused
        on_exit TenantActionRunner::discardProgram(app, pgm);
        on_exit defer_thread_cancel(\TenantActionRunner::forgetRequests(), pgm.bridge_key);
        pgm.action = remove work.action;

        TenantActionRunner::programBuilt();
        # the time that is left
        int to_ms = limit.end ? max((limit.end - now_us()).durationMilliseconds(), 0) : limit.run_ms;
        if (work.key) {
            *code call = TenantActionRunner::getFunction(pgm, work.key);
            if (!call) {
                throw ErrorContext, sprintf("app %y has no such action function (%y)", app, work.key);
            }
            hash<AsyncCallInfo> api = TsaiProcessState::getCall(work.key);
            api.async_call = call;
            api.label = sprintf("tenant call: %s", work.key);
            # the app's own timer ends after the call's time and not before it, also if that was rounded
            api.to = milliseconds(to_ms + 1);
            work = {
                "api": api,
                "args": vals.args,
                "drain": work.drain,
                "max_records": lim.max_records,
            };
        } else {
            # a new hash: the caller's literal can have a typed value type
            work = {
                "record": vals.record,
                "app": app,
                "pool": TenantActionRunner::getSource(app).pool,
                "calls": pgm.call_map,
                "dctx": vals.dctx,
                "max_records": lim.max_records,
            };
        }

        # the call that the program's bridge serves, bound to the program until the call returns: its code can make
        # requests from any thread, also after an await
        hash<auto> call = {
            "tenant": ctx.tenant,
            "connection": ctx.connection,
            "capture": capture,
            "tls": TenantActionRunner::getConnectionTls(ctx, app),
            "deadline": limit.end ?? (now_us() + milliseconds(to_ms)),
            "held": _held_places,
        };
        ProgramCallBinding binding(pgm.bridge_key, call, pgm.mark);
        # the binding ends with the call, before the program is discarded
        on_exit delete binding;
        # the thread serves a tenant: the module's log marks and bounds what it logs (TSAI::forTenant())
        # a call that the host makes while the thread serves another one leaves that one as it was
        *hash<auto> old_call = _tenant_call;
        _tenant_call = call + {"data_context_error": vals.data_context_error};
        on_exit _tenant_call = old_call;
        hash<auto> rv = call_function(exec_call, pgm.pgm, work + {"bridge_key": pgm.bridge_key}, to_ms,
            limit.end, lim.heap_limit);
        # taken before each check that ends the call with an error: the update goes to the handler, or its names to the
        # log, also if a limit or a stop of the caller ends the call after the app's response or its own error
        update = rv.update;
        if (rv.not_started) {
            TenantActionRunner::throwTimeout(limit, False);
        }
        if (rv.terminated) {
            if (rv.over_heap) {
                throw ErrorLimit, "the call exceeded the tenant's memory limit", {"limit": "memory",
                    "max": lim.heap_limit};
            }
            TenantActionRunner::throwTimeout(limit, True);
        }
        if (_tenant_call.data_context_read) {
            throw ErrorContext, vals.data_context_error.desc, vals.data_context_error.arg;
        }
        if (rv.error) {
            if (rv.error.err == ErrorLimit) {
                throw rv.error.err, rv.error.desc, rv.error.arg;
            }
            # a cancellation that ended the call: the wait for the function's result checks for one before it takes a
            # result, so that the error of a request that it ended does not come here in its place.  This holds for each
            # function: the program gets the error of a request only by the promise of fetch() or by an event of http,
            # and never raised by the call that makes the request
            # the error of a limit is no request that stays pending (see TSAI::raiseStop()): it counts as the function's
            TenantActionRunner::raiseCallerStop(TSAI::isStopRequest(rv.error.err));
            # the function ended with an error of its own: a cancellation that came later does not replace it, and stays
            # pending
            defer_thread_cancel(\TenantActionRunner::raiseCallError(), app, pgm.bridge_key, rv.error, action,
                capture.isSandboxed());
        }
        return rv.result;
    }

    #! Raises the stop of the caller, if there is one: its %Program was interrupted or has reached a limit, or, if
    #! wanted, its thread was cancelled
    /** The stop that is still there raises itself, with its own code, text and argument: a CancellationScope of the
        caller knows its cancellation only by the argument itself, not by a copy (CancellationScope::isOwn()).  The
        trusted call that waits for the function's result does not see an interrupt or a limit of the caller's
        %Program (see execCall()), so they are raised here, unless a cancellation that stays pending comes first: the
        caller's next check then raises them

        @param cancelled raise also a cancellation of the thread; otherwise it stays pending
    */
    private:internal static raiseCallerStop(bool cancelled) {
        # taking a lock checks for each kind of stop (see TSAI::isStopped())
        Mutex m();
        try {
            AutoLock al(m);
        } catch (hash<ExceptionInfo> ex) {
            if (cancelled || ex.err != "THREAD-CANCELLED") {
                rethrow;
            }
        }
    }

    #! Raises the defined error of a call whose function failed; called with the cancellation of the thread deferred
    /** @param app the app
        @param bridge_key the key of the program's bridge
        @param ex the error of the function
        @param action the action, if the function of the call belongs to one
        @param governed @ref False only if no sandbox governs the call
    */
    private:internal static raiseCallError(string app, string bridge_key, hash<ExceptionInfo> ex, *string action,
            bool governed) {
        TenantActionRunner::raiseRefusedBody(app, bridge_key, ex, action);
        TenantActionRunner::rethrowMapped(app, ex, TenantActionRunner::getRedirectedTo(bridge_key), action, governed,
            bridge_key);
    }

    #! Runs a call in a tenant's program, with the time limit and the heap cap; runs as trusted code (see init())
    /** The watchdog thread is started here, so that it inherits no sandbox of the caller; the result is plain data

        @param js the program
        @param work the call
        @param to_ms the time that the program's code has, in milliseconds; not used if \a end is given
        @param end the end of the call, if its time counts from its start
        @param heap_limit the memory limit

        @return a hash with \c result, \c error (the exception), \c terminated (and \c over_heap; also if the result
        was ready after the limit), or \c not_started if the time was used up before the function of the call started;
        always with \c update, if the app gave a connection update with its response or its error
    */
    private:internal static hash<auto> execCall(V8::JavaScriptProgram js, hash<auto> work, int to_ms, *date end,
            int heap_limit) {
        # the values of the caller that enter the program: plain data only, whatever the entry, and copied again here,
        # in the trusted call itself, so that only these copies reach the program; this trusted call is the only way
        # into a tenant's program for a call (qoretechnologies/qore#9266)
        # checked as run() checked them, on the same values, so that this check refuses no value that run() took
        work += TenantActionRunner::checkCallValues(work, heap_limit);
        # the program is discarded after the call: it is terminated when the call ends, also after an error or its
        # time limit, so that work that the call left (a timer, a request in flight on another thread) ends now, not
        # when the last reference of the program goes; declared first, so that it runs last
        on_exit js.terminate();
        js.setConversionLimit(heap_limit);
        work.max_size = heap_limit;
        # the last check before code of the app runs: nothing was sent until here
        if (end && now_us() >= end) {
            return {"not_started": True};
        }
        string bridge_key = remove work.bridge_key;
        Counter done(1);
        date deadline = end ?? (now_us() + milliseconds(to_ms));
        # the pages of a search are counted in the call, with its time limit (see TenantSearchCount)
        work.deadline = deadline;
        background sub () {
            while (done.waitForZero(100ms)) {
                if (now_us() > deadline) {
                    js.terminate();
                    # a request ends with its call, also if its server sends for longer
                    call_function(cut_call, bridge_key);
                    break;
                }
                js.requestHeapCheck(heap_limit);
            }
        }();
        on_exit done.dec();
        *hash<auto> update;
        code take_update = sub (auto value) {
            if (value.typeCode() == NT_HASH || value instanceof V8::JavaScriptObject) {
                # Do not let an invalid update replace the action error. Termination is checked below.
                try {
                    auto data = js.toData(value, True);
                    if (data.typeCode() == NT_HASH) {
                        update = data;
                    }
                } catch () {
                    # No data from a failed conversion leaves the program.
                }
            }
        };
        try {
            auto rv = work.record
                ? TenantActionRunner::execRecord(work, take_update)
                : TsaiProcessState::Internal.execAsyncValueDirect(NOTHING, work.api, work.args, take_update);
            if (work.drain) {
                rv = TenantActionRunner::drainRecords(work, rv, take_update);
            }
            # an array is a list of JavaScript objects: they are converted together, in the limit of one conversion; the
            # conversion ends with the program
            auto result = js.toData(rv, True);
            # the watchdog looks only from time to time: a call whose result is ready after its time, also one without a
            # timer of the app, such as a record action, ends with the error of its limit
            if (now_us() >= deadline) {
                return {"terminated": True, "update": update};
            }
            return {"result": result, "update": update};
        } catch (hash<ExceptionInfo> ex) {
            if (js.isTerminated()) {
                return {"terminated": True, "over_heap": js.isOverHeap(), "update": update};
            }
            # the app's own timer or a request can end the call before the watchdog does: its time is over in either
            # case.  A stop of the thread and the limits of the runner stay what they are
            if (now_us() >= deadline && ex.err != ErrorLimit && !StopErrors{ex.err} && !TSAI::isStopped()) {
                return {"terminated": True, "update": update};
            }
            return {"error": ex, "update": update};
        }
    }

    #! Adds the size of data that a call keeps from more than one conversion, and refuses it over the memory limit
    /** The program checks the size of each conversion itself (see execCall())
    */
    private:internal static addDataSize(reference<int> size, auto data, int max) {
        size += V8::JavaScriptProgram::getDataSize(data);
        if (size > max) {
            throw ErrorLimit, "the call exceeded the tenant's memory limit", {"limit": "memory", "max": max};
        }
    }

    #! Runs a record action with the provider code; every call of the app is made in the tenant's own program
    private:internal static auto execRecord(hash<auto> work, code take_update) {
        # the app's record functions as the catalogue registered them; no call of the app is made here
        TsaiProcessState::Internal.initApp(work.app);
        hash<AppInfo> appinfo = TsaiProcessState::Internal.getInitializedRecordBasedAppInfo(work.app);
        hash<auto> req = work.record;
        int max = work.max_records;

        # restored, not removed: the call can be made while the thread runs another record action, whose next functions
        # must run in its own program
        *hash<string, code> old_calls = _ts_tenant_calls;
        _ts_tenant_calls = work.calls;
        on_exit _ts_tenant_calls = old_calls;
        # run() set a fresh thread context for this call. The record provider also uses it for later blocks.
        *code old_update = _tenant_call.take_update;
        _tenant_call.take_update = take_update;
        on_exit _tenant_call.take_update = old_update;

        hash<string, hash<string, hash<auto>>> ofmap;
        hash<DataProviderInfo> info = TypeScriptActionRecordBasedDataProvider::getDataProviderInfo(appinfo, \ofmap);
        TenantRecordProvider prov(req.table, info, new ActionFunctionContext(work.app, "tables", work.pool), work.dctx);
        switch (req.code) {
            case DPAT_FIND: {
                list<hash<auto>> rv = ();
                # each page is counted as it arrives, with the records and the memory of the call
                # (qoretechnologies/qore#10000); the records that are given out are counted again, with a size of
                # their own: each record is a hash with all the names of the columns, which a page has only once
                int size = 0;
                AbstractDataProviderRecordIterator i = prov.tenantSearch(req.where, req.options,
                    new TenantSearchCount(work));
                while (i.next()) {
                    if (rv.size() == max) {
                        throw ErrorLimit, sprintf("the search returns more than %d records", max),
                            {"limit": "records", "max": max};
                    }
                    hash<auto> record = i.getValue();
                    TenantActionRunner::addDataSize(\size, record, work.max_size);
                    rv += record;
                }
                return rv;
            }
            case DPAT_FIND_SINGLE: {
                AbstractDataProviderRecordIterator i = prov.tenantSearch(req.where, req.options,
                    new TenantSearchCount(work));
                return i.next() ? i.getValue() : NOTHING;
            }
            case DPAT_CREATE: {
                TenantActionRunner::checkRecordCount(req.records, max);
                int size = 0;
                list<auto> rv = ();
                foreach hash<auto> record in (req.records) {
                    auto result = prov.createRecord(record, req.options);
                    TenantActionRunner::addDataSize(\size, result, work.max_size);
                    push rv, result;
                }
                return rv;
            }
            case DPAT_UPSERT: {
                TenantActionRunner::checkRecordCount(req.records, max);
                int size = 0;
                list<auto> rv = ();
                foreach hash<auto> record in (req.records) {
                    auto result = prov.upsertRecord(record, req.options);
                    TenantActionRunner::addDataSize(\size, result, work.max_size);
                    push rv, result;
                }
                return rv;
            }
            case DPAT_UPDATE:
                return prov.updateRecords(req.set, req.where, req.options);
            case DPAT_DELETE:
                return prov.deleteRecords(req.where, req.options);
        }
    }

    #! Reads the records of a search function's result in the call: the function of the tenant's program never leaves
    /** The app is asked for blocks of DrainBlockSize records until it gives an empty answer or no hash.  A block with
        fewer records does not end the search, and no block is dropped: the same block given again is two pages of
        records (qoretechnologies/qore#10000).  An app that never gives an empty answer is ended with an error by the
        tenant's limits of records and memory, and by the time limit of its call, which TenantSearchCount checks for
        each block as it arrives, as for a record action.
    */
    private:internal static list<auto> drainRecords(hash<auto> work, auto get_records, code take_update) {
        list<auto> blocks = ();
        if (!get_records.callp()) {
            return blocks;
        }
        hash<AsyncCallInfo> api = cast<hash<AsyncCallInfo>>(work.api);
        api.type = "get_records";
        api.label += " (records)";
        api.async_call = get_records;
        # the same count as for the pages of a record action (see TenantBulkRecordInterface)
        TenantSearchCount counter(work);
        while (True) {
            auto block = TsaiProcessState::Internal.execAsyncValueDirect(NOTHING, api,
                (work.args[0], DrainBlockSize), take_update);
            if (block.typeCode() != NT_HASH || !block.firstValue().lsize()) {
                break;
            }
            counter.pageArrived(block);
            blocks += block;
        }
        return blocks;
    }

    private:internal static checkRecordCount(list<auto> records, int max) {
        if (records.size() > max) {
            throw ErrorLimit, sprintf("the request has %d records; the limit is %d", records.size(), max),
                {"limit": "records", "max": max};
        }
    }

    #! Maps an exception of the build of an app's program: the app does not load for tenants
    /** An app that needs a builtin that tenants do not get is recorded as unsupported, for all callers: the build of an
        app runs with no data of a call.  It is not recorded if the app was registered again or invalidated since the
        build began, as the result is not one of the present app.  Any other error of the build refuses the call in
        the same way; it is not recorded, as it can be a passing one.  The refusal says nothing of the reason, which
        is logged once for each app (qoretechnologies/qore#10359).  The runner's own errors (a limit, for example) and
        a stop of the thread are no errors of the app.

        @param app the app
        @param mark the mark of the app from before the build; see TenantAppStatuses::getMark()
        @param ex the exception of the build

        @return the exception for the caller
    */
    private:internal static hash<ExceptionInfo> mapBuildError(string app, int mark, hash<ExceptionInfo> ex) {
        if (*string builtin = TenantActionRunner::getBuildBuiltin(ex)) {
            TenantActionRunner::callProbeHook("build", app);
            TenantAppStatuses::noteBuild(app, mark, builtin);
        } else if (ex.err =~ /^TS-TENANT-/ || StopErrors{ex.err} || TSAI::isStopped()) {
            return TenantActionRunner::mapErrorInternal(app, ex);
        }
        TenantActionRunner::logBuildError(app, ex);
        hash<ExceptionInfo> mapped = ex;
        mapped.err = ErrorUnsupported;
        mapped.desc = TenantActionRunner::getAppRefusal(app);
        mapped.arg = TenantActionRunner::getRefusalArg(app);
        return mapped;
    }

    #! Returns the builtin that an app needs while it loads, if that is the reason of the error of its build
    private:internal static *string getBuildBuiltin(hash<ExceptionInfo> ex) {
        *string refused = ex.err == ErrorEgress ? NOTHING : TenantActionRunner::getRefusedName(ex.desc);
        return refused && TenantActionRunner::isBuiltinName(refused) ? refused : NOTHING;
    }

    #! Writes the reason why an app does not load for tenants to the host's log, once for each app
    private:internal static logBuildError(string app, hash<ExceptionInfo> ex) {
        bool log;
        {
            AutoLock al(lock);
            log = !load_errors_logged{app};
            load_errors_logged{app} = True;
        }
        if (log) {
            TSAI::error("app %y cannot be loaded for tenants: %s: %s", app, ex.err, ex.desc);
        }
    }

    #! where a caller can have its time limit from (TsTenantContext::timeout_source)
    const TimeoutSources = {
        "workspace": True,
        "enclosing": True,
    };

    #! the errors of a stop of the calling thread or its %Program, which say nothing about an app
    const StopErrors = {
        "THREAD-CANCELLED": True,
        "PROGRAM-INTERRUPTED": True,
        "SANDBOX-TIMEOUT": True,
        "SANDBOX-MEMORY-LIMIT": True,
        "STACK-LIMIT-EXCEEDED": True,
    };

    #! Returns the name of what a restricted program was refused, if the text is that of a refusal
    private:internal static *string getRefusedName(*string desc) {
        return ((desc ?? "") =~ x/QORE_TENANT_DENIED_BUILTIN: (.*) is not available/)[0];
    }

    #! Returns @ref True for the name of a builtin or of a function that a restricted program refuses
    /** What is refused can also be a file, whose name can have a path of the host (qoretechnologies/qore#10359).  The
        name comes from the text of an error, which can have any words of a tenant or of a server: only the names in
        @ref RefusedNames are taken
    */
    private:internal static bool isBuiltinName(string name) {
        return RefusedNames{name} ?? False;
    }

    #! Refuses a call whose function needed, while it ran, something that tenants do not get
    /** The builtin is for the host only: it is in the host's log, once for each action, and in the error only if no
        sandbox governs the call (qoretechnologies/qore#10359)

        @param app the app
        @param action the action, if the function belongs to one
        @param refused the name of what was refused, as the program gives it
        @param governed whether a sandbox governs the call
        @param bridge_key the key of the bridge of the program that ran the function
    */
    private:internal static refuseRunning(string app, *string action, string refused, bool governed,
            *string bridge_key) {
        # the call ends here: a request that is not sent yet is refused, so that the number is not too small
        *int sent = bridge_key ? TenantActionRunner::endRequests(bridge_key) : NOTHING;
        *string builtin = TenantActionRunner::isBuiltinName(refused) ? refused : NOTHING;
        string what = action ? sprintf("action %y of app %y", action, app) : sprintf("a function of app %y", app);
        bool log;
        {
            AutoLock al(lock);
            log = !refusals_logged{app}{action ?? ""};
            refusals_logged{app}{action ?? ""} = True;
        }
        if (log) {
            TSAI::error("%s was refused while it ran for a tenant: it needs %s", what, builtin ?? "a file");
        }
        TenantActionRunner::callProbeHook("refusal", app);
        TenantAppStatuses::noteRefusal(app, bridge_key ? TenantActionRunner::getProgramMark(bridge_key) : NOTHING,
            action, builtin);
        hash<auto!> arg = {"app": app};
        if (action) {
            arg.action = action;
        }
        arg.started = True;
        # not known for an error that the host maps itself (see mapError())
        if (exists sent) {
            arg.requests_sent = sent;
        }
        string need = "a function that tenants do not get";
        if (!governed && builtin) {
            arg.builtin = builtin;
            need = sprintf("%y", builtin);
        }
        throw ErrorUnsupported, sprintf("%s is not available for tenants: it needs %s; requests may have been sent "
            "already, so do not repeat the call automatically", what, need), arg;
    }

    #! Raises the defined error for an exception of a call: plain-data args, no credentials or headers
    /** @param app the app
        @param ex the exception
        @param redirected the \c server where the bridge refused to repeat a request of the call, if any, and if the
        request \c writes: the error of that refusal says what to do, and no other error of the app's code has its text
        @param action the action, if the function of the call belongs to one
        @param governed @ref False only if no sandbox governs the call: a refusal then names the builtin
        @param bridge_key the key of the bridge of the program that ran the function, if it ran
    */
    private:internal static rethrowMapped(string app, hash<ExceptionInfo> ex, *hash<auto> redirected,
            *string action, bool governed = True, *string bridge_key) {
        string desc = ex.desc ?? "";
        if (ex.err == ErrorEgress || desc =~ /NETWORK-ACCESS-DENIED|TS-TENANT-EGRESS-DENIED/) {
            if (desc =~ /a request to a URL with user information is refused/) {
                throw ErrorEgress, "the address of the request has a user name or password before the host, as in "
                    "https://user:password@host, and is not requested: enter the address without them";
            }
            if (redirected && desc.contains(RedirectBodyError)) {
                throw ErrorEgress, sprintf("The service redirected the request to another server (%s), so the request "
                    "was not sent there.%s Check the address in the connection; change it only if you know that this "
                    "server belongs to the service.", redirected.server, redirected.writes ? RedirectWriteHint : "");
            }
            throw ErrorEgress, "a request of the action was refused by the network policy";
        }
        if (*string refused = TenantActionRunner::getRefusedName(desc)) {
            # the refusal is for this call only: only a build and probeApps() record one (see mapBuildError())
            TenantActionRunner::refuseRunning(app, action, refused, governed, bridge_key);
        }
        if (ex.err =~ /^TS-TENANT-/) {
            throw ex.err, ex.desc, TenantActionRunner::plainData(ex.arg);
        }
        # the message of the action only: no stack with host paths, no request data; the dispatch wraps the error of
        # the action, whose message follows the last "Error: " of the first line
        string message;
        # the argument can be of any type, also one that raises an exception for a key that it does not have
        auto arg_message = TSAI::getArgValue(ex.arg, "message");
        if (arg_message.typeCode() == NT_STRING && arg_message.val()) {
            message = (arg_message =~ x/^([^\n]*)/)[0] ?? "";
        } else {
            string line = (desc =~ x/^([^\n]*)/)[0] ?? "";
            int i = line.rfind("Error: ");
            message = i >= 0 ? line.substr(i + 7) : line;
        }
        message = TenantActionRunner::maskUserInfo(message);
        # an option that an app's function refuses (the TypeScript ConnectionOptionError) keeps its code, which the
        # connection raises (qoretechnologies/qore#8493)
        if (ex.err == "CONNECTION-OPTION-ERROR"
            || TSAI::getArgValue(ex.arg, "err") === "CONNECTION-OPTION-ERROR") {
            auto option = TSAI::getArgValue(ex.arg, "option");
            throw "CONNECTION-OPTION-ERROR", message ?: "a connection option was refused",
                option.typeCode() == NT_STRING ? {"option": option} : NOTHING;
        }
        # which records a call created before its error: numbers and IDs only, all other args of the app are left out
        throw ErrorAction, message ?: "the action failed", TypeScriptActionDataProviderBase::getCreationArg(ex.arg);
    }

    #! Returns a copy of a value of a tenant's call, or refuses it if it is not plain data (qoretechnologies/qore#9266)
    /** A tenant's program runs as the module's trusted code: an object, a closure or a call reference that reached it
        would be callable from JavaScript with no sandbox.  Such a value is refused wherever it is, not converted: a
        value dropped silently could change what the call does (a condition or a record with a missing value).  Only
        the types of plain data are accepted (V8::SandboxCapture::copyPlainData()), so any other type is refused too,
        and so is a reference, a weak reference or an opaque reference held by a hash or a list: it would let the
        caller change the value after it is checked.  No code of the value runs.

        The copy is the snapshot of the call: every hash and list is rebuilt, so that no change of the caller's
        variables, from any thread, reaches the call once it has entered; the caller uses only the copy.

        @param v the value
        @param what the name of the value, for the error
        @param used the values of the call counted before the copy, with the greatest size (see newPlainCount()); those
        of the copy are added: all the values of a call are counted together, so that the limits bound the copies of
        the call whatever the number of its values

        @return the copy of \a v

        @throw TS-TENANT-ERROR the value is not plain data, or it is past a limit of the copy (nested more than 1000
        levels deep, or past 1000000 values or the greatest size with the values of the call counted before it); the
        args are a hash with \c path (where the value is, rooted at \a what), \c type (its type, or the limit) and,
        for a limit, \c limit (\c "depth", \c "values" or \c "size")
    */
    private:internal static auto plainCopy(auto v, string what, reference<hash<TsPlainCount>> used) {
        return TenantActionRunner::checkPlainCopy(V8::SandboxCapture::copyPlainData(v, used.values, used.bytes,
            used.max_bytes), what, \used);
    }

    #! Returns a new count of the values of a call
    /** @param max_bytes the greatest size of the values; by default the memory limit of the tenants
    */
    private:internal static hash<TsPlainCount> newPlainCount(*int max_bytes) {
        if (!max_bytes) {
            AutoLock al(lock);
            max_bytes = limits.heap_limit;
        }
        return <TsPlainCount>{"max_bytes": max_bytes};
    }

    #! Returns the tenant of a call, checked for a sandboxed caller, before the call has its place
    /** The tenant of a sandboxed caller is the isolation domain of its sandbox, and nothing of the caller's context is
        copied here.  The context of trusted code tells the tenant: it is copied.

        @param ctx the context that the caller gives
        @param used the values of the call; those of a copy are added

        @return a hash with \c tenant, \c capture (the sandbox of the calling code), \c limited (a context with the
        tenant and the caller's time limit, read once) and, for trusted code, \c ctx (the copy of the context)

        @throw TS-TENANT-ERROR the caller may not make calls for the tenant, or the context is not valid
    */
    private:internal static hash<auto> getCaller(hash<TsTenantContext> ctx, reference<hash<TsPlainCount>> used) {
        V8::SandboxCapture capture();
        if (!capture.isSandboxed()) {
            hash<TsTenantContext> c = TenantActionRunner::tenantContext(ctx, \used);
            return {"tenant": c.tenant, "capture": capture, "limited": c, "ctx": c};
        }
        # read once: the copy of the context is checked again (see getContext())
        hash<TsTenantContext> c = <TsTenantContext>{"tenant": ctx.tenant ?? ""};
        if (exists ctx.timeout) {
            c.timeout = ctx.timeout;
        }
        if (exists ctx.timeout_source) {
            c.timeout_source = ctx.timeout_source;
        }
        TenantActionRunner::checkContext(c);
        TenantActionRunner::checkCallerDomain(capture, c);
        return {"tenant": c.tenant, "capture": capture, "limited": c};
    }

    #! Returns the copy of the context of a call that has its place
    /** @param caller the result of getCaller()
        @param ctx the context that the caller gives
        @param used the values of the call; those of a copy are added

        @throw TS-TENANT-ERROR the context is not valid, or it does not have the tenant that was checked
    */
    private:internal static hash<TsTenantContext> getContext(hash<auto> caller, hash<TsTenantContext> ctx,
            reference<hash<TsPlainCount>> used) {
        if (caller.ctx) {
            return caller.ctx;
        }
        # the caller can change its variable meanwhile
        hash<TsTenantContext> c = TenantActionRunner::tenantContext(ctx, \used);
        TenantActionRunner::checkCallerDomain(caller.capture, c);
        return c;
    }

    #! Refuses a single poll or an event source if the tenant has its limit of concurrent calls already; called with the
    #! lock held
    private:internal static checkConcurrencyLocked(string tenant, hash<TsTenantLimits> lim) {
        *hash<ExceptionInfo> refusal = TenantActionRunner::getRefusal(tenant,
            places{tenant} ?? <TsTenantPlaces>{}, lim, True, NOTHING, TenantActionRunner::getHeldPlaces());
        if (refusal) {
            throw refusal.err, refusal.desc, refusal.arg;
        }
    }

    #! Takes a place for a single poll or an event source, after checkConcurrencyLocked(); called with the lock held
    private:internal static addPlaceLocked(string tenant) {
        hash<TsTenantPlaces> p = places{tenant} ?? <TsTenantPlaces>{};
        ++p.running;
        places{tenant} = p;
    }

    #! Sets what a tenant holds; called with the lock held
    private:internal static setPlacesLocked(string tenant, hash<TsTenantPlaces> p) {
        if (p.running || p.programs || p.queue) {
            places{tenant} = p;
        } else {
            remove places{tenant};
        }
    }

    #! Returns the places that this thread holds, outermost first
    /** Those of the calls that the thread makes itself, and of the poll or the event source that it starts or runs,
        from the taking of the place until the last release; or, on a thread that makes a request for a program, those
        of the call that the program serves
    */
    private:internal static list<hash<TsHeldPlace>> getHeldPlaces() {
        return _held_places ?? _tenant_call.held ?? ();
    }

    #! Adds a place to those that this thread holds; the caller restores them after the last release
    private:internal static holdPlace(string tenant, *string app) {
        list<hash<TsHeldPlace>> held = TenantActionRunner::getHeldPlaces();
        held += <TsHeldPlace>{"tenant": tenant, "app": app};
        _held_places = held;
    }

    #! Returns @ref False if a call on this thread must not wait for a place; see @ref tenant_waiting_calls
    private:internal static bool mayWait() {
        return !_no_wait
            # a call of a thread that holds a place could wait for its own caller
            && !_held_places && !_tenant_call
            # a worker or an I/O thread of the asynchronous I/O controller
            && !AsyncIoController::onCallbackWorker() && !AsyncIoController::onTaskWorker()
            && !AsyncIoController::onIoExecutionPath();
    }

    #! Returns the refusal for a tenant that has no room, or @ref NOTHING if it has room
    /** Only reads its arguments, so that it can be used before a change is made

        @param tenant the tenant
        @param p what the tenant holds
        @param lim the limits
        @param place if a place is needed
        @param app the app whose program is needed, if any
        @param held the places that the calling thread holds

        @return the exception; its arg has \c retry @ref False if no other call or poll can make room by its end
    */
    private:internal static *hash<ExceptionInfo> getRefusal(string tenant, hash<TsTenantPlaces> p,
            hash<TsTenantLimits> lim, bool place, *string app, list<hash<TsHeldPlace>> held) {
        int programs = app ? p.programs{app} ?? 0 : 0;
        bool no_place = place && p.running >= lim.max_concurrent;
        bool no_program = exists app && programs >= lim.max_programs;
        if (!no_place && !no_program) {
            return NOTHING;
        }
        # what is not given back while the caller waits: what event sources hold, and what the calling thread holds; a
        # source that counts as one is not counted again
        int source_programs = app ? p.source_programs{app} ?? 0 : 0;
        int kept = p.sources + (select held, $1.tenant == tenant && !$1.source).size();
        int kept_programs = source_programs
            + (select held, $1.tenant == tenant && $1.app == app && !$1.source).size();
        bool never_place = no_place && kept >= lim.max_concurrent;
        bool never_program = no_program && kept_programs >= lim.max_programs;
        bool retry = !never_place && !never_program;
        # the limit that is named is the one that keeps the call from running for good, if there is one
        if (retry ? no_place : never_place) {
            return <ExceptionInfo>{
                "err": ErrorLimit,
                "desc": p.sources >= lim.max_concurrent
                    ? sprintf("the running triggers of the tenant hold all %d places for its calls; stop one or raise "
                        "\"max_concurrent\"", lim.max_concurrent)
                    : sprintf("the tenant runs %d calls already, its limit", p.running),
                "arg": {"limit": "concurrency", "max": lim.max_concurrent, "waited_ms": 0, "retry": retry},
            };
        }
        return <ExceptionInfo>{
            "err": ErrorLimit,
            "desc": source_programs >= lim.max_programs
                ? sprintf("the running triggers of the tenant hold all %d programs of app %y; stop one or raise "
                    "\"max_programs\"", lim.max_programs, app)
                : sprintf("the tenant uses %d programs for app %y already, its limit", programs, app),
            "arg": {"limit": "programs", "max": lim.max_programs, "waited_ms": 0, "retry": retry},
        };
    }

    #! Returns the refusal for a call that has room, but waits for its turn after other calls for its app; called with
    #! the lock held
    private:internal static hash<ExceptionInfo> getTurnRefusal(string app) {
        return <ExceptionInfo>{
            "err": ErrorLimit,
            "desc": sprintf("other calls of the tenant for app %y wait too", app),
            "arg": {"limit": "programs", "max": limits.max_programs, "waited_ms": 0, "retry": True},
        };
    }

    #! Returns the error of a call that waited when the runner was shut down
    private:internal static hash<ExceptionInfo> getShutdownRefusal() {
        return <ExceptionInfo>{
            "err": ErrorCancelled,
            "desc": "the tenant action runner was shut down",
        };
    }

    #! Creates the entry of a call for its place; runs as trusted code (see init())
    private:internal static TenantPlace createPlace(string tenant, string app) {
        return new TenantPlace(tenant, app);
    }

    #! Takes the place and the program of a call, or puts the call in the queue of its tenant; called with the
    #! cancellation of the thread deferred
    /** The time limit of the call is computed here, before it waits.

        @param place the entry of the call
        @param caller the context that the time limit depends on
        @param own the time limit of the action in milliseconds, if there is one
        @param start the start of the call
        @param may_wait if the call can wait

        @throw TS-TENANT-LIMIT there is no room, and the call cannot wait
        @throw TS-TENANT-APP-UNSUPPORTED the app is not available for tenants
    */
    private:internal static hash<TsPlaceEntry> enterPlace(TenantPlace place, hash<TsTenantContext> caller, *int own,
            date start, bool may_wait) {
        # what an earlier grant left because of an error
        TenantActionRunner::grantPlaces(place.tenant);
        AutoLock al(lock);
        TenantActionRunner::checkAppAvailable(place.app);
        hash<TsPlaceEntry> rv = <TsPlaceEntry>{
            "lim": limits,
            "limit": TenantActionRunner::getTimeLimit(caller, "app", own, limits.max_timeout, start),
            "entered": now_us(),
            "seen": shutdowns,
        };
        hash<TsTenantPlaces> p = places{place.tenant} ?? <TsTenantPlaces>{};
        # after close() nobody waits anymore
        may_wait = may_wait && !closed;
        *hash<ExceptionInfo> refusal = TenantActionRunner::getRefusal(place.tenant, p, limits, True, place.app,
            TenantActionRunner::getHeldPlaces());
        if (!refusal) {
            if (!may_wait || !(select p.queue, $1.app == place.app)) {
                ++p.running;
                ++p.programs{place.app};
                places{place.tenant} = p;
                place.state = TenantPlaceState::Granted;
                return rv;
            }
            # a call for the same app that came before keeps its turn; the limits of waiting calls apply here too
            refusal = TenantActionRunner::getTurnRefusal(place.app);
        }
        if (may_wait && refusal.arg.retry) {
            int total = limits.max_waiting_calls_total ?? default_waiting_total;
            int own_max = min(limits.max_waiting_calls, (total + 1) / 2);
            if (p.queue.size() >= own_max) {
                refusal.desc += sprintf(", and %d of its calls wait already", own_max);
                refusal.arg.waiting = own_max;
                may_wait = False;
            } else if ((foldl $1 + $2, (map $1.queue.size(), places.iterator())) >= total) {
                refusal.desc += sprintf(", and %d calls of all tenants wait already", total);
                refusal.arg.waiting_total = total;
                may_wait = False;
            }
        }
        if (!may_wait || !refusal.arg.retry) {
            throw refusal.err, refusal.desc, refusal.arg;
        }
        place.refusal = refusal;
        p.queue += place;
        places{place.tenant} = p;
        place.state = TenantPlaceState::Waiting;
        rv.waits = True;
        return rv;
    }

    #! Waits until a call in the queue of its tenant has its place and its program
    /** @param place the entry of the call
        @param entry the result of enterPlace()
        @param capture the sandbox of the call: its interruption ends the wait

        @return the time limit of the call; if its time counts from the start of the program's code, the wait is taken
        off it

        @throw TS-TENANT-LIMIT there was no room until the longest wait was over, or there can be none anymore
        @throw TS-TENANT-TIMEOUT the time limit of the call is over
        @throw TS-TENANT-CANCELLED the runner was shut down
    */
    private:internal static hash<TsTimeLimit> waitForPlace(TenantPlace place, hash<TsPlaceEntry> entry,
            V8::SandboxCapture capture) {
        TenantActionRunner::placeAwaited();
        hash<TsTimeLimit> limit = entry.limit;
        # computed once: the check and the wait use the same end
        date own_end = limit.end ?? (entry.entered + milliseconds(limit.run_ms));
        date longest_end = entry.entered + milliseconds(entry.lim.max_wait);
        date end = own_end <= longest_end ? own_end : longest_end;
        if (capture.isSandboxed()) {
            capture.call(\TenantActionRunner::waitGranted(), place, end);
        } else {
            TenantActionRunner::waitGranted(place, end);
        }
        int waited = (now_us() - entry.entered).durationMilliseconds();
        if (place.state != TenantPlaceState::Granted) {
            hash<ExceptionInfo> refusal = place.refusal;
            if (refusal.err == ErrorLimit) {
                # the time of the call was over, and not only the longest wait
                if (refusal.arg.retry && own_end <= longest_end) {
                    TenantActionRunner::throwTimeout(limit, False);
                }
                refusal.arg.waited_ms = waited;
            }
            throw refusal.err, refusal.desc, refusal.arg;
        }
        if (!limit.end) {
            limit.run_ms -= waited;
        }
        # a place that came when the time was over is given back by the caller
        if (limit.end ? now_us() >= limit.end : limit.run_ms <= 0) {
            TenantActionRunner::throwTimeout(limit, False);
        }
        return limit;
    }

    #! Waits until a call is not in the queue anymore, or until \a end; called under the sandbox of the call
    /** An exception leaves the entry as it is: its owner gives back what it has (see leavePlace())
    */
    private:internal static waitGranted(TenantPlace place, date end) {
        {
            AutoLock al(lock);
            # the state is read again after each wake-up, also after one whose time was over: a place that was given
            # then counts, and an interruption of another thread wakes this one too
            while (place.state == TenantPlaceState::Waiting) {
                int left = (end - now_us()).durationMicroseconds();
                if (left <= 0) {
                    defer_thread_cancel(\TenantActionRunner::endWaitLocked(), place);
                    break;
                }
                # in whole milliseconds, rounded up: the wait does not end early, and it is never 0, which has no end
                place.cond.wait(lock, (left + 999) / 1000);
            }
        }
        defer_thread_cancel(\TenantActionRunner::logGrantErrors());
    }

    #! Ends the wait of a call whose time is over; called with the lock held and the cancellation of the thread deferred
    private:internal static endWaitLocked(TenantPlace place) {
        # what is free is given first: an earlier grant can have failed
        TenantActionRunner::grantLocked(place.tenant);
        if (place.state != TenantPlaceState::Waiting) {
            return;
        }
        hash<TsTenantPlaces> p = places{place.tenant} ?? <TsTenantPlaces>{};
        place.refusal = (select p.queue, $1.id == place.id)
            # each call that waits has the reason that it had when it came
            ? TenantActionRunner::getRefusal(place.tenant, p, limits, True, place.app, ()) ?? place.refusal
            # an error kept a shutdown from telling the call
            : TenantActionRunner::getShutdownRefusal();
        p.queue = TenantActionRunner::withoutPlace(p.queue, place);
        TenantActionRunner::setPlacesLocked(place.tenant, p);
        place.state = TenantPlaceState::Refused;
    }

    #! Returns a queue without an entry
    private:internal static list<TenantPlace> withoutPlace(list<TenantPlace> queue, TenantPlace place) {
        list<TenantPlace> rv = ();
        map rv += $1, queue, $1.id != place.id;
        return rv;
    }

    #! Checks a call that has waited and has its place now as a call that starts now
    /** @return the limits of the tenants now

        @throw TS-TENANT-CANCELLED the runner was shut down since the call asked for its place
        @throw TS-TENANT-APP-UNSUPPORTED the app was found not to be available for tenants
    */
    private:internal static hash<TsTenantLimits> checkWaited(string app, int seen, V8::SandboxCapture capture) {
        # a cancellation of the thread or an interruption of the sandbox that came with the place
        if (capture.isSandboxed()) {
            capture.call(\TenantActionRunner::checkStopped());
        } else {
            TenantActionRunner::checkStopped();
        }
        AutoLock al(lock);
        TenantActionRunner::checkOpenLocked(seen);
        TenantActionRunner::checkAppAvailable(app);
        return limits;
    }

    #! A wait, however short, sees a cancellation of the thread and an interruption of the sandbox that it runs under
    private:internal static checkStopped() {
        usleep(1us);
    }

    #! Gives back what a call has: its place and its program, or its position in the queue; called with the cancellation
    #! of the thread deferred
    /** It does so once, and nothing for a call that has nothing
    */
    private:internal static leavePlace(TenantPlace place) {
        {
            AutoLock al(lock);
            TenantPlaceState state = place.state;
            if (state != TenantPlaceState::Waiting && state != TenantPlaceState::Granted) {
                return;
            }
            # a host that gives back a place itself can have removed the entry
            hash<TsTenantPlaces> p = places{place.tenant} ?? <TsTenantPlaces>{};
            if (state == TenantPlaceState::Waiting) {
                p.queue = TenantActionRunner::withoutPlace(p.queue, place);
            } else {
                p = TenantActionRunner::withoutProgram(p, place.app, False);
                if (p.running) {
                    --p.running;
                }
            }
            TenantActionRunner::setPlacesLocked(place.tenant, p);
            place.state = TenantPlaceState::Left;
            TenantActionRunner::grantLocked(place.tenant);
        }
        TenantActionRunner::logGrantErrors();
    }

    #! Returns what a tenant holds after one of its programs for an app was given back
    private:internal static hash<TsTenantPlaces> withoutProgram(hash<TsTenantPlaces> p, string app, bool source) {
        if (p.programs{app} && !--p.programs{app}) {
            remove p.programs{app};
        }
        # a host can release a program without telling whose it was
        if (p.source_programs{app} && (source || p.source_programs{app} > (p.programs{app} ?? 0))
                && !--p.source_programs{app}) {
            remove p.source_programs{app};
        }
        return p;
    }

    #! Gives the free places and programs to the waiting calls of a tenant, or of all tenants; called with the
    #! cancellation of the thread deferred
    private:internal static grantPlaces(*string tenant) {
        {
            AutoLock al(lock);
            map TenantActionRunner::grantLocked($1), exists tenant ? (tenant,) : keys places;
        }
        TenantActionRunner::logGrantErrors();
    }

    #! Gives the free places and programs of a tenant to its waiting calls, in their order; called with the lock held
    #! and the cancellation of the thread deferred
    /** Called at each change that can make room.  A call for whose app there is no program is passed over and keeps its
        position.  A call that only event sources keep from running is refused.

        No exception is raised, as the caller often ends another call, whose result must not change: the errors are kept
        for logGrantErrors().  Everything that can fail comes before the first change.  If it fails, what is free stays
        free until the next change of the tenant's places, or until a waiting call of the tenant reaches the end of its
        time, which tries again: at most TsTenantLimits::max_wait.
    */
    private:internal static grantLocked(string tenant) {
        *hash<TsTenantPlaces> p = places{tenant};
        if (!p.queue) {
            return;
        }
        list<TenantPlace> granted = ();
        list<hash<auto>> refused = ();
        try {
            TenantActionRunner::grantStep("grant");
            list<TenantPlace> waiting = ();
            foreach TenantPlace place in (p.queue) {
                *hash<ExceptionInfo> refusal = TenantActionRunner::getRefusal(tenant, p, limits, True, place.app, ());
                if (!refusal) {
                    ++p.running;
                    ++p.programs{place.app};
                    granted += place;
                } else if (refusal.arg.retry) {
                    waiting += place;
                } else {
                    refused += {"place": place, "refusal": refusal};
                }
            }
            if (!granted && !refused) {
                return;
            }
            p.queue = waiting;
        } catch (hash<ExceptionInfo> ex) {
            grant_errors += {"tenant": tenant, "ex": ex};
            return;
        }
        # the counters have the calls before the calls know it
        places{tenant} = p;
        foreach TenantPlace place in (granted) {
            place.state = TenantPlaceState::Granted;
        }
        foreach hash<auto> i in (refused) {
            i.place.refusal = i.refusal;
            i.place.state = TenantPlaceState::Refused;
        }
        map TenantActionRunner::wakeLocked($1), granted;
        map TenantActionRunner::wakeLocked($1.place), refused;
    }

    #! Wakes a call that does not wait anymore; called with the lock held
    /** If this fails, the call sleeps with what it was given until its time is over, at most TsTenantLimits::max_wait,
        and goes on then, as it reads its state again
    */
    private:internal static wakeLocked(TenantPlace place) {
        try {
            TenantActionRunner::grantStep("signal");
            place.cond.signal();
        } catch (hash<ExceptionInfo> ex) {
            grant_errors += {"tenant": place.tenant, "ex": ex};
        }
    }

    #! Ends the wait of every call when the runner is shut down; called with the lock held and the cancellation of the
    #! thread deferred
    private:internal static refuseWaitingLocked() {
        hash<ExceptionInfo> refusal = TenantActionRunner::getShutdownRefusal();
        foreach string tenant in (keys places) {
            hash<TsTenantPlaces> p = places{tenant};
            list<TenantPlace> waiting = p.queue;
            if (!waiting) {
                continue;
            }
            p.queue = ();
            TenantActionRunner::setPlacesLocked(tenant, p);
            foreach TenantPlace place in (waiting) {
                place.refusal = refusal;
                place.state = TenantPlaceState::Refused;
                TenantActionRunner::wakeLocked(place);
            }
        }
    }

    #! Writes the errors of grants to the log; called without the lock, as a logger can wait, and with the cancellation
    #! of the thread deferred; raises no exception
    private:internal static logGrantErrors() {
        list<hash<auto>> errors;
        {
            AutoLock al(lock);
            if (!grant_errors) {
                return;
            }
            errors = grant_errors;
            grant_errors = ();
        }
        try {
            call_function(grant_errors_call, errors);
        } catch () {
            # the end of a call is not changed by a line of the log
        }
    }

    #! Writes the errors of grants to the log; runs as trusted code (see init())
    private:internal static writeGrantErrors(list<hash<auto>> errors) {
        # a call that the logger makes does not wait
        *bool no_wait_before = _no_wait;
        _no_wait = True;
        on_exit _no_wait = no_wait_before;
        foreach hash<auto> i in (errors) {
            TSAI::logIntern(LoggerLevel::LevelError, "tenant %y: free places could not be given to waiting calls: "
                "%s: %s", (i.tenant, i.ex.err, i.ex.desc), stderr);
        }
    }

    #! Sets a hook for tests that is called when a call has its place, before its values are copied; debug mode only
    /** The hook is called with no lock held, on the thread of the call

        @throw TS-TENANT-ERROR the calling code is sandboxed
    */
    static setTestPlaceHook(*code hook) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("setTestPlaceHook");
        test_place_hook = hook;
    }

    #! Sets a hook for tests that is called when the program of a call or a single poll was built; debug mode only
    /** The hook is called with no lock held, on the thread of the call or of the poll, before code of the app runs for
        the tenant

        @throw TS-TENANT-ERROR the calling code is sandboxed
    */
    static setTestBuildHook(*code hook) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("setTestBuildHook");
        test_build_hook = hook;
    }

    #! Sets a hook for tests of the status of apps; debug mode only
    /** The hook is called with no lock held, with a string and the name of the app: \c "probe" when the app was
        loaded for a probe, \c "wait" before the thread waits for the probe of another thread, \c "build" before the
        result of a failed build for a call is recorded, and \c "refusal" before the refusal of a running function is

        @throw TS-TENANT-ERROR the calling code is sandboxed
    */
    static setTestProbeHook(*code hook) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("setTestProbeHook");
        test_probe_hook = hook;
    }

    #! Sets a hook for tests that is called when a call has entered the queue of its tenant; debug mode only
    /** The hook is called with no lock held, on the thread of the call, before the call waits

        @throw TS-TENANT-ERROR the calling code is sandboxed
    */
    static setTestWaitHook(*code hook) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("setTestWaitHook");
        test_wait_hook = hook;
    }

    #! Sets a hook for tests that is called when places are given to waiting calls; debug mode only
    /** The hook is called with the runner's lock held, on the thread that gives the places: with \c "grant" before
        anything is changed, and with \c "signal" before each call is woken.  An exception that it raises is handled as
        an error of that step

        @throw TS-TENANT-ERROR the calling code is sandboxed
    */
    static setTestGrantHook(*code hook) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("setTestGrantHook");
        test_grant_hook = hook;
    }

    #! Sets the time between two lines of the log about promise rejections for tests; debug mode only
    /** @param us the time in microseconds; if not given, RejectionLogTime

        @throw TS-TENANT-ERROR the calling code is sandboxed
    */
    static setTestRejectionLogTime(*int us) [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("setTestRejectionLogTime");
        AutoLock al(rejection_lock);
        test_rejection_log_time = us;
    }

    #! Called when a call has its place among the concurrent calls of its tenant, before its values are copied
    private:internal static placeTaken() {
        @debug {
            *code hook = test_place_hook;
            if (hook) {
                hook();
            }
        }
    }

    #! Calls the hook for tests of probeApps(), if any (see setTestProbeHook())
    private:internal static callProbeHook(string what, string app) {
        @debug {
            *code hook = test_probe_hook;
            if (hook) {
                hook(what, app);
            }
        }
    }

    #! Called when a call has entered the queue of its tenant
    private:internal static placeAwaited() {
        @debug {
            *code hook = test_wait_hook;
            if (hook) {
                hook();
            }
        }
    }

    #! Called in the steps of a grant; the caller holds the lock
    private:internal static grantStep(string step) {
        @debug {
            *code hook = test_grant_hook;
            if (hook) {
                hook(step);
            }
        }
    }

    #! Called when the program of a call or a single poll was built, before its code runs
    private:internal static programBuilt() {
        @debug {
            *code hook = test_build_hook;
            if (hook) {
                hook();
            }
        }
    }

    #! Returns a copy of the members of a list or a hash of a tenant's call, each checked as a value of its own
    /** As plainCopy(), with the depth limit applied to each member, as to the value that the caller gave for it, and
        the values of all the members counted with \a used (V8::SandboxCapture::copyPlainDataMembers()): the
        arguments of a call are checked as the values given to the call were, and however many arguments a call has,
        its values are counted together (qoretechnologies/qore#9266)

        @param v the list or the hash
        @param what the name of the value, for the error
        @param used as for plainCopy()

        @return the copy of \a v

        @throw TS-TENANT-ERROR as plainCopy()
    */
    private:internal static auto plainCopyMembers(auto v, string what, reference<hash<TsPlainCount>> used) {
        return TenantActionRunner::checkPlainCopy(V8::SandboxCapture::copyPlainDataMembers(v, used.values, used.bytes,
            used.max_bytes), what, \used);
    }

    #! Returns copies of the values that a call gives a tenant's program, with one count of values for all of them
    /** Used by run() before the program is taken and by execCall() in the trusted call, on the same values, so that
        the second check refuses no value that the first took

        @param vals the values: \c args (the arguments of an action's function), \c record (the request of a record
        action) and \c dctx (the data context of a record action), each copied member by member, and \c data_context
        (the data context of the thread), copied as one value

        @return the copies, with the keys of \a vals that exist; if \c data_context is refused,
        \c data_context_error, a hash with \c desc and \c arg of the error, is there in its place, as a call that does
        not read it is made

        @throw TS-TENANT-ERROR as plainCopy(), with a path rooted at \c call; not for \c data_context
    */
    private:internal static hash<auto> checkCallValues(hash<auto> vals, int max_bytes) {
        hash<TsPlainCount> used = TenantActionRunner::newPlainCount(max_bytes);
        hash<auto> rv = {};
        if (exists vals.args) {
            rv.args = TenantActionRunner::plainCopyMembers(vals.args, "call.args", \used);
        }
        if (exists vals.record) {
            rv.record = TenantActionRunner::plainCopyMembers(vals.record, "call.record", \used);
        }
        if (exists vals.dctx) {
            rv.dctx = cast<hash<DataContextInfo>>(TenantActionRunner::plainCopyMembers(vals.dctx, "call.ctx",
                \used));
        }
        # last, so that no other value is refused for the values that it has
        if (exists vals.data_context) {
            try {
                rv.data_context = TenantActionRunner::plainCopy(vals.data_context, "call.data_context", \used);
            } catch (hash<ExceptionInfo> ex) {
                if (ex.err != ErrorContext) {
                    rethrow;
                }
                rv.data_context_error = {"desc": ex.desc, "arg": ex.arg};
            }
        }
        return rv;
    }

    #! Returns copies of the values that an event source gives a tenant's program, with one count of values
    /** Used by startEvents() before the program is taken and by startEventThread() in the trusted call, on the same
        values, so that the second check refuses no value that the first took; each member of the context is checked
        for depth as a value of its own: the event options are a member of it, and are checked as when they entered

        @param checkpoint the checkpoint of the source
        @param dctx the data context of the source, with its options
        @param max_bytes the greatest size of the values

        @return a hash with \c checkpoint and \c dctx, the copies

        @throw TS-TENANT-ERROR as plainCopy(), with a path rooted at \c call
    */
    private:internal static hash<auto> checkEventValues(auto checkpoint, hash<DataContextInfo> dctx,
            int max_bytes) {
        hash<TsPlainCount> used = TenantActionRunner::newPlainCount(max_bytes);
        return {
            "checkpoint": TenantActionRunner::plainCopy(checkpoint, "call.checkpoint", \used),
            "dctx": cast<hash<DataContextInfo>>(TenantActionRunner::plainCopyMembers(dctx, "call.ctx", \used)),
        };
    }

    #! Returns the copy of a value, or refuses the value (see plainCopy()); adds the values of the copy to \a used
    private:internal static auto checkPlainCopy(hash<auto> h, string what, reference<hash<TsPlainCount>> used) {
        if (h.ok) {
            used.values = h.values;
            used.bytes = h.bytes;
            return h.value;
        }
        string path = what + h.path;
        if (h.limit) {
            throw ErrorContext, sprintf("%s is past a limit of a tenant's call (%s): its values are plain data only, "
                "nested at most 1000 levels deep, with at most 1000000 values%s in all the values of the call", path,
                h.type, used.max_bytes ? sprintf(" and %d bytes", used.max_bytes) : ""),
                {"path": path, "type": h.type, "limit": h.limit};
        }
        throw ErrorContext, sprintf("%s is a value of type %y, which a tenant's call does not take: its values are "
            "plain data only, never an object, a closure, a call reference or a reference", path, h.type),
            {"path": path, "type": h.type};
    }

    #! Returns a copy of a tenant context that is plain data, validated (qoretechnologies/qore#9266)
    /** @param ctx the context
        @param used as for plainCopy()

        @throw TS-TENANT-ERROR the context is not plain data (see plainCopy()), or it has no tenant
    */
    private:internal static hash<TsTenantContext> tenantContext(hash<auto> ctx, reference<hash<TsPlainCount>> used) {
        hash<TsTenantContext> rv = cast<hash<TsTenantContext>>(TenantActionRunner::plainCopy(ctx, "ctx", \used));
        TenantActionRunner::checkContext(rv);
        return rv;
    }

    #! Returns a value as plain data: no object, closure or call reference (a pure conversion)
    static auto plainData(auto v) {
        switch (v.typeCode()) {
            case NT_HASH: return map {$1.key: TenantActionRunner::plainData($1.value)}, v.pairIterator();
            case NT_LIST: return map TenantActionRunner::plainData($1), v;
            case NT_OBJECT:
                if (v instanceof V8::JavaScriptObject) {
                    return TenantActionRunner::plainData(v.toData());
                }
                return NOTHING;
            case NT_CLOSURE:
            case NT_CALLREF:
                return NOTHING;
        }
        return v;
    }

    #! Builds a program for the app as trusted code
    private:internal static hash<auto> buildTrusted(string app) {
        # built as trusted code, with no data of the tenant: the app's name is checked against the index
        return call_function(build, app);
    }

    #! Builds a new program of a single poll or an event source: a program serves one call or one event source
    /** @param tenant the tenant
        @param app the app

        @throw TS-TENANT-LIMIT the tenant has its limit of programs for the app already: a poll or an event source does
        not wait
    */
    private:internal static hash<auto> getProgram(string tenant, string app) {
        defer_thread_cancel(\TenantActionRunner::takeProgram(), tenant, app);
        on_error defer_thread_cancel(\TenantActionRunner::doReleaseProgram(), tenant, app, NOTHING, False);
        # the thread holds the program with its last place from here on (see getHeldPlaces())
        if (*list<hash<TsHeldPlace>> held = _held_places) {
            held[held.size() - 1].app = app;
            _held_places = held;
        }
        return TenantActionRunner::newProgram(app);
    }

    #! Counts a program of a single poll or an event source; called with the cancellation of the thread deferred
    private:internal static takeProgram(string tenant, string app) {
        {
            AutoLock al(lock);
            hash<TsTenantPlaces> p = places{tenant} ?? <TsTenantPlaces>{};
            *hash<ExceptionInfo> refusal = TenantActionRunner::getRefusal(tenant, p, limits, False, app,
                TenantActionRunner::getHeldPlaces());
            if (refusal) {
                throw refusal.err, refusal.desc, refusal.arg;
            }
            ++p.programs{app};
            places{tenant} = p;
        }
    }

    #! Builds a new program for an app; the caller has counted it for its tenant
    private:internal static hash<auto> newProgram(string app) {
        # before the source is read: a registration sets the new source first, and then the mark
        # not known if the thread is stopped before
        int mark = 0;
        try {
            mark = TenantAppStatuses::getMark(app);
            hash<auto> pgm = TenantActionRunner::buildTrusted(app);
            pgm.mark = mark;
            return pgm;
        } catch (hash<ExceptionInfo> ex) {
            hash<ExceptionInfo> mapped = TenantActionRunner::mapBuildError(app, mark, ex);
            throw mapped.err, mapped.desc, mapped.arg;
        }
    }

    #! Discards the program of a single poll or an event source, and gives it back; see discardProgram()
    /** @param source if the program is counted as one of an event source (see countSource())
    */
    private:internal static releaseProgram(string tenant, string app, hash<auto> pgm, bool source = False) {
        on_exit defer_thread_cancel(\TenantActionRunner::doReleaseProgram(), tenant, app, pgm.id, source);
        TenantActionRunner::readRejections(app, pgm);
    }

    #! Discards a program that served its call or event source; it is never used again
    /** The trusted code that ran it terminated it before (see execCall() and TenantEventSource::cleanup()); a program
        whose call did not start ran no code of a call.  The thread can be cancelled, or its %Program interrupted:
        the program is discarded in either case.  The program of a call is given back with its place (see leavePlace()).
    */
    private:internal static discardProgram(string app, hash<auto> pgm) {
        on_exit defer_thread_cancel(\TenantActionRunner::unmapProgram(), pgm.id);
        TenantActionRunner::readRejections(app, pgm);
    }

    #! Reads the promise rejections of a program that is discarded, for the last time
    private:internal static readRejections(string app, hash<auto> pgm) {
        on_exit defer_thread_cancel(\TenantActionRunner::endRejections(), pgm.id);
        # also when the thread is cancelled: nothing else reads the rejections of the program
        defer_thread_cancel(\TenantActionRunner::noteRejections(), app, pgm.action, pgm);
    }

    #! Removes the entry of a program from the program map; called with the cancellation of the thread deferred
    private:internal static unmapProgram(string id) {
        AutoLock al(lock);
        TsaiProcessState::Internal.poolUnmapProgram(id);
    }

    #! Gives back a program of a tenant, to its waiting calls first, and removes its entry in the program map, if any;
    #! called with the cancellation of the thread deferred
    private:internal static doReleaseProgram(string tenant, string app, *string id, bool source) {
        {
            AutoLock al(lock);
            if (*hash<TsTenantPlaces> p = places{tenant}) {
                TenantActionRunner::setPlacesLocked(tenant, TenantActionRunner::withoutProgram(p, app, source));
                TenantActionRunner::grantLocked(tenant);
            }
            if (id) {
                TsaiProcessState::Internal.poolUnmapProgram(id);
            }
        }
        TenantActionRunner::logGrantErrors();
    }

    #! Returns the catalogue of an app: its pool, its script and the directories that its programs may load from
    /** The catalogue given with setCatalogue(), else the catalogue that registered the app: the master catalogue
        (\c QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT) or a script of \c QORE_TYPESCRIPT_ACTION_SCRIPTS
    */
    private:internal static *hash<auto> getSource(string app) {
        *JavaScriptProgramPool pool = TsaiProcessState::app_pools{app};
        if (catalogue_pool && (!pool || pool == catalogue_pool)) {
            return {
                "pool": catalogue_pool,
                "script": catalogue_script,
                "roots": catalogue_roots ?? (dirname(dirname(catalogue_script)),),
                "master": False,
            };
        }
        *JavaScriptProgramPool master = TypeScriptActionInterfacePriv::getMaster();
        # an app registered from the index has no pool until it is loaded: it is the master catalogue's
        if (!pool && master && TsaiProcessState::app_load_paths{app}) {
            pool = master;
        }
        if (!pool) {
            return;
        }
        string script = TsaiProcessState::Internal.poolScriptPath(pool);
        string dir = dirname(script);
        if (pool == master) {
            # the catalogue's directory: its distribution and its node_modules
            return {"pool": pool, "script": script, "roots": (dirname(dir),), "master": True};
        }
        # a script app: its directory, and the node_modules directories above it (see getScriptRoots())
        return {"pool": pool, "script": script, "master": False};
    }

    #! Returns the directories that the programs of a script app may load: its directory, and the node_modules
    #! directories above it, as Node.js resolves them; reads the file system, so it runs in the trusted build only
    private:internal static list<string> getScriptRoots(string dir) {
        list<string> roots = (dir,);
        for (string d = dirname(dir); ; d = dirname(d)) {
            if (is_dir(d + DirSep + "node_modules")) {
                roots += d + DirSep + "node_modules";
            }
            if (d == dirname(d)) {
                break;
            }
        }
        return roots;
    }

    #! Builds and seals a restricted program for an app; runs as trusted code (see init())
    private:internal static hash<auto> buildProgram(string app) {
        *hash<auto> src = TenantActionRunner::getSource(app);
        if (!src) {
            throw ErrorContext, sprintf("no TypeScript catalogue registered app %y", app);
        }
        string script = src.script;
        JavaScriptProgramPool pool = src.pool;
        *string load_path = src.master ? TenantActionRunner::getAppDir(app) : NOTHING;
        string dir = dirname(script);
        string source = ResponseSource + TypeScriptActionInterfacePriv::getDefaultCode(script, dir)
            + ReadOnlyFile::readTextFile(script);
        # the key of the program's bridge: the bridge finds the call that the program serves by it (see bridge())
        string bridge_key = UUID::get();
        {
            AutoLock al(bridge_lock);
            building{bridge_key} = True;
        }
        on_exit defer_thread_cancel(\TenantActionRunner::endBuild(), bridge_key);
        V8::JavaScriptProgram pgm(source, script, {
            "restricted": True,
            "roots": src.roots ?? TenantActionRunner::getScriptRoots(dir),
            "bridge": string sub (string json, *binary body) {
                return TenantActionRunner::bridge(json, body, bridge_key, app);
            },
            "body_account": string sub (string json) {
                return TenantActionRunner::accountBody(json, bridge_key, app);
            },
            # checked before anything is copied; takeRequest() makes the exact check, with an error that names the limit
            "max_request_size": 2 * MaxRequestRest,
            "max_body_size": TenantActionRunner::getLimits().max_request_body,
        });
        # the apps that the program registers are mapped to the pool that registered the catalogue
        TsaiProcessState::Internal.poolMapProgram(pool, pgm);
        string id = pgm.uniqueHash();
        on_error defer_thread_cancel(TsaiProcessState::Internal.poolUnmapProgram, id);
        hash<string, code> calls;
        {
            # the app's action functions are captured in the program's own map; no global state is changed
            PoolCloneModeHelper clone_helper();
            JavaScriptObject catalogue = pgm.getGlobal().exports.actionsCatalogue;
            # the catalogue's methods can be on its prototype: they are called, not looked up in its own properties
            # the interface registers only while the program is built: catalogue code that keeps it cannot change the
            # process-wide registries later (qoretechnologies/qore#7185)
            if (load_path) {
                catalogue.loadAppFromPath(TsaiProcessState::CloneApi, load_path);
            } else {
                catalogue.registerAppActions(TsaiProcessState::CloneApi);
            }
            calls = PoolCloneModeHelper::getClosures() ?? {};
        }
        pgm.seal();
        # the build ends at the seal: from now on a request of the program is made only for the call that it serves
        TenantActionRunner::endBuild(bridge_key);
        hash<auto> rv = {
            "pgm": pgm,
            "id": id,
            "call_map": calls,
            "bridge_key": bridge_key,
        };
        # what was rejected until now comes from the loading of the app, not from the call; also writes the lines of
        # earlier calls that are due
        on_error defer_thread_cancel(\TenantActionRunner::endRejections(), id);
        TenantActionRunner::logRejections(app, NOTHING, pgm, id, True);
        return rv;
    }

    #! Returns the function of a call in a tenant's program
    /** @return @ref nothing if the program has none, also if it has one of the name but the host's own code registered
        the action: the program has the functions of the app's own code only
    */
    private:internal static *code getFunction(hash<auto> pgm, string key) {
        *hash<AsyncCallInfo> api = TsaiProcessState::acmap{key};
        if (exists api.action && TsaiProcessState::Internal.isHostAction(api.app, api.action)) {
            return;
        }
        return pgm.call_map{key};
    }

    #! Records that the program with the given bridge is no longer being built
    private:internal static endBuild(string bridge_key) {
        AutoLock al(bridge_lock);
        remove building{bridge_key};
    }

    #! The host bridge of the restricted programs: makes a request for the program (JSON in and out, the body as bytes)
    /** On a tenant's call, the request is made under the calling code's sandbox; while a program is built (a trusted
        build, with no tenant), as trusted code.  The call is the one that the program serves (see
        ProgramCallBinding), whatever thread the program's code runs on: code that an \c await or a timer resumes runs
        on other threads than the call's.  A sealed program that serves no call (code that runs after its call ended,
        in a timer or a promise that it left) makes no request: it is refused, never made as trusted code.
    */
    static private:internal string bridge(string json, *binary body, string bridge_key, string app) {
        hash<auto> req = parse_json(json);
        hash<auto> place = TenantActionRunner::takeRequest(bridge_key, app, body.size(), json.size());
        # also in a cancelled thread: what is not given back here would be kept as long as the process runs
        on_exit defer_thread_cancel(\TenantActionRunner::endRequest(), bridge_key, place.id);
        *hash<auto> call = place.call;
        # the thread that makes the request (often not the call's own) serves the tenant while it does: the module's
        # log marks and bounds what it logs for it (TSAI::forTenant())
        *hash<auto> old_call = _tenant_call;
        if (call) {
            _tenant_call = call;
        }
        on_exit {
            if (old_call) {
                _tenant_call = old_call;
            } else {
                remove _tenant_call;
            }
        }
        try {
            if (call && call.capture.isSandboxed()) {
                return call.capture.call(\TenantActionRunner::doRequest(), req, body, call, bridge_key, place.id);
            }
            return TenantActionRunner::doRequest(req, body, call, bridge_key, place.id);
        } catch (hash<ExceptionInfo> ex) {
            # only the cut of this request; a cancellation by other code stays what it is
            if (place.scope.isOwn(ex)) {
                throw ErrorTimeout, "the request was ended: it ran until the end of its call or for the longest time "
                    "of a call";
            }
            rethrow;
        }
    }

    #! Returns the limits of the tenants' calls, for the module's own code
    private:internal static hash<TsTenantLimits> getLimits() {
        AutoLock al(lock);
        return limits;
    }

    #! Returns the time in milliseconds that a request may take that the module makes itself for the calling code
    /** It is the limit of the caller's other calls: the time that a tenant's call has left if the calling thread runs
        one, the longest time of a call for other tenant code, and the call time limit of the module for the host's code

        @param own the action's own time limit, if any; it replaces that of the module for the host's code
    */
    private:internal static int getRequestTime(*date own) {
        if (*date deadline = _tenant_call.deadline) {
            return max(get_duration_milliseconds(deadline - now_us()), 0);
        }
        if (exists _tenant_call || TenantActionRunner::isTenantCode()) {
            return TenantActionRunner::getLimits().max_timeout;
        }
        return (own ?? TsaiProcessState::Internal.getCallTimeout()).durationMilliseconds();
    }

    #! Returns the room that is kept for request bodies now, in bytes
    /** For the host's monitoring, and for tests: all of it is given back when no request runs and no call does

        @return a hash with \c tenants (a hash of the room by tenant, without those that have none) and \c process (the
        part that counts for the limit of the process, see @ref TsTenantLimits::max_process_request_bodies)

        @throw TS-TENANT-ERROR the calling code is sandboxed

        @since TypeScriptActionInterface 1.5.2
    */
    static hash<auto> getRequestBodyUsage() [dom=PROCESS_CONTROL] {
        TenantActionRunner::checkTrusted("getRequestBodyUsage");
        AutoLock al(bridge_lock);
        return {"tenants": tenant_bodies, "process": process_bodies};
    }

    #! Takes a request that a program gives to its bridge: checks it, and keeps the room for its body
    /** The size of the body is that of the data that came here, whatever the program told accountBody()

        @param bridge_key the key of the program's bridge
        @param app the app of the program
        @param body the size in bytes of the body
        @param size the size in bytes of the rest of the request, its URL and its headers

        @return a hash with \c id (the ID of the request, for endRequest()), \c scope (the scope of the request on this
        thread, see cutRequests()) and \c call, the call that the program serves; there is no call while the program is
        built

        @throw TS-TENANT-EGRESS-DENIED the program serves no call
        @throw TS-TENANT-LIMIT the body or the rest of the request is too large, or there is no room for the body
    */
    private:internal static hash<auto> takeRequest(string bridge_key, string app, int body, int size) {
        hash<TsTenantLimits> lim = TenantActionRunner::getLimits();
        # before anything is taken, as this can fail; it ends with the request, or here if the request is refused.  It
        # has the longest time of a call as its own limit: while a program is built there is no call, and so no watchdog
        # that ends its requests (see cutRequests()); the end of a call comes at the same time or before
        CancellationScope scope(lim.max_timeout, "the request reached the end of its time");
        # also in a cancelled thread: what is taken and its record are one step
        hash<auto> rv = defer_thread_cancel(\TenantActionRunner::takeRequestIntern(), bridge_key, body, size, lim,
            scope);
        if (*hash<auto> refused = rv.refused) {
            # not deferred, as the host's logger can take long
            TenantActionRunner::logRefused(app, refused);
            throw ErrorLimit, refused.desc, refused.arg;
        }
        return rv;
    }

    #! Takes a request (see takeRequest()); called with the cancellation of the thread deferred
    /** @return as takeRequest(), or a hash with \c refused, the refusal of the body
    */
    private:internal static hash<auto> takeRequestIntern(string bridge_key, int body, int size,
            hash<TsTenantLimits> lim, CancellationScope scope) {
        *hash<auto> refused;
        {
            AutoLock al(bridge_lock);
            *hash<auto> call = program_calls{bridge_key};
            if (!call && !building{bridge_key}) {
                throw ErrorEgress, ErrorNoCall;
            }
            if (size > MaxRequestRest) {
                throw ErrorLimit, sprintf("the URL and the headers of the request have more than %d bytes",
                    MaxRequestRest), {"limit": "request_headers", "max": MaxRequestRest};
            }
            refused = TenantActionRunner::checkBodyLocked(bridge_key, body, lim.max_request_body);
            if (!refused && call && body) {
                refused = TenantActionRunner::keepBodyLocked(bridge_key, bodies{bridge_key}.held ?? 0,
                    (bodies{bridge_key}.sending ?? 0) + body, lim);
            }
            if (!refused) {
                string id = (++request_seq).toString();
                requests{bridge_key}{id} = {
                    "tid": gettid(),
                    "body": call ? body : 0,
                    "end": call.deadline ?? (now_us() + lim.max_timeout),
                    "scope": scope,
                };
                # an error of the call that comes later has another reason
                if (call.refused_body) {
                    remove program_calls{bridge_key}.refused_body;
                }
                return {"id": id, "scope": scope, "call": call};
            }
        }
        return {"refused": refused};
    }

    #! Ends a request that takeRequest() took, and gives back the room for its body
    /** Called with the cancellation of the thread deferred
    */
    private:internal static endRequest(string bridge_key, string id) {
        call_function(leave_request_call, bridge_key, id);
        AutoLock al(bridge_lock);
        int body = requests{bridge_key}{id}.body;
        remove requests{bridge_key}{id};
        if (!requests{bridge_key}) {
            remove requests{bridge_key};
        }
        if (body) {
            bodies{bridge_key}.sending -= body;
            TenantActionRunner::giveBackLocked(bridge_key);
        }
    }

    #! Takes a request from the ones that can be cut; runs as trusted code (see init())
    /** Called on the thread of the request, with its cancellation deferred.  The scope of the request ends here, and
        with it a cut that was made: none can reach the thread later, in its next request or in other code.  A
        cancellation of the thread by other code, such as the host's, stays pending
    */
    private:internal static leaveRequest(string bridge_key, string id) {
        AutoLock al(bridge_lock);
        if (requests{bridge_key}{id}.tid) {
            requests{bridge_key}{id}.tid = 0;
            CancellationScope scope = requests{bridge_key}{id}.scope;
            scope.release();
        }
    }

    #! Cancels the requests of a program that run; for trusted code
    /** Only the request is cancelled (see CancellationScope), not what its thread does after it.  Called by the
        watchdog of a call or an event source, and when a call has ended.  A request that no call has ends with the
        limit of its scope (see takeRequest())

        @param bridge_key the key of the program's bridge
        @param now cancel only the requests whose latest time is before this time; if not given, all
    */
    private:internal static cutRequests(string bridge_key, *date now) {
        AutoLock al(bridge_lock);
        foreach hash<auto> i in (requests{bridge_key}.pairIterator()) {
            hash<auto> req = i.value;
            if (!req.tid || req.tid == gettid() || (now && now <= req.end)) {
                continue;
            }
            CancellationScope scope = req.scope;
            # nothing happens if it was cancelled before
            scope.cancel("the request reached the end of its time");
        }
    }

    #! Keeps the room for the request bodies of a program that serves a call; called with bridge_lock held
    /** The program's number and the bridge's are for the same bytes while a request runs, so the greater one counts: a
        body is counted once, also if the request is redirected.  No number is greater than \c MaxCount, so that no sum
        here can overflow

        @param bridge_key the key of the program's bridge
        @param held the bytes that the program holds, as it says; checked with isCount()
        @param sending the bytes of its requests that run
        @param lim the limits

        @return if there is no room, a hash with \c code (for the program's code), \c desc and \c arg; nothing is
        changed then
    */
    private:internal static *hash<auto> keepBodyLocked(string bridge_key, int held, int sending,
            hash<TsTenantLimits> lim) {
        @assert(held >= 0 && sending >= 0);
        string tenant = program_calls{bridge_key}.tenant;
        int old = bodies{bridge_key}.kept ?? 0;
        int need = max(held, sending);
        int kept = old;
        if (need > old) {
            int others = (tenant_bodies{tenant} ?? 0) - old;
            int process = process_bodies - max(0, others + old - FreeTenantBodies);
            # a whole step, or if there is no room for it, what is needed
            *string limit;
            foreach int size in ((need + BodyStep - 1) / BodyStep * BodyStep, need) {
                int counted = max(0, others + size - FreeTenantBodies);
                limit = others + size > lim.max_request_bodies ? "max_request_bodies"
                    : (counted && process + counted > lim.max_process_request_bodies ? "max_process_request_bodies"
                    : NOTHING);
                if (!limit) {
                    kept = size;
                    break;
                }
            }
            if (limit) {
                hash<auto> refused = {
                    "code": "ERR_REQUEST_BODY_NO_ROOM",
                    "desc": sprintf("there is no room for the body of the request now: the requests that %s have at "
                        "the same time can have %d bytes together, the limit of the server's option %y; a later try "
                        "can work",
                        limit == "max_request_bodies" ? "the workspace's calls" : "all calls of the server process",
                        lim{limit}, limit),
                    "arg": {"limit": limit.substr(4), "max": lim{limit}},
                };
                return TenantActionRunner::recordRefusedLocked(bridge_key, refused);
            }
        }
        bodies{bridge_key} = {"tenant": tenant, "held": held, "sending": sending, "kept": old};
        TenantActionRunner::setKeptLocked(bridge_key, kept);
    }

    #! Gives back the room that the request bodies of a program do not need any more; called with bridge_lock held
    private:internal static giveBackLocked(string bridge_key) {
        hash<auto> b = bodies{bridge_key};
        int need = max(b.held, b.sending);
        TenantActionRunner::setKeptLocked(bridge_key, min(b.kept, (need + BodyStep - 1) / BodyStep * BodyStep));
        if (!need) {
            remove bodies{bridge_key};
        }
    }

    #! Sets the room that is kept for a program, and the totals with it; called with bridge_lock held
    private:internal static setKeptLocked(string bridge_key, int kept) {
        hash<auto> b = bodies{bridge_key};
        int old_total = tenant_bodies{b.tenant} ?? 0;
        int total = old_total - b.kept + kept;
        @assert(total >= 0);
        # a total below 0 would lift the limit for all that comes later
        total = max(0, total);
        bodies{bridge_key}.kept = kept;
        process_bodies += max(0, total - FreeTenantBodies) - max(0, old_total - FreeTenantBodies);
        @assert(process_bodies >= 0);
        process_bodies = max(0, process_bodies);
        if (total) {
            tenant_bodies{b.tenant} = total;
        } else {
            remove tenant_bodies{b.tenant};
        }
    }

    #! Answers a program that asks before it keeps more bytes of the body of a request (JSON in and out)
    /** The answer to the program is an error's code and message, not an exception, so that the code of the app gets an
        error with a code of its own
    */
    private:internal static string accountBody(string json, string bridge_key, string app) {
        # also in a cancelled thread: the program tells with it what it does not hold any more
        hash<auto> rv = defer_thread_cancel(\TenantActionRunner::accountBodyIntern(), parse_json(json), bridge_key);
        if (*hash<auto> refused = remove rv.refused) {
            TenantActionRunner::logRefused(app, refused);
        }
        return make_json(rv);
    }

    #! Returns if a value that a program gave is a number of bytes: a whole number from 0 to \c MaxCount
    private:internal static bool isCount(auto v) {
        return v.typeCode() == NT_INT && v >= 0 && v <= MaxCount;
    }

    #! Answers a program that asks for room, or that gives it back (without \c body)
    /** The numbers are the program's own, so they are checked before anything is calculated with them or changed.  What
        the program says can only refuse it room, or keep room for it within the limits: takeRequest() counts the bytes
        that are sent by itself

        @return \c max (the greatest size of a body) and \c held (the bytes that the program can hold before it asks
        again), or \c code and \c message of an error; with \c refused, the refusal, if it must be logged
    */
    private:internal static hash<auto> accountBodyIntern(auto req, string bridge_key) {
        if (req.typeCode() != NT_HASH || !TenantActionRunner::isCount(req.held)
            || (req.hasKey("body") && !TenantActionRunner::isCount(req.body))) {
            return {
                "code": "ERR_REQUEST_BODY_COUNT",
                "message": "the size of the body of the request is not a whole number of bytes: the request is refused",
            };
        }
        hash<TsTenantLimits> lim = TenantActionRunner::getLimits();
        AutoLock al(bridge_lock);
        if (!program_calls{bridge_key}) {
            if (!exists req.body) {
                return {"held": 0};
            }
            if (!building{bridge_key}) {
                return {
                    "code": "ERR_REQUEST_BODY_NO_CALL",
                    "message": ErrorNoCall,
                };
            }
        }
        *hash<auto> refused;
        if (exists req.body) {
            # no call and no tenant while a program is built: all its bodies together have the limit of one
            refused = TenantActionRunner::checkBodyLocked(bridge_key, program_calls{bridge_key} ? req.body : req.held,
                lim.max_request_body);
        }
        if (!program_calls{bridge_key}) {
            return refused ? {"code": refused.code, "message": refused.desc}
                : {"max": min(lim.max_request_body, MaxBuildBody), "held": min(lim.max_request_body, MaxBuildBody)};
        }
        if (!refused) {
            if (!exists req.body) {
                if (bodies{bridge_key}) {
                    bodies{bridge_key}.held = min(bodies{bridge_key}.held, req.held);
                    TenantActionRunner::giveBackLocked(bridge_key);
                }
            } else {
                refused = TenantActionRunner::keepBodyLocked(bridge_key, req.held, bodies{bridge_key}.sending ?? 0,
                    lim);
            }
        }
        if (refused) {
            return {"code": refused.code, "message": refused.desc, "refused": refused};
        }
        return {
            "max": lim.max_request_body,
            "held": min(bodies{bridge_key}.kept ?? 0, (req.held + BodyStep - 1) / BodyStep * BodyStep),
        };
    }

    #! Records the refusal of a body for the call that a program serves, if any; called with bridge_lock held
    /** @return the refusal, with \c log (the tenant) if it must be logged now (see logRefused()): once for a call and a
        limit, so that an app that tries again and again does not fill the log, and again after a time for an event
        source, which can run for days
    */
    private:internal static hash<auto> recordRefusedLocked(string bridge_key, hash<auto> refused) {
        *hash<auto> call = program_calls{bridge_key};
        if (!call) {
            return refused;
        }
        program_calls{bridge_key}.refused_body = refused;
        string limit = refused.arg.limit;
        date now = now_us();
        if (call.refused_logged{limit} && now - call.refused_logged{limit} < RefusalLogInterval) {
            return refused;
        }
        program_calls{bridge_key}.refused_logged{limit} = now;
        return refused + {"log": call.tenant};
    }

    #! Logs the refusal of a body for the operator of the server, who can change the limit
    /** The app can handle the error, and the call can end with another one, such as that of its time limit.  Called
        without a lock, as the host's logger can take long, or call the runner.  The option and its value come first and
        are arguments of their own: a long argument is cut in the log of a tenant's call (see TSAI::writeMessage())
    */
    private:internal static logRefused(string app, hash<auto> refused) {
        if (refused.log) {
            TSAI::warn("option %y, %d bytes: the body of a request was refused: tenant %y, app %y",
                BodyLimitOptions{refused.arg.limit}, refused.arg.max, refused.log, app);
        }
    }

    #! Checks the size of the body of a request of a program; called with bridge_lock held
    /** A refusal is recorded for the call that the program serves (see raiseRefusedBody())

        @return for a body that is refused, a hash with \c code (for the program's code), \c desc and \c arg
    */
    private:internal static *hash<auto> checkBodyLocked(string bridge_key, int size, int max) {
        if (!program_calls{bridge_key} && max > MaxBuildBody) {
            max = MaxBuildBody;
        }
        if (size <= max) {
            return;
        }
        hash<auto> refused = {
            "code": "ERR_REQUEST_BODY_TOO_LARGE",
            "desc": program_calls{bridge_key}
                ? sprintf("the body of the request has more than %d bytes, the limit of the server's option "
                    "\"max_request_body\"; it cannot be sent, also not later", max)
                : sprintf("the body of a request that is made while the app is loaded has more than %d bytes", max),
            "arg": {"limit": "request_body", "max": max},
        };
        return TenantActionRunner::recordRefusedLocked(bridge_key, refused);
    }

    #! Raises the refusal of a body as the error of the call that a program serves, if it can be the reason of its error
    /** It can be if the program made no request that was accepted after the refusal.  The mark is on the call, as the
        libraries of an app put other texts in place of the error's own.  The app can have handled the refusal and
        failed for another reason: the error has its text as well, as the caller would get it without the refusal

        The error of the function is kept also if the thread is cancelled: the cancellation stays pending

        @param app the app
        @param bridge_key the key of the program's bridge
        @param ex the error of the call
        @param action the action, if the function of the call belongs to one
    */
    private:internal static raiseRefusedBody(string app, string bridge_key, hash<ExceptionInfo> ex,
            *string action) {
        defer_thread_cancel(\TenantActionRunner::raiseRefusedBodyIntern(), app, bridge_key, ex, action);
    }

    #! Raises the refusal of a body (see raiseRefusedBody()); called with the cancellation of the thread deferred
    private:internal static raiseRefusedBodyIntern(string app, string bridge_key, hash<ExceptionInfo> ex,
            *string action) {
        *hash<auto> refused;
        {
            AutoLock al(bridge_lock);
            refused = program_calls{bridge_key}.refused_body;
        }
        if (!refused) {
            return;
        }
        string app_error = TenantActionRunner::mapErrorInternal(app, ex, action, True, bridge_key).desc;
        if (app_error.contains(refused.desc)) {
            throw ErrorLimit, refused.desc, refused.arg;
        }
        throw ErrorLimit, sprintf("%s; the error of the app: %s", refused.desc, app_error),
            refused.arg + {"app_error": app_error};
    }

    #! Records the call that a program serves, or removes it with no \a call (see ProgramCallBinding)
    /** The end of the call and the hand-over of a request (see takeRequest()) are each one step under the lock: a
        request that is taken before the end keeps its own room, and one that comes after it is refused
    */
    private:internal static setProgramCall(string bridge_key, *hash<auto> call, int mark = 0) {
        {
            AutoLock al(bridge_lock);
            if (call) {
                if (program_calls{bridge_key}) {
                    throw ErrorContext, "the program already serves a call";
                }
                program_calls{bridge_key} = call;
                request_counts{bridge_key} = 0;
                program_marks{bridge_key} = mark;
                return;
            }
            remove program_calls{bridge_key};
            if (bodies{bridge_key}) {
                bodies{bridge_key}.held = 0;
                TenantActionRunner::giveBackLocked(bridge_key);
            }
            if (!requests{bridge_key}) {
                return;
            }
        }
        # a request on another thread that the call left
        call_function(cut_call, bridge_key);
    }

    #! Ends the requests of the call that a program serves, and returns how many were let through
    private:internal static int endRequests(string bridge_key) {
        TenantActionRunner::setProgramCall(bridge_key);
        AutoLock al(bridge_lock);
        return request_counts{bridge_key} ?? 0;
    }

    #! Returns the mark of the app from before the build of a program that serves a call, or served one
    private:internal static int getProgramMark(string bridge_key) {
        AutoLock al(bridge_lock);
        return program_marks{bridge_key} ?? 0;
    }

    #! Forgets the number of the requests of a call, and the mark of its app
    private:internal static forgetRequests(string bridge_key) {
        AutoLock al(bridge_lock);
        remove request_counts{bridge_key};
        remove program_marks{bridge_key};
    }

    #! Counts a request, or refuses it if its call has ended; called immediately before each request is sent
    /** The end of a call unbinds it from its program (see ProgramCallBinding).  The lock is not held while the request
        is sent: a call that ends at that moment ends it (see cutRequests()), and the service can have carried it out.
        The request is counted under the same lock that the end of the call takes
    */
    private:internal static checkBound(string bridge_key) {
        AutoLock al(bridge_lock);
        if (!program_calls{bridge_key}) {
            throw ErrorEgress, ErrorNoCall;
        }
        ++request_counts{bridge_key};
    }

    #! Records that a request of the call that a program serves is not repeated at another server
    /** The mark is on the call, not in the text of the error, which any code of the app can write

        @param bridge_key the key of the program
        @param server the scheme, the host and the port of the other server
        @param writes if the request can change data
    */
    private:internal static setRedirected(string bridge_key, string server, bool writes) {
        AutoLock al(bridge_lock);
        if (program_calls{bridge_key}) {
            program_calls{bridge_key}.redirected = {"server": server, "writes": writes};
        }
    }

    #! Returns what setRedirected() was called with for the call that a program serves, if it was
    private:internal static *hash<auto> getRedirectedTo(string bridge_key) {
        AutoLock al(bridge_lock);
        return program_calls{bridge_key}.redirected;
    }

    #! Records that a redirect of a request that writes was refused in the call that a program serves
    /** The record ends with the call.  The function of an event source has none: it runs until the source is stopped,
        and what it sends again after a while is a new request

        @param bridge_key the key of the program
        @param request the request (see getRequestKey())
        @param desc the error
    */
    private:internal static noteRefusedWrite(*string bridge_key, string request, string desc) {
        AutoLock al(bridge_lock);
        if (bridge_key && program_calls{bridge_key} && !program_calls{bridge_key}.continues) {
            program_calls{bridge_key}.refused_writes{request} = desc;
        }
    }

    #! Returns the error of a request that noteRefusedWrite() recorded in the same call
    /** The service may have carried the request out already, so that it gets it once, also if a library repeats it, as
        client libraries do with a request that failed without an answer
    */
    private:internal static *string getRefusedWrite(*string bridge_key, string request) {
        AutoLock al(bridge_lock);
        return bridge_key ? program_calls{bridge_key}.refused_writes{request} : NOTHING;
    }

    #! Returns what makes two requests of a call the same: the method, the URL and the body
    private:internal static string getRequestKey(string method, string url, *binary body) {
        return sprintf("%s %s %s", method, body ? body.toSHA256() : "", url);
    }

    #! Makes a request of the bridge, following redirects itself so that each hop is checked
    /** @param id the ID of the request (see takeRequest())
    */
    static private:internal string doRequest(hash<auto> req, *binary body, *hash<auto> call, string bridge_key,
            string id) {
        string url = req.url;
        string method = req.method ?? "GET";
        if (!body.size()) {
            body = NOTHING;
        }
        hash<auto> headers = req.headers ?? {};
        # the bytes sent (the body of each request whose connection was opened) and received (the body of the
        # response returned); both start at 0, as the meter is called with integers also when the request is refused
        # before either is counted (qore#7359)
        int bytes_out = 0;
        int bytes_in = 0;
        on_exit {
            # nothing cancels the thread for this request any more, and the meter runs without a cut's cancellation
            defer_thread_cancel(leave_request_call, bridge_key, id);
            if (call && egress_meter) {
                call_function(egress_meter, call.tenant, call.connection, bytes_out, bytes_in);
            }
        }
        # an event source's request can be cancelled by its stop (see TenantEventSource::stop())
        *TenantEventSource src = call.src;
        # wherever the request fails, also before it is sent, the status of an earlier request is not its own
        bool noted;
        on_error if (src && !noted) {
            src.noteStatus();
        }
        # a request of a library that follows a redirect itself (http.request() returns it as Node.js does): the origins
        # that redirected to this URL, and what the bridge returned with the redirect
        bool left = (req.step.left ?? False)
            || exists (select req.step.from, !TenantActionRunner::keepsCredentials($1, url))[0];
        *string wrote = req.step.wrote;
        # the request that writes, as the first server got it
        *string first = req.step.first;
        if (TenantActionRunner::writes(method)) {
            string request = TenantActionRunner::getRequestKey(method, url, body);
            if (*string refused = TenantActionRunner::getRefusedWrite(bridge_key, request)) {
                throw ErrorEgress, refused;
            }
            first = first ?? request;
        }
        on_error if (first && $1.err == ErrorEgress && $1.desc.contains(RedirectBodyError)) {
            TenantActionRunner::noteRefusedWrite(bridge_key, first, $1.desc);
        }
        if (left) {
            if (TenantActionRunner::writes(method)) {
                wrote = method;
            }
            headers = TenantActionRunner::getOtherOriginHeaders(url, headers, wrote ?? (body ? method : NOTHING),
                req.step.status ?? 0, call, bridge_key);
        }
        for (int hop = 0; hop <= MaxRedirects; ++hop) {
            # the end of the program does not end a request: no redirect is followed after the time limit of the call
            if (call.deadline && now_us() > call.deadline) {
                throw ErrorTimeout, "the call exceeded its time limit";
            }
            # the URL is sent as the program gave it: percent-encoded octets are never encoded again.  Only the authority
            # is given to Qore's URL parser and client, as the parser refuses some URLs with an "@" in the path or the
            # query; the policy gets the request target that is sent.  A "#" is sent percent-encoded: an app that puts a
            # name such as "order#1" into a URL without encoding it would get another resource otherwise
            # Node.js refuses a URL without a scheme (as "host/path" or "host:80@other/path"); Qore's client uses http
            if (url !~ /^https?:\/\//i) {
                throw ErrorEgress, "a request to a URL that is not an http or https URL is refused";
            }
            TenantActionRunner::checkUrlLength(url);
            (string base, string target) = TenantActionRunner::splitUrl(url);
            # as fetch() in Node.js; the text can hold a password and is not in the error
            if (base =~ /@|%40/) {
                throw ErrorEgress, req.step ? RedirectUserInfoError
                    : "a request to a URL with user information is refused: give the login in the connection";
            }
            url = base + target;
            hash<UrlInfo> ui = parse_url(base);
            ui.path = target;
            # Qore's clients connect to a UNIX domain socket when the URL's host is a path, which no host name is; it is
            # never a destination of a program, whatever the sandbox and the host's policy allow
            if (ui.host =~ /\//) {
                throw ErrorEgress, "a request to a UNIX domain socket is refused";
            }
            if (!ui.host.val()) {
                throw ErrorEgress, "a request to a URL without a host is refused";
            }
            TenantActionRunner::checkHost(base, ui.host);
            if (call && egress_policy) {
                list<string> ips = TenantActionRunner::resolve(ui.host);
                if (!call_function(egress_policy, call.tenant, call.connection, ui, ips)) {
                    throw ErrorEgress, "the host's egress policy refused the request";
                }
            }
            HTTPClient hc = TenantActionRunner::getClient({
                "url": base,
                "pre_encoded_urls": True,
                "redirect_passthru": True,
                # a response with an error status is returned as every other one: in the argument of an exception,
                # Qore's client masks the user information of every URL in the headers, also in a query
                "error_passthru": True,
                "timeout": req.timeout_ms ?? 60000,
                "connect_timeout": 30000,
                # the client stops at the limit while it receives and unpacks the body
                "max_response_body_size": MaxResponseBytes,
            }, call);
            hash<auto> info;
            hash<auto> resp;
            if (src) {
                TenantActionRunner::checkStack();
            }
            # what a stop of the event source cancels
            *CancellationScope stop;
            if (src && !(stop = src.enterRequest())) {
                throw ErrorContext, "the event source was stopped";
            }
            try {
                # a request that the sandbox refuses, or whose connection fails, sends nothing
                hc.connect();
                # the call can have ended since the bridge took the request, for example as its thread was cancelled
                if (call) {
                    TenantActionRunner::checkBound(bridge_key);
                }
                bytes_out += body ? body.size() : 0;
                resp = hc.send(body, method, target, headers, False, \info);
                if (src) {
                    call_function(leave_call, src);
                }
            } catch (hash<ExceptionInfo> ex) {
                if (src) {
                    # the stop's cancellation ends at once, before any other wait of the thread.  The call is deferred
                    # so that the request is left also if the tenant's sandbox is interrupted
                    defer_thread_cancel(leave_call, src);
                    # any other cancellation, of the request (see cutRequests()) or by other code, goes on
                    if (stop.isOwn(ex)) {
                        throw ErrorContext, "the event source was stopped";
                    }
                }
                if (ex.err == "NETWORK-ACCESS-DENIED") {
                    throw ErrorEgress, "the sandbox's network policy refused the request";
                }
                if (*string reason = TenantActionRunner::getCertificateError(ex)) {
                    string desc = sprintf("the certificate of the server%s was refused: %s",
                        hop ? " that the request was redirected to" : "", reason);
                    if (TenantActionRunner::isTlsAddress(base, call)) {
                        desc += ".  To use this server, give its certificate in the connection's option "
                            "ssl_pinned_cert, or the certificate of its CA in ssl_ca_cert_data.  The option "
                            "ssl_verify_cert is not used for requests of a workspace.";
                    }
                    throw ex.err, desc;
                }
                if (ex.err == "HTTP-CLIENT-RESPONSE-BODY-TOO-LARGE") {
                    throw ErrorLimit, "the response exceeds the size limit", {"limit": "response", "max":
                        MaxResponseBytes};
                }
                rethrow;
            }
            int status = resp.status_code ?? 0;
            if (src && status >= 400) {
                src.noteStatus(status);
                noted = True;
            }
            *hash<auto> step;
            if (status >= 300 && status < 400 && resp.location) {
                # also if the status changes the method to GET
                if (TenantActionRunner::writes(method)) {
                    wrote = method;
                }
                if (req.redirect == "manual") {
                    step = {
                        "left": left,
                        "wrote": wrote,
                        "first": first,
                        "status": status,
                    };
                }
            }
            if (status >= 300 && status < 400 && resp.location && req.redirect != "manual") {
                if (req.redirect == "error") {
                    throw ErrorEgress, "the request does not allow redirects, and the server redirected it";
                }
                TenantActionRunner::checkUrlLength(resp.location);
                # the Location value is a reference relative to the URL of this request (RFC 9110 section 10.2.2)
                string next = resolve_url(url, TenantActionRunner::normalizeLocation(resp.location),
                    RESOLVE_URL_NO_FRAGMENT);
                # also a value as "name:80/path", which has a scheme and no host, but which Qore's URL parser takes for a
                # host and its port
                if (next !~ /^https?:\/\//i) {
                    throw ErrorEgress, "the server redirected the request to a URL that is not an http or https URL";
                }
                TenantActionRunner::checkUrlLength(next);
                # user information in the address that the server gave, also percent-encoded, which the next hop would
                # refuse as the program's own: the user of the connection cannot change the server's address
                if (TenantActionRunner::splitUrl(next)[0] =~ /@|%40/) {
                    throw ErrorEgress, RedirectUserInfoError;
                }
                # the next request would send it as credentials
                hash<UrlInfo> next_info = parse_url(TenantActionRunner::splitUrl(next)[0]);
                if (exists next_info.username || exists next_info.password) {
                    throw ErrorEgress, RedirectUserInfoError;
                }
                # the credentials are for the origin that the program sends them to: they are removed for the rest of
                # the redirects, as fetch() does it, also if a later one leads back to that origin
                if (!TenantActionRunner::keepsCredentials(url, next)) {
                    left = True;
                }
                url = next;
                if ((status == 303 && method != "HEAD") || ((status == 301 || status == 302) && method == "POST")) {
                    method = "GET";
                    body = NOTHING;
                    # the headers that describe the body
                    headers -= (map $1, keys headers, $1 =~ /^(content-|transfer-encoding$)/i);
                }
                if (left) {
                    headers = TenantActionRunner::getOtherOriginHeaders(url, headers,
                        wrote ?? (body ? method : NOTHING), status, call, bridge_key);
                }
                continue;
            }
            *data out = resp.body;
            binary b = out.typeCode() == NT_STRING ? binary(out) : (out ?? binary());
            bytes_in += b.size();
            resp = TenantActionRunner::describeUnpackedBody(resp, b.size());
            if (status >= 300 && exists resp.location) {
                # a header that is given twice is a list
                resp.location = resp.location.typeCode() == NT_LIST
                    ? (map TenantActionRunner::maskLocation(url, $1), resp.location)
                    : TenantActionRunner::maskLocation(url, resp.location);
            }
            return make_json({
                "status": status,
                "status_text": resp.status_message ?? "",
                "headers": (map {$1.key: $1.value}, resp.pairIterator(), $1.key != "body"
                    && $1.key != "status_code" && $1.key != "status_message"),
                "body_b64": make_base64_string(b),
                # the program's own URL as it gave it, if the request was not redirected
                "url": hop ? url : req.url,
                # what the program's bootstrap gives with the next request if that one follows this redirect
                "step": step,
            });
        }
        throw ErrorEgress, "too many redirects";
    }

    #! Returns a response whose headers describe the body that the program gets
    /** Qore's client unpacks a body by the first coding of the \c Content-Encoding header and leaves the headers as
        they were received.  A library that reads the response with Node.js's http module unpacks the body by this
        header itself: the coding that is unpacked already is removed from it, with its parameters, and the length is
        the one of the unpacked body.

        A response without a body (as to a \c HEAD request), or with a coding that the client does not know, is returned
        as it is.

        @param resp the response of Qore's client
        @param size the size of the body that the program gets
    */
    private:internal static hash<auto> describeUnpackedBody(hash<auto> resp, int size) {
        # a body that unpacks to no data is an empty string
        if (!exists resp.body || resp."content-encoding".typeCode() != NT_STRING) {
            return resp;
        }
        # the client takes the first coding that the header names; what follows its name up to a comma belongs to it
        *list<*string> codings = (resp."content-encoding" =~ x/^[ \t]*([^ ,;]+)[^,]*[ \t,]*(.*)$/);
        if (codings[0] !~ /^((x-)?(gzip|deflate|bzip2)|br|zstd)$/i) {
            return resp;
        }
        if (codings[1].val()) {
            resp."content-encoding" = codings[1];
        } else {
            remove resp."content-encoding";
        }
        if (exists resp."content-length") {
            resp."content-length" = size.toString();
        }
        return resp;
    }

    #! Returns the reason for which a server's certificate was refused, or nothing if the error is another one
    /** The error of Qore's client names the subject of the certificate as well, which the caller does not get: it can
        be the name of a host that the caller has not given
    */
    private:internal static *string getCertificateError(hash<ExceptionInfo> ex) {
        if (ex.err != "SOCKET-SSL-ERROR" || ex.desc !~ /certificate verify failed/) {
            return;
        }
        *list<*string> m = (ex.desc =~ x/verify error (\d+)(?: depth \d+)?: ([^:]+)/);
        if (!m) {
            return "certificate verify failed";
        }
        return CertificateReasons{m[0]} ? sprintf("%s (%s)", CertificateReasons{m[0]}, m[1]) : m[1];
    }

    #! Returns the TLS options of the connection of a call, and the origin that they are for
    /** They are read from the context of the call before the program gets anything, so that neither the request of the
        action nor the app's code gives or changes them

        @param ctx the context of the call
        @param app the name of the app

        @return a hash with \c origin (the connection's own address, see getOrigin()), \c opts (the options that have a
        value, if any), or @ref nothing if the connection has no https address; a warning with the names of the options
        is logged then, as the requests are made without them.  It is no error: a server without TLS needs none of them,
        and an app's function can give the address after the login
    */
    private:internal static *hash<auto> getConnectionTls(hash<TsTenantContext> ctx, string app) {
        *hash<auto> opts = map {$1.key: $1.value}, ctx.conn_opts.pairIterator(), TlsOptions{$1.key}
            && exists $1.value && $1.value !== NULL
            # an empty value, as of an empty form field, counts as not set
            && (($1.value.typeCode() != NT_STRING && $1.value.typeCode() != NT_BINARY) || $1.value.size());
        *list<auto> origin = TenantActionRunner::getTlsOrigin(ctx.conn_opts.url);
        if (!origin) {
            if (opts) {
                try {
                    TSAI::warn("tenant %y: connection %y of app %y: the TLS options %y are not used for the requests of "
                        "the app's code, as the connection has no https address", ctx.tenant, ctx.connection, app,
                        keys opts);
                } catch (hash<ExceptionInfo> ex) {
                    # a logger that refuses the entry, as one that the host does not share with the tenant's code, does
                    # not make the call fail
                    if (ex.err == "THREAD-CANCELLED" || ex.err == "PROGRAM-INTERRUPTED") {
                        rethrow;
                    }
                }
            }
            return;
        }
        # the address can be the one that the app's function returned, also in a connection that was saved with it: the
        # client certificate is for the address that was entered only.  The server is verified at any address
        if (TsaiProcessState::getPostAuthCall(app) || TsaiProcessState::getPostAuthCodeCall(app)) {
            opts -= TlsClientOptions;
        }
        # the data is used in the place of the file
        opts -= (map $1.key, TlsFileOptions.pairIterator(), $1.value && exists opts{$1.value});
        return {
            "origin": origin,
            "opts": opts,
        };
    }

    #! Returns the origin of a connection's own address, or nothing if it is no https address that a request can have
    /** An address that the app's function gives after the login has a placeholder until then: \c "auto", or a name in
        double braces

        @param url the address of the connection
    */
    private:internal static *list<auto> getTlsOrigin(auto url) {
        if (url.typeCode() != NT_STRING || url !~ /^https:\/\//i) {
            return;
        }
        list<auto> origin;
        try {
            origin = TenantActionRunner::getOrigin(url);
        } catch () {
            return;
        }
        if (origin[1] == "auto" || origin[1] =~ /\{\{/) {
            return;
        }
        return origin;
    }

    #! Returns @ref True if a request is made to the connection's own address, for which its TLS options are
    /** @param base the scheme and the authority of the request
        @param call the call that the request is made for
    */
    private:internal static bool isTlsAddress(string base, *hash<auto> call) {
        return call.tls && TenantActionRunner::getOrigin(base) == call.tls.origin;
    }

    #! Returns the client of a request
    /** The TLS options of the call's connection are used only if the request is made to the origin of the connection's
        own address (the scheme, the host and the port); any other server is verified with the default CA certificates.
        No option turns the check of the server off.
        The client makes one request and follows no redirect, so that each redirect is decided here again.

        A file of the options is read under the sandbox of the call, which decides if the tenant can read it; without a
        sandbox, or if the code of the call may not use the file system (PO_NO_FILESYSTEM), none is read.  The errors
        name neither a file nor any content.

        @param opts the options of the client; \c url is the scheme and the authority of the request
        @param call the call that the request is made for

        @throw TS-TENANT-ERROR a TLS option of the connection cannot be used
    */
    static private:internal HTTPClient getClient(hash<auto> opts, *hash<auto> call) {
        # not every version of Qore verifies the server without it
        opts.ssl_verify_cert = True;
        if (!call.tls.opts || !TenantActionRunner::isTlsAddress(opts.url, call)) {
            return new HTTPClient(opts);
        }
        hash<auto> tls = call.tls.opts;
        foreach string opt in (keys tls{keys TlsFileOptions}) {
            if (!call.capture.isSandboxed()) {
                throw ErrorContext, sprintf("the connection's option %y names a file, which is not read for the call: "
                    "give its content in an option", opt);
            }
            # a location is read by its handler, which can take it from another connection
            if (tls{opt}.typeCode() != NT_STRING || tls{opt} =~ /^[a-z][a-z0-9+.-]*:\/\//i) {
                throw ErrorContext, sprintf("the connection's option %y is not the path of a file: give its content in an "
                    "option", opt);
            }
        }
        try {
            return new HTTPClient(opts + HttpClientIo::http_client_ca_trust_options(tls));
        } catch (hash<ExceptionInfo> ex) {
            # the description can have a path in it
            throw ErrorContext, sprintf("the connection's TLS options (%s) cannot be used: %s",
                (foldl $1 + ", " + $2, keys tls), ex.err);
        }
    }

    #! Refuses a host that Qore's client does not take for the name or the address that the egress policy is asked for
    /** Qore's client takes a host that is a number for a port of the local host, and its URL parser removes \c socket=
        before a host; a host of digits and dots is an IPv4 address only with four decimal numbers without leading zeros

        @param base the scheme and the authority of the URL
        @param host the host that the URL parser returns for it
    */
    static private:internal checkHost(string base, string host) {
        bool valid;
        if (host =~ /^[0-9.]+$/) {
            valid = host =~ /^(?:(?:0|[1-9][0-9]{0,2})(?:\.(?!$)|$)){4}$/;
        } else if (host =~ /:/) {
            valid = host =~ /^(?:[0-9a-f:.]+(?:%[a-z0-9._~-]+)?|\[[0-9a-f:.]+(?:%[a-z0-9._~-]+)?\])$/i;
        } else {
            # no ASCII character that no name has
            valid = host !~ /[\x00-\x20!-,\/:-@\[-^`{-\x7f]/;
        }
        if (!valid || regex_subst(base, "^.*(?://|@)", "") =~ /^socket=/i) {
            throw ErrorEgress, sprintf("a request to a URL with an invalid host (%y) is refused", host);
        }
    }

    #! Refuses a URL that is longer than @ref MaxUrlLength
    static private:internal checkUrlLength(string url) {
        if (url.length() > MaxUrlLength) {
            throw ErrorEgress, sprintf("a request to a URL of %d characters is refused: the limit is %d characters",
                url.length(), MaxUrlLength);
        }
    }

    #! Returns the scheme and the authority of a URL, and its request target
    /** The authority ends at the first \c "/", \c "?" or \c "#" (RFC 3986 section 3.2).  The target is at least \c "/".
        A \c "#" does not end it: the text from there on is a part of the target, with the \c "#" as \c "%23", so that
        the first \c "?" starts the query also after a \c "#".  The fragment of a \c Location value is removed before
        (see @ref Qore::RESOLVE_URL_NO_FRAGMENT "RESOLVE_URL_NO_FRAGMENT")
    */
    static private:internal list<string> splitUrl(string url) {
        list<*string> l = regex_extract(url, "^((?:[a-z][a-z0-9+.-]*://)?[^/?#]*)([\\s\\S]*)", RE_Caseless);
        if (l[0] =~ /^(?:.*:\/\/)?$/) {
            throw ErrorEgress, "a request to a URL without a host is refused";
        }
        string target = TenantActionRunner::encodeTarget(l[1] ?? "");
        return (l[0] ?? "", target =~ /^\// ? target : "/" + target);
    }

    #! Percent-encodes the octets of a request target that cannot appear in a URI (RFC 3986), and only those
    /** An octet that is percent-encoded already stays as it is; a \c "%" that starts no such octet is encoded
    */
    static private:internal string encodeTarget(string target) {
        if (target !~ /[^A-Za-z0-9._~!$&'()*+,;=:@\/?%-]|%(?![0-9A-Fa-f]{2})/) {
            return target;
        }
        # only calls that go over the whole text: the time and the memory do not depend on how many octets are encoded
        # this encodes "%", the characters up to the space, the double quote and what is not ASCII
        string rv = encode_url(convert_encoding(target, "UTF-8"));
        # the other characters that no URI has
        foreach hash<auto> i in ({
            "#": "%23", "<": "%3C", ">": "%3E", "[": "%5B", "\\": "%5C", "]": "%5D", "^": "%5E", "`": "%60",
            "{": "%7B", "|": "%7C", "}": "%7D", "\x7f": "%7F",
        }.pairIterator()) {
            rv = replace(rv, i.key, i.value);
        }
        # each "%" is "%25" now: the octets that were percent-encoded already get theirs back
        return regex_subst(rv, "%25(?=[0-9A-Fa-f]{2})", "%", RE_Global);
    }

    #! Returns a \c Location value with what \c fetch() changes in a URL that it is given (WHATWG URL Standard)
    /** Encoded dots of a path's dot segments are dots, and an apostrophe in the query is encoded
    */
    static private:internal string normalizeLocation(string location) {
        list<*string> l = regex_extract(location, "^([^?#]*)([\\s\\S]*)$");
        string path = regex_subst(l[0] ?? "", "(?<=^|/)(\\.|%2e)(?=/|$)", ".", RE_Caseless | RE_Global);
        path = regex_subst(path, "(?<=^|/)(\\.|%2e){2}(?=/|$)", "..", RE_Caseless | RE_Global);
        return path + replace(l[1] ?? "", "'", "%27");
    }

    #! Returns the Location value that the program gets with a redirect: without the user information of its authority
    /** A request to such a URL is refused, also if a library makes it, so that the program has no use for the user
        information, and a library would give it in its errors.  The path and the query are as the server sent them: a
        library that follows the redirect requests exactly this address.

        Libraries read the value as browsers do: tabs and line ends count for nothing, and a "\\" is a "/"

        @param url the URL of the request
        @param location the value of the header
    */
    private:internal static string maskLocation(string url, string location) {
        string text = regex_subst(regex_subst(location, "[\t\r\n]", "", RE_Global), "^[\\x00-\\x20]+", "");
        *list<*string> l = regex_extract(text, "^((?:([a-z][a-z0-9+.-]*):)?([/\\\\]*))[^/\\\\?#]*(?:@|%40)([\\s\\S]*)$",
            RE_Caseless);
        if (!l) {
            return location;
        }
        # without two slashes, an http or https value has an authority only if its scheme is not the one of the URL
        if (l[2].length() < 2 && (l[1] !~ /^https?$/i || url.lwr().equalPartial(l[1].lwr() + ":"))) {
            return location;
        }
        return l[0] + "<masked>@" + l[3];
    }

    #! Returns a text without the user information of the URLs in it, for the message of an action's error
    /** A library can give the address of a request that failed, which a server can have given in a redirect
    */
    private:internal static string maskUserInfo(string text) {
        # by bytes: a text with invalid characters is still the message
        return force_encoding(regex_subst(force_encoding(text, "ISO-8859-1"), "((?:/|%2f){2})[^\\x00-\\x20/\\\\?#]*@",
            "$1<masked>@", RE_Caseless | RE_Global), text.encoding());
    }

    #! Returns True if a request with the method can change data: the method decides it, not a body
    private:internal static bool writes(string method) {
        return method !~ /^(GET|HEAD|OPTIONS|TRACE)$/i;
    }

    #! Returns the headers that a request keeps at another origin than the one that the program sent it to
    /** A request that writes is not repeated there, with or without a body, and not as a \c GET request either: its
        answer would tell the program that the data is written.  Nor is a body, which can carry credentials (the
        client's secret in a request for a token), as nothing tells which ones do

        @param url the URL there; an error has only its scheme, host and port, as the rest can hold a login
        @param headers the headers of the request
        @param method the method of the request that is not repeated, if any
        @param status the status of the redirect
        @param call the call that the program serves
        @param bridge_key the key of the program
    */
    private:internal static hash<auto> getOtherOriginHeaders(string url, hash<auto> headers, *string method,
            int status, *hash<auto> call, *string bridge_key) {
        if (method) {
            (string scheme, string host, int port) = TenantActionRunner::getOrigin(url);
            # the host has no user information; an IPv6 address gets its brackets
            string server = sprintf("%s://%s", scheme, host =~ /:/ && host !~ /^\[/ ? "[" + host + "]" : host);
            if (port != (scheme == "https" ? 443 : 80)) {
                server += ":" + port;
            }
            if (call) {
                TenantActionRunner::setRedirected(bridge_key, server, TenantActionRunner::writes(method));
            }
            # an app can put this text into an error or a result of its own, so it has the whole of it
            throw ErrorEgress, sprintf("the server redirected the %s request to another origin, %s (status %d): %s%s",
                method, server, status, RedirectBodyError,
                TenantActionRunner::writes(method) ? "." + RedirectWriteHint : "");
        }
        return map {$1.key: $1.value}, headers.pairIterator(), OtherOriginHeaders{$1.key.lwr()};
    }

    #! Returns True if a redirect keeps the credentials and the body of the request
    /** This is so at the same origin (the scheme, the host and the port), and in exactly one other case: from \c http
        with the port 80 to \c https with the port 443 at the same host, as a service sends its clients to its own
        address with TLS.  It is not so in the other direction, nor for another host, a subdomain or another port

        @param from the URL of the request that was redirected
        @param to the URL of the next request
    */
    static private:internal bool keepsCredentials(string from, string to) {
        (string from_scheme, string from_host, int from_port) = TenantActionRunner::getOrigin(from);
        (string to_scheme, string to_host, int to_port) = TenantActionRunner::getOrigin(to);
        if (from_host != to_host) {
            return False;
        }
        return (from_scheme == to_scheme && from_port == to_port)
            || (from_scheme == "http" && from_port == 80 && to_scheme == "https" && to_port == 443);
    }

    #! Returns the origin of a URL: its scheme, its host, both in lower case, and its port
    static private:internal list<auto> getOrigin(string url) {
        hash<UrlInfo> ui = parse_url(TenantActionRunner::splitUrl(url)[0]);
        string scheme = (ui.protocol ?? "http").lwr();
        return (scheme, (ui.host ?? "").lwr(), ui.port ?? (scheme == "https" ? 443 : 80));
    }

    #! Returns the addresses of a host
    static private:internal list<string> resolve(string host) {
        if (host =~ /^[0-9.]+$/ || host =~ /:/) {
            return (host,);
        }
        return map $1.address, getaddrinfo(host) ?? ();
    }
}

#! An event source of a tenant (module-internal): the app's event function, run on a thread of the runner
class TenantEventSource {
    public {
        #! the subscription ID
        string id = UUID::get();
        string tenant;
        string app;
    }

    private {
        hash<auto> pgm;
        int max_queued;
        int heap_limit;
        auto checkpoint;
        bool checkpoint_new = False;
        Mutex m();
        Condition cond();
        list<hash<auto>> events = ();
        #! the size of each queued event in bytes, and of all
        list<int> event_sizes = ();
        int queued_size = 0;
        bool running = False;
        bool stop_flag = False;
        #! what a stop cancels: the request that the function makes now, if any
        *CancellationScope request_scope;
        *hash<ExceptionInfo> error;
        Counter done();
        int tid;
        #! if the runner counts the place and the program as those of an event source; set by the source's thread
        bool counted = False;
    }

    constructor(string tenant, string app, hash<auto> pgm, int max_queued, int heap_limit, auto checkpoint) {
        self.tenant = tenant;
        self.app = app;
        self.pgm = pgm;
        self.max_queued = max_queued;
        self.heap_limit = heap_limit;
        self.checkpoint = checkpoint;
    }

    #! Starts the function's heap watchdog and its thread; called as trusted code
    /** If an exception is raised, the function's thread does not run

        @throw TS-TENANT-CANCELLED the source was told to stop before
    */
    start(hash<AsyncCallInfo> api, hash<DataContextInfo> dctx, hash<auto> call) {
        {
            m.lock();
            on_exit m.unlock();
            if (stop_flag) {
                throw TenantActionRunner::ErrorCancelled, "the event source was stopped before it started";
            }
            running = True;
            # a stop waits for the function's thread from here on
            done.inc();
        }
        # the watchdog ends as well if the function's thread cannot be started
        on_error done.dec();
        V8::JavaScriptProgram js = pgm.pgm;
        js.setConversionLimit(heap_limit);
        # the heap cap: there is no time limit
        background sub () {
            while (done.waitForZero(100ms)) {
                # a request that reached the longest time of a call
                TsaiProcessState::Internal.runnerCutRequests(pgm.bridge_key, now_us());
                js.requestHeapCheck(heap_limit);
                if (js.isOverHeap()) {
                    m.lock();
                    on_exit m.unlock();
                    if (!error) {
                        error = TenantEventSource::heapError(app, tenant, heap_limit, js.getOverHeapSize());
                    }
                    break;
                }
            }
        }();
        # last: once this thread runs, it releases the call and the program
        Counter started(1);
        tid = background run(api, dctx, call, started);
        started.waitForZero();
    }

    private:internal run(hash<AsyncCallInfo> api, hash<DataContextInfo> dctx, hash<auto> call, Counter started) {
        _tenant_call = call;
        # a cancellation or an interrupt that is pending cannot end the cleanup at one of its locks
        on_exit defer_thread_cancel(\cleanup());
        try {
            {
                # the start returns when the source is counted, or when that failed
                on_exit started.dec();
                # the thread holds the place and the program until it ends, also in the cleanup (see
                # TenantActionRunner::getHeldPlaces())
                _held_places = (<TsHeldPlace>{"tenant": tenant, "app": app},);
                defer_thread_cancel(\count());
            }
            runFunction(api, dctx, call);
        } catch (hash<ExceptionInfo> ex) {
            defer_thread_cancel(\setError(), ex, api.action, call.capture.isSandboxed());
        }
    }

    #! Counts the source, which has started; called with the cancellation of the thread deferred
    private:internal count() {
        TsaiProcessState::Internal.runnerCountSource(tenant, app);
        counted = True;
        _held_places = (<TsHeldPlace>{"tenant": tenant, "app": app, "source": True},);
    }

    #! Records the error that ended the function; called with the cancellation of the thread deferred
    private:internal setError(hash<ExceptionInfo> ex, *string action, bool governed) {
        V8::JavaScriptProgram js = pgm.pgm;
        m.lock();
        on_exit m.unlock();
        # a stop or an overflow ends the function itself: only another error is reported; a heap check that terminated
        # the program is reported as the memory limit, whether or not the watchdog saw it first
        if (!stop_flag && !error) {
            error = js.isOverHeap()
                ? TenantEventSource::heapError(app, tenant, heap_limit, js.getOverHeapSize())
                : TsaiProcessState::Internal.runnerMapError(app, ex, action, governed, pgm.bridge_key);
        }
    }

    #! The cleanup of the function's thread; called with the cancellation of the thread deferred
    private:internal cleanup() {
        # a stop waits for done: it is released whatever the releases raise; the module's own releases, which are
        # not checked as the public ones are
        on_exit done.dec();
        on_exit TsaiProcessState::Internal.runnerReleaseEventProgram(tenant, app, pgm, counted);
        on_exit TsaiProcessState::Internal.runnerReleaseConcurrency(tenant, counted);
        # the program is terminated before it is released (on the function's own thread, which is trusted): work
        # that the function left ends now
        on_exit {
            V8::JavaScriptProgram js = pgm.pgm;
            js.terminate();
        }
        remove _tenant_call;
        m.lock();
        running = False;
        cond.broadcast();
        m.unlock();
    }

    #! Reads the promise rejections that nothing handled so far; reads none of a program that was given back
    noteRejections() {
        # not under the lock, as a logger can wait
        TsaiProcessState::Internal.runnerNoteRejections(app, pgm.action, pgm);
    }

    #! Called by the bridge before a request of the function, on the thread that makes it
    /** This can be another thread than the function's own (code that an await resumed)

        @return the scope of the request on this thread, which a stop cancels, or @ref nothing if the source is stopped
    */
    *CancellationScope enterRequest() {
        CancellationScope scope();
        m.lock();
        on_exit m.unlock();
        return mayRequestLocked() ? (request_scope = scope) : NOTHING;
    }

    #! Returns if the function can make a request; the caller holds the lock
    private:internal bool mayRequestLocked() {
        return !stop_flag;
    }

    #! Called by the bridge after a request of the function, on the thread that made it, as trusted code
    /** A stop cancels only the request.  Its cancellation can come at any time until here, also when the request has
        just ended by itself, and ends with the scope, before the lock is waited for; a cancellation of the thread by
        other code, such as the host's, stays pending
    */
    leaveRequest() {
        # set and removed only by the thread that makes the request
        *CancellationScope scope = request_scope;
        if (scope) {
            scope.release();
        }
        m.lock();
        on_exit m.unlock();
        remove request_scope;
    }

    #! Called by the bridge with the status of an answer that is an error, or with none if a request got no answer
    noteStatus(*int status) {
    }


    #! Runs the event function; called in the thread's trusted call
    runFunction(hash<AsyncCallInfo> api, hash<DataContextInfo> dctx, hash<auto> call) {
        # the call that the program's bridge serves, with the source for the stop of a request, bound to the program
        # until the function ends: its code can make requests from any thread, also after an await
        ProgramCallBinding binding(pgm.bridge_key, call + {"src": self, "continues": True}, pgm.mark);
        # the binding ends with the function, before the program is released (see cleanup())
        on_exit delete binding;
        try {
            TsaiProcessState::Internal.execAsyncValueDirect(NOTHING, api, (dctx,
                sub (auto o) {
                    emit(o);
                },
                bool sub () {
                    return stop_flag;
                },
                {
                    "get": auto sub () {
                        return checkpoint;
                    },
                    # the second argument is for single polls (see TenantPoll); it has no meaning here
                    "set": sub (auto state, auto more) {
                        # converted without the lock: the conversion can run code of the program
                        state = pgm.pgm.toData(state, True);
                        m.lock();
                        on_exit m.unlock();
                        checkpoint = state;
                        checkpoint_new = True;
                        cond.broadcast();
                    },
                },
            ));
        } catch (hash<ExceptionInfo> ex) {
            TsaiProcessState::Internal.runnerRaiseRefusedBody(app, pgm.bridge_key, ex, pgm.action);
            rethrow;
        }
    }

    #! Returns the error of an event function that exceeded the tenant's memory limit, and logs it
    /** The function's watchdog can call this with the lock of the source, which the source needs to give back its
        place: a call that the host's logger makes here does not wait
    */
    static hash<ExceptionInfo> heapError(string app, string tenant, int heap_limit, int used) {
        *bool no_wait_before = _no_wait;
        _no_wait = True;
        on_exit _no_wait = no_wait_before;
        TSAI::error("tenant %y: the event function of app %y used %d bytes of memory, over the cap of %d bytes; it is "
            "stopped", tenant, app, used, heap_limit);
        return TenantEventSource::getHeapError(heap_limit);
    }

    #! Returns the error of an event function that exceeded the tenant's memory limit
    static hash<ExceptionInfo> getHeapError(int heap_limit) {
        return <ExceptionInfo>{"err": TenantActionRunner::ErrorLimit,
            "desc": "the event function exceeded the tenant's memory limit",
            "arg": {"limit": "memory", "max": heap_limit}};
    }

    #! Queues an event; on overflow, stops the source and records the error
    private:internal emit(auto o) {
        # converted without the lock: the conversion can run code of the program
        V8::JavaScriptProgram js = pgm.pgm;
        o = js.toData(o, True);
        int size = V8::JavaScriptProgram::getDataSize(o);
        m.lock();
        on_exit m.unlock();
        if (stop_flag) {
            return;
        }
        if (o.typeCode() != NT_HASH) {
            throw "INVALID-EVENT-DATA", sprintf("an event must be an object; got %y", o.fullType());
        }
        if (events.size() >= max_queued) {
            error = <ExceptionInfo>{"err": TenantActionRunner::ErrorLimit,
                "desc": sprintf("the event source queued %d events, its limit, and was stopped", max_queued),
                "arg": {"limit": "events", "max": max_queued}};
            stop_flag = True;
            js.terminate();
            cond.broadcast();
            return;
        }
        # the queued events count together: the program checks the size of each one only
        if (queued_size + size > heap_limit) {
            error = TenantEventSource::heapError(app, tenant, heap_limit, queued_size + size);
            stop_flag = True;
            js.terminate();
            cond.broadcast();
            return;
        }
        events += o;
        event_sizes += size;
        queued_size += size;
        cond.broadcast();
    }

    hash<auto> poll(int max, *timeout wait) {
        m.lock();
        on_exit m.unlock();
        if (!events && !checkpoint_new && !error && running && wait) {
            cond.wait(m, wait);
        }
        list<hash<auto>> rv = extract events, 0, max;
        map queued_size -= $1, (extract event_sizes, 0, max);
        # the error comes after the source's events: only when none is queued
        if (!rv && !events && error) {
            hash<ExceptionInfo> ex = remove error;
            throw ex.err, ex.desc, ex.arg;
        }
        hash<auto> h = {
            "events": rv,
            "running": running,
        };
        if (checkpoint_new) {
            h.checkpoint = checkpoint;
            checkpoint_new = False;
        }
        return h;
    }

    #! Ends the function whether or not it cooperates, and waits for its thread
    /** A function that runs JavaScript is terminated; one that waits in a request of the bridge is cancelled, once,
        under the lock that the request leaves under, so that the cancellation reaches only the request
    */
    stop() {
        defer_thread_cancel(\requestStop());
        done.waitForZero();
    }

    #! Ends the function without waiting for its thread, which releases its call and its program itself
    requestStop() {
        m.lock();
        on_exit m.unlock();
        if (!stop_flag) {
            stop_flag = True;
            V8::JavaScriptProgram js = pgm.pgm;
            js.terminate();
            if (request_scope) {
                request_scope.cancel("the tenant's event source was stopped");
            }
        }
        cond.broadcast();
    }
}

#! A single poll of a tenant's trigger (module-internal): the app's event function, run for one pass
/** The poll has two threads of the runner: the one that takes the program and runs the function
    (TenantActionRunner::runPoll()), and a watchdog for the time limit, the memory limit and a caller that is gone.
    All changes are made under the lock of the parent class, except the mark that a caller fetches the result (see
    claim()) and the one that the calling code is gone (see abandon()).  The lock of a poll is not taken by code that
    holds the runner's lock, nor the other way round.
*/
class TenantPoll inherits TenantEventSource {
    private:internal {
        #! how long a caller waits for the thread of a poll that was ended early
        const EndWait = 5s;

        #! how often the watchdog checks the poll
        const WatchInterval = 100ms;

        #! the sandbox of the code that started the poll
        V8::SandboxCapture capture;

        int max_events;
        *date since;
        #! the time limit; its end is always set
        hash<TsTimeLimit> limit;

        #! the number of the events that the position covers
        int covered = 0;
        #! if the function said that there is more
        bool more = False;
        #! the status of the last request that failed, if it was answered
        *int http_status;
        #! if the function can have run: it got its program
        bool begun = False;
        #! if the poll was ended early: when, and with which error
        *date cut;
        #! if the function has ended: nothing of it is taken anymore, and its program is not touched
        bool ended = False;
        #! if it is known how the function ended (see end())
        bool settled = False;
        #! if the thread has given back the program and the call
        *date finished;
        #! if a caller fetches the result; read and written only under the runner's lock, not under the one of the poll
        bool claimed = False;
        #! if the calling code is gone
        bool abandoned = False;
        #! if the poll was stopped, before or after its end, or ended because the calling code is gone
        bool stopped = False;
    }

    constructor(hash<auto> args)
            : TenantEventSource(args.tenant, args.app, {}, args.max_events, args.heap_limit, args.position) {
        capture = args.capture;
        max_events = args.max_events;
        since = args.since;
        limit = args.limit;
        running = True;
        done.inc();
    }

    #! Takes the program that the function runs in; returns False if the poll was ended meanwhile
    bool begin(hash<auto> pgm) {
        checkCaller();
        m.lock();
        on_exit m.unlock();
        checkLocked();
        if (stop_flag) {
            ended = True;
            settled = True;
            return False;
        }
        self.pgm = pgm;
        begun = True;
        return True;
    }

    #! Returns if the function can make a request; the caller holds the lock
    /** A poll that has ended makes no request
    */
    private:internal bool mayRequestLocked() {
        return !stop_flag && !ended;
    }

    #! Runs the event function; called in the thread's trusted call
    runFunction(hash<AsyncCallInfo> api, hash<DataContextInfo> dctx, hash<auto> call) {
        # the call that the program's bridge serves, bound to the program until the function ends (see
        # TenantEventSource::runFunction())
        ProgramCallBinding binding(pgm.bridge_key, call + {"src": self}, pgm.mark);
        on_exit delete binding;
        *hash<auto> old_call = _tenant_call;
        _tenant_call = call;
        on_exit _tenant_call = old_call;
        cast<V8::JavaScriptProgram>(pgm.pgm).setConversionLimit(heap_limit);
        try {
            TsaiProcessState::Internal.execAsyncValueDirect(NOTHING, api, (dctx,
                sub (auto o) {
                    emit(o);
                },
                bool sub () {
                    return stop_flag || ended;
                },
                {
                    "get": auto sub () {
                        return checkpoint;
                    },
                    "set": sub (auto state, auto more) {
                        setPosition(state, more);
                    },
                    "poll": {"max_events": max_events, "since": since},
                },
            ));
        } catch (hash<ExceptionInfo> ex) {
            TsaiProcessState::Internal.runnerRaiseRefusedBody(app, pgm.bridge_key, ex, pgm.action);
            rethrow;
        }
    }

    #! Ends the function's part: from here on nothing of it is taken, and nothing touches its program
    /** @param ex the error of the function, if any
    */
    end(*hash<ExceptionInfo> ex) {
        *hash<ExceptionInfo> heap_error;
        {
            m.lock();
            on_exit m.unlock();
            # nothing else records an error or touches the program from here on
            ended = True;
        }
        *V8::JavaScriptProgram js = pgm.pgm;
        if (!error && js && js.isOverHeap()) {
            # without the lock, as this logs: the host's logger can take long, or call the runner
            heap_error = TenantEventSource::heapError(app, tenant, heap_limit, js.getOverHeapSize());
        }
        m.lock();
        on_exit m.unlock();
        # an error that was recorded before is the reason of this one
        if (!error) {
            if (heap_error) {
                recordLocked(heap_error);
            } else if (begun && now_us() >= limit.end) {
                # the watchdog looks only from time to time: a function that ends after the time of the poll, with a
                # result or with an error such as that of the app's own timer, ends with the error of the limit.  An
                # error before the function began (of the build) stays what it is, as for a call (see run())
                recordLocked(get_timeout_error("poll", limit, True));
            } else if (ex) {
                error = ex;
            } else if (!checkpoint_new) {
                recordLocked(<ExceptionInfo>{"err": TenantActionRunner::ErrorContext,
                    "desc": sprintf("the trigger of app %y ended without a position", app)});
            }
        }
        settled = True;
    }

    #! Announces the end of the poll; the thread has given back the program and the call
    /** The result can stay until it is dropped: it does not keep the program.  A poll whose end is not known has
        failed: it must not look like one that found nothing new
    */
    finish() {
        # freed after the lock
        hash<auto> old_pgm;
        m.lock();
        on_exit m.unlock();
        if (!settled && !error) {
            recordLocked(<ExceptionInfo>{"err": TenantActionRunner::ErrorAction,
                "desc": sprintf("the poll of app %y ended unexpectedly", app)});
        }
        old_pgm = pgm;
        pgm = {};
        ended = True;
        running = False;
        finished = now_us();
        cond.broadcast();
        done.dec();
    }

    #! Checks the limits of the poll until it has ended; the watchdog's thread
    watch() {
        while (done.waitForZero(WatchInterval)) {
            checkCaller();
            m.lock();
            on_exit m.unlock();
            if (ended) {
                continue;
            }
            checkLocked();
            if (!stop_flag && (*V8::JavaScriptProgram js = pgm.pgm)) {
                js.requestHeapCheck(heap_limit);
            }
        }
    }

    #! Notes if the program that started the poll was interrupted, as when a host unmounts a workspace
    /** Checked here, as a request that is short enough is sent before its thread sees the interruption
    */
    private:internal checkCaller() {
        if (!capture.isSandboxed()) {
            return;
        }
        try {
            capture.call(\TenantPoll::checkPoint());
        } catch (hash<ExceptionInfo> ex) {
            abandon();
        }
    }

    #! A wait, however short, sees an interruption of the sandbox that it runs under
    private:internal static checkPoint() {
        usleep(1us);
    }

    #! Ends the poll if its time is over or nobody waits for it anymore; the caller holds the lock
    private:internal checkLocked() {
        if (stop_flag) {
            return;
        }
        if (abandoned) {
            stopped = True;
            cutLocked(<ExceptionInfo>{"err": TenantActionRunner::ErrorCancelled,
                "desc": "the code that started the poll or waited for it was stopped"});
        } else if (now_us() > limit.end) {
            cutLocked(get_timeout_error("poll", limit, begun));
        }
    }

    #! Ends the poll, if it has not ended, and waits for its thread
    /** The thread is not waited for while it builds the program, which cannot be broken off: it sees the stop when the
        build ends, runs nothing and discards the program
    */
    stop() {
        cancel();
        m.lock();
        on_exit m.unlock();
        waitLocked();
    }

    #! Ends the poll without waiting for its thread (see TenantActionRunner::endSource())
    requestStop() {
        cancel();
    }

    #! Ends the poll, if it has not ended
    cancel() {
        m.lock();
        on_exit m.unlock();
        stopped = True;
        if (!ended && !stop_flag) {
            cutLocked(<ExceptionInfo>{"err": TenantActionRunner::ErrorCancelled, "desc": "the poll was stopped"});
        }
    }

    #! Takes the poll for the one caller that fetches its result; returns False if it was taken before
    /** The caller holds the runner's lock, which protects this mark (see waitPoll() and countUnfetchedLocked()).  The
        lock of the poll is not taken: every tenant would wait for whatever is done under it
    */
    bool claim() {
        if (claimed) {
            return False;
        }
        return claimed = True;
    }

    #! Returns if a caller fetches the result; the caller holds the runner's lock
    bool isClaimed() {
        return claimed;
    }

    #! Returns if the poll was stopped: nobody has to fetch its result
    bool isStopped() {
        return stopped;
    }

    #! Returns if the poll's thread has given back the program and the call
    bool isFinished() {
        return exists finished;
    }

    #! Tells the watchdog that the calling code is gone
    /** Takes no lock: the calling thread can have been interrupted, and could not get it
    */
    abandon() {
        abandoned = True;
    }

    #! Returns if the poll ended before a time
    bool endedBefore(date limit) {
        return finished && finished < limit;
    }

    #! Waits for the end of the poll, and returns its result or raises its error
    hash<TsTenantPollResult> getResult() {
        m.lock();
        on_exit m.unlock();
        while (!finished && !cut) {
            cond.wait(m);
        }
        waitLocked();
        if (error && (cut || !covered)) {
            auto arg = error.err == TenantActionRunner::ErrorAction && http_status
                ? {"http_status": http_status}
                : error.arg;
            throw error.err, error.desc, arg;
        }
        # the position covers exactly these events
        list<hash<auto>> rv = extract events, 0, covered;
        return <TsTenantPollResult>{
            "events": rv,
            "position": checkpoint,
            "more": more || error,
        };
    }

    #! Notes the status of a request that failed, or that one got no answer
    /** A request without an answer clears the status, as the last failure counts; a good answer does not, as requests
        can be sent together, of which only one is refused
    */
    noteStatus(*int status) {
        m.lock();
        on_exit m.unlock();
        http_status = status;
    }

    #! Takes an event of the function
    private:internal emit(auto o) {
        *V8::JavaScriptProgram js = pgm.pgm;
        if (!js) {
            # the poll has ended
            return;
        }
        # converted without the lock: the conversion can run code of the program
        o = js.toData(o, True);
        int size = V8::JavaScriptProgram::getDataSize(o);
        int used = takeEvent(o, size);
        if (used) {
            # without the lock, as in end()
            TenantEventSource::heapError(app, tenant, heap_limit, used);
        }
    }

    #! Takes the data of an event
    /** @return 0, or the size of the events if they are larger than the tenant's memory limit, which ends the poll
    */
    private:internal int takeEvent(auto o, int size) {
        m.lock();
        on_exit m.unlock();
        if (stop_flag || ended) {
            return 0;
        }
        if (o.typeCode() != NT_HASH) {
            throw "INVALID-EVENT-DATA", sprintf("an event must be an object; got %y", o.fullType());
        }
        if (events.size() >= max_events) {
            # not a cut poll: the position that the function stores next could cover the event that is lost here
            cutLocked(<ExceptionInfo>{"err": TenantActionRunner::ErrorContext,
                "desc": sprintf("the trigger of app %y delivered more than the %d events of the poll", app,
                    max_events)});
            return 0;
        }
        # the events of the poll count together: the program checks the size of each one only
        if (queued_size + size > heap_limit) {
            cutLocked(TenantEventSource::getHeapError(heap_limit));
            return queued_size + size;
        }
        events += o;
        queued_size += size;
        return 0;
    }

    #! Takes the position of the function, which covers the events delivered so far
    private:internal setPosition(auto state, auto more) {
        *V8::JavaScriptProgram js = pgm.pgm;
        if (!js) {
            # the poll has ended
            return;
        }
        # converted without the lock: the conversion can run code of the program
        state = js.toData(state, True);
        if (state.typeCode() != NT_HASH) {
            throw "INVALID-POSITION", sprintf("a position must be an object; got %y", state.fullType());
        }
        # checked as in startPoll(), which gets it back
        hash<auto> position = TsaiProcessState::Internal.runnerPositionCopy(state);
        m.lock();
        on_exit m.unlock();
        if (stop_flag || ended) {
            return;
        }
        checkpoint = position;
        checkpoint_new = True;
        covered = events.size();
        self.more = more === True;
    }

    #! Ends the function whether or not it cooperates (see TenantEventSource::stop()); the caller holds the lock
    private:internal cutLocked(hash<ExceptionInfo> reason) {
        recordLocked(reason);
        stop_flag = True;
        if (*V8::JavaScriptProgram js = pgm.pgm) {
            js.terminate();
            if (request_scope) {
                request_scope.cancel("the poll was ended");
            }
        }
        cond.broadcast();
    }

    #! Records an error after which nothing of the poll is returned; the caller holds the lock
    private:internal recordLocked(hash<ExceptionInfo> reason) {
        error = reason;
        cut = now_us();
    }

    #! Waits for the thread of a poll that has ended; the caller holds the lock
    private:internal waitLocked() {
        # a poll that ended by itself and was not cut gives back its call and its program now
        date limit = (cut ?? now_us()) + EndWait;
        # while the program is built there is nothing to wait for
        while (!finished && pgm) {
            date left = limit - now_us();
            if (left <= 0s) {
                break;
            }
            cond.wait(m, left);
        }
    }
}

#! The record provider of a tenant's record action (module-internal): the tenant's own context, the direct path only
class TenantRecordProvider inherits TypeScriptActionRecordBasedDataProvider {
    private:internal {
        hash<DataContextInfo> dctx;
    }

    constructor(string table, hash<DataProviderInfo> info, ActionFunctionContext fctx, hash<DataContextInfo> dctx)
            : TypeScriptActionRecordBasedDataProvider(table, info, NOTHING, fctx) {
        self.dctx = dctx;
    }

    #! The tenant's own connection options and options, never a connection of the host
    *hash<DataContextInfo> getCallContextInfo(*hash<auto> action_opts) {
        hash<DataContextInfo> rv = dctx;
        rv.opts = dctx.opts + action_opts;
        return rv;
    }

    #! Searches with the app's search function in the tenant's program; no pool or server is used
    /** @param where_cond the search condition
        @param search_options the search options
        @param counter counts each page as it arrives, with the tenant's limits; a page given again does not end the
        search (see TenantBulkRecordInterface)
    */
    AbstractDataProviderRecordIterator tenantSearch(*hash<auto> where_cond, *hash<auto> search_options,
            TenantSearchCount counter) {
        if (!supportsSearchRecords()) {
            throw "INVALID-OPERATION", sprintf("Data provider %y does not support searching", getName());
        }
        search_options.table = name;
        hash<DataContextInfo> cctx = getCallContextInfo({"table": name});
        *hash<DataProviderExpression> exp = cast<*hash<DataProviderExpression>>(getSearchExpression(where_cond,
            search_options));
        *code get_records = searchRecordsCall(cctx, info.supports_native_search ? convertExpression(exp) : NOTHING,
            info.supports_native_search ? search_options : NOTHING);
        return new TenantBulkRecordInterface(1000, self, get_records, cctx, info.supports_native_search ? NOTHING : exp,
            search_options, getSearchLimit(), counter).getRecordIterator();
    }
}

#! Counts the pages of a tenant's search as they arrive from the app, in the tenant's call (module-internal)
/** Both ways of a tenant's search use it, so that they can't differ: dispatch() (TenantActionRunner::drainRecords())
    and a record action (TenantBulkRecordInterface).  Each page counts as it arrives, before it is filtered or joined
    (qoretechnologies/qore#10000):
    - its records count for the tenant's limit of records, also those that a condition of the module takes none of
    - its size counts for the tenant's memory limit, together with the most that joining the pages can make of them:
      every column of any page for every record read, as a block pads the columns that a page doesn't have and
      repeats a scalar for each record; a record action counts the records that it gives out again (each has all
      the names of the columns), with a size of its own
    - the time limit of the call is checked, so that pages that come at once can't keep the call past it
*/
class TenantSearchCount {
    private:internal {
        int max_records;
        int max_size;
        *date deadline;
        # the records read
        int count;
        # the size of the pages that were read
        int size;
        # the columns of all pages
        hash<string, bool> columns;

        #! the size of a value in a block's column (V8::JavaScriptProgram::getDataSize() of a list counts 16 bytes
        #! for each element)
        const CellSize = 16;
    }

    constructor(hash<auto> work) {
        max_records = work.max_records;
        max_size = work.max_size;
        deadline = work.deadline;
    }

    #! Counts a page that is not empty; raises the error of the limit that it exceeds
    /** @throw TS-TENANT-LIMIT the search exceeds the tenant's limit of records or memory
        @throw TS-TENANT-TIMEOUT the call's time is over; the call ends with the error of its time limit
    */
    pageArrived(hash<auto> page) {
        count += page.firstValue().lsize();
        if (count > max_records) {
            throw TenantActionRunner::ErrorLimit, sprintf("the search returns more than %d records", max_records),
                {"limit": "records", "max": max_records};
        }
        size += V8::JavaScriptProgram::getDataSize(page);
        map columns{$1} = True, keys page;
        # the most that a joined block takes, before it is made
        if (size + columns.size() * count * CellSize > max_size) {
            throw TenantActionRunner::ErrorLimit, "the call exceeded the tenant's memory limit", {"limit": "memory",
                "max": max_size};
        }
        if (deadline && now_us() >= deadline) {
            throw TenantActionRunner::ErrorTimeout, "the time of the call is over while it reads the pages of a search";
        }
    }
}

#! The bulk interface of a tenant's record action (module-internal): the pages count as they arrive
/** A page that the app gives again does not end the search, as for dispatch(): the tenant's limits end an app that
    never gives an empty answer, with an error (qoretechnologies/qore#10000).  Each page is counted as it arrives
    (TenantSearchCount::pageArrived()), before the condition of the module filters it and before
    TypeScriptBulkRecordInterface joins it with others: the count covers the biggest block that a join can make.
    The records that a record action gives out are counted again by TenantActionRunner::execRecord(), with a size of
    their own, as each of them has all the names of the columns
*/
class TenantBulkRecordInterface inherits TypeScriptBulkRecordInterface {
    private:internal {
        TenantSearchCount counter;
    }

    constructor(int block_size, TypeScriptActionRecordBasedDataProvider prov, *code get_records,
            *hash<DataContextInfo> cctx, *hash<DataProviderExpression> where_exp, *hash<auto> search_options,
            *date call_limit, TenantSearchCount counter)
            : TypeScriptBulkRecordInterface(block_size, prov, get_records, cctx, where_exp, search_options,
                call_limit) {
        self.counter = counter;
    }

    private pageArrived(hash<auto> page) {
        counter.pageArrived(page);
    }

    private bool repeatEndsSearch() {
        return False;
    }
}
}

#! the tenant's call that this thread serves, for TSAI::forTenant(); the bridge finds a program's call by the program
#! (see ProgramCallBinding), as the program's code can run on other threads
thread_local *hash<auto> _tenant_call;

#! the places of the calls that this thread makes, outermost first; see TenantActionRunner::getHeldPlaces()
thread_local *list<hash<TsHeldPlace>> _held_places;

#! if the calls of this thread do not wait; see TenantActionRunner::callWithoutWaiting()
thread_local *bool _no_wait;

#! How far a call is that needs a place and a program (see TenantPlace)
enum TenantPlaceState : string {
    #! it has not asked yet
    New = "new",

    #! it is in the queue of its tenant
    Waiting = "waiting",

    #! it has its place and its program
    Granted = "granted",

    #! it was taken from the queue: it gets none
    Refused = "refused",

    #! it has given back what it had
    Left = "left",
}

#! The place and the program of a call, or its wait for them
/** Its members are read and written with the runner's lock held; a call can read the state without it when it does not
    wait anymore, as only its own thread changes it then
*/
class TenantPlace {
    public {
        #! tells the entries of a queue apart
        int id = ids.next();

        string tenant;
        string app;

        TenantPlaceState state = TenantPlaceState::New;

        #! signalled when the state is not \c Waiting anymore
        Condition cond();

        #! why the call gets no place, when it is refused
        *hash<ExceptionInfo> refusal;

        static Sequence ids();
    }

    constructor(string tenant, string app) {
        self.tenant = tenant;
        self.app = app;
    }
}

#! Binds a call to the program that serves it, for the program's bridge, until it is deleted
class ProgramCallBinding {
    private:internal {
        string bridge_key;
    }

    #! Binds a call to the program with the bridge; the mark is that of the app from before the build of the program
    constructor(string bridge_key, hash<auto> call, int mark) {
        TsaiProcessState::Internal.runnerSetProgramCall(bridge_key, call, mark);
        self.bridge_key = bridge_key;
    }

    destructor() {
        # also in a cancelled thread, or if the caller's sandbox is interrupted: the program serves no call any more
        defer_thread_cancel(TsaiProcessState::Internal.runnerSetProgramCall, bridge_key);
    }
}
