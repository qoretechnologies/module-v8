# -*- mode: qore; indent-tabs-mode: nil -*-

/*  TypeScriptActionEventDataProvider.qc Copyright (C) 2023 - 2026 Qore Technologies s.r.o.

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
#! The capability with which the event function of a TypeScript event data provider stores its checkpoint
/** The provider makes a new object of this class each time it starts its event function, and passes it only to the
    code that stores the event function's checkpoints: the checkpoint API of an in-process event function
    (\c checkpoint.set()) and the event listener of the proxy of an event function in a separate process.  The object
    is valid only while that run of the event function is the provider's current one; one kept after the provider was
    stopped or restarted, one of another provider and one created otherwise are refused (see
    @ref TypeScriptActionEventDataProvider::persistEventCheckpoint() "persistEventCheckpoint()"), so that no holder of
    the provider can store its checkpoint (qoretechnologies/qore#7940).
*/
public class TypeScriptEventCheckpointCommit {
    private:internal {
        #! the provider whose checkpoint the object stores
        TypeScriptActionEventDataProvider provider;
    }

    #! Creates the object for the given provider; only the object of the provider's current run is valid
    constructor(TypeScriptActionEventDataProvider provider) {
        self.provider = provider;
    }

    #! Durably stores the provider's checkpoint
    /** @param state the opaque state of the event function: plain data (no object, closure or call reference) of at
        most @ref TypeScriptActionEventDataProvider::EventCheckpointMaxSize "EventCheckpointMaxSize" bytes serialized

        @throw EVENT-CHECKPOINT-ERROR the object is not valid, or the state is not plain data or is too large
        @throw any exception of the host's checkpoint callback: the state was not stored
    */
    commit(auto state) {
        provider.persistEventCheckpoint(self, state);
    }
}

#! Data provider that raises events from a TypeScript event function
/** The event function owns its own polling loop, so this class does not use the polling machinery in
    @ref DataProvider::AbstractWatchDataProviderBase "AbstractWatchDataProviderBase"; it inherits that class for the
    <b>durable checkpoint contract</b>, which lets a TypeScript trigger keep its position in an upstream feed across
    a host reload.

    Each provider runs an event function of its own, with its connection, options and position, also beside another
    provider of the same action.  With the process server, it has a child process of its own until it is stopped (see
    @ref typescriptactioninterface_process_server).  All observers of one provider receive the same events.

    @par Checkpoints
    The event function is called with a fourth argument carrying the checkpoint API:
    @code{.js}
event_function: async (ctx, update, should_stop, checkpoint) => {
    let state = checkpoint.get();               // the state stored by the previous run, if any
    // ... deliver an item with update(item) ...
    await checkpoint.set({ cursor: item.id });  // durable once this returns
}
    @endcode

    \c checkpoint.set() also takes a second argument, which tells the host of a single poll that there is more (see
    @ref TypeScriptActionInterface::TenantActionRunner::startPoll() "TenantActionRunner::startPoll()"); it has no
    meaning for an event function that keeps running, so a function for both can always give it.

    The optional \c checkpoint.reportPoll(state) reports a change in polling health to the host. A positive
    HTTP status describes a failed request, -1 means no response, -2 another failure and 0 recovery. No request
    or response text crosses this channel. It does not read or change the checkpoint.

    The state is opaque to this class: the event function owns its shape. It is wrapped in a versioned envelope
    with a monotonic sequence number so that a checkpoint arriving out of order — possible when the event function
    runs in a separate process and pushes checkpoints over the event socket — cannot move the cursor backwards.

    A checkpoint must only be stored <b>after</b> the item it covers has been delivered with \c update(). Storing
    it first means a failure loses the item; storing it afterwards means a failure re-delivers it, which is the
    at-least-once guarantee the checkpoint exists to provide.

    Only the code that the provider gives the @ref TypeScriptEventCheckpointCommit "TypeScriptEventCheckpointCommit"
    object of its current run (the event function's checkpoint API, the event listener of its proxy) can store its
    checkpoint: no other holder of the provider can, and a copy of the provider does not share the original's run (see
    copy()) (qoretechnologies/qore#7940).  The state must be plain data of at most
    @ref EventCheckpointMaxSize bytes serialized.

    Without a host checkpoint callback configured through
    @ref DataProvider::AbstractWatchDataProviderBase::setCheckpointPersistence() "setCheckpointPersistence()",
    \c checkpoint.get() returns @ref nothing and \c checkpoint.set() is a no-op, so an event function written
    against this API keeps working with in-memory state only.
*/
public class TypeScriptActionEventDataProvider inherits TypeScriptActionEventDataProviderBase,
        DataProvider::AbstractWatchDataProviderBase {
    public {
        #! Provider info
        const ProviderInfo = <DataProviderInfo>{
            "type": "TypeScriptActionEventDataProvider",
            "supports_observable": True,
        };

        #! Placeholder polling interval
        /** The TypeScript event function owns its own loop, so the base class's polling interval is never used;
            @ref pollOnce() is likewise never called
        */
        const UnusedPollInterval = 60;

        #! The maximum size of a checkpoint state, in bytes of its serialized form
        const EventCheckpointMaxSize = 64 * 1024;
    }

    # the call of the app is not readable by subclasses (qoretechnologies/qore#6749)
    private:internal {
        hash<AsyncCallInfo> event;
    }

    private:internal {

        Mutex m();
        Condition cond();
        bool running;
        #! True if the current run of the event function is in a thread of the provider, which ends it
        /** False for a run in a \c ts-proxy child process: its event source ends it, and when the proxy is gone (the
            process server was shut down), the provider's stop ends it; protected by \c m
        */
        bool thread_run = False;
        int waiting;
        #! The number of the current run of the event function; protected by \c m
        /** A stop waits for the run that it stops, not for a run that a restart started meanwhile
            (qoretechnologies/qore#7940)
        */
        int run_id = 0;
        #! True while stop() releases the ts-proxy event source without \c m (qoretechnologies/qore#7968)
        /** A start waits until the release is done (it would find the event source still registered for the
            provider), and the checkpoint persistence cannot be configured meanwhile, as the stopped run can still
            store its checkpoints until then; protected by \c m, signaled on \c cond
        */
        bool releasing = False;

        #! The TIDs of the threads that update the connection or start the events, in the order of their calls
        /** The first one has its turn, the others wait for it: the stop and the start of an update belong together.
            It is not a lock: \c m is free while the event source is released.  Protected by \c m, signaled on \c cond
        */
        list<int> turns = ();
        #! The number of the calls that ended the events, other than the stops of updates; protected by \c m
        int end_count = 0;
        #! The number of the last such call if the events have not been started since then by observersReady(), or 0
        int last_end = 0;
        #! True when the provider is being deleted: nothing is started any more; protected by \c m
        bool closing = False;
        #! The in-process pool in which the thread of the run waits for a program, or has waited; protected by \c m
        *JavaScriptInProcessPool wait_pool;

        #! True if the thread that started the last run was stopped before the event function was called
        /** That run is told to stop; the stop flag is not for the next run.  Protected by \c m
        */
        bool start_ended = False;

        #! The TIDs of the threads that give an event to the observers; protected by \c delivery_lock
        hash<string, bool> delivering = {};
        #! Protects \c delivering; held only to read or change it, and no other lock is taken meanwhile
        /** Not \c m, which a start holds while it waits for the child process
        */
        Mutex delivery_lock();

        #! Test hook called in debug mode by a stop that waits for a release by another thread; see
        #! setTestStopWaitHook()
        static *code test_stop_wait_hook;

        #! Test hook called in debug mode by stop(); see setTestStopHook()
        static *code test_stop_hook;

        #! For external processes
        JavaScriptProgramProxy proxy;

        #! Event options
        *hash<auto> event_options;

        #! @note the stop flag itself is inherited from @ref DataProvider::AbstractWatchDataProviderBase
        #! "AbstractWatchDataProviderBase" as \c stop_flag, so that @ref DataProvider::AbstractWatchDataProviderBase::isStopping() reports this provider's state

        #! The checkpoint state restored for the event function, if any
        auto checkpoint_state;

        #! The sequence number of the last checkpoint accepted
        /** Guards against a checkpoint arriving out of order over the event socket and moving the cursor backwards
        */
        int checkpoint_seq = 0;

        #! Lock protecting the checkpoint state
        Mutex checkpoint_lock();

        #! The checkpoint commit object of the current run of the event function; protected by \c checkpoint_lock
        /** It is checked in the same critical section as the store, and not under \c m, which stop() holds while
            it waits for the event listener of the proxy, which stores the checkpoints of a separate process
        */
        *TypeScriptEventCheckpointCommit current_commit;

        #! Runs restartEvents() as the module's own code for the host's own code that a sandbox governs, and for code
        #! that only its parse options limit
        static code restart_events
            = SandboxManager::createTrustedBuildCall(\TypeScriptActionEventDataProvider::restartEvents());

        #! Runs startFirst() as the module's own code for code that only its parse options limit
        static code start_events
            = SandboxManager::createTrustedBuildCall(\TypeScriptActionEventDataProvider::startFirst());

        #! Runs releaseSource() as the module's own code for code that only its parse options limit
        static code release_source
            = SandboxManager::createTrustedBuildCall(\TypeScriptActionEventDataProvider::releaseSource());
    }

    #! Creates the object from the arguments
    constructor(string name, string event_id, hash<DataProviderMessageInfo> event_info,
            *hash<AsyncCallInfo> get_example_event_data, *hash<AsyncCallInfo> get_dynamic_type,
            ActionFunctionContext fctx, hash<AsyncCallInfo> event)
            : TypeScriptActionEventDataProviderBase(name, event_id, event_info, get_example_event_data,
                get_dynamic_type, fctx),
              AbstractWatchDataProviderBase(UnusedPollInterval) {
        self.event = event;
    }

    #! Stops the JavaScript I/O thread and deletes the object
    /** An error stopping the events, such as an event function in a \c ts-proxy child process that did not return in
        time (\c EVENT-RELEASE-TIMEOUT, see @ref stop()), is logged; the events are stopped in either case
    */
    destructor() {
        # an update of the connection in another thread starts nothing from now on, and those that wait end
        defer_thread_cancel(sub () {
            AutoLock al(m);
            closing = True;
            cond.broadcast();
        });
        # the updates use the members of the object until they return
        on_exit defer_thread_cancel(\waitForTurnsToEnd());
        try {
            stop();
        } catch (hash<ExceptionInfo> ex) {
            error("EVENT-ERROR", "Error stopping the events of data provider %y: %s", name,
                TSAI::getExceptionText(ex));
        }
    }

    #! Makes the copy a provider of its own (qoretechnologies/qore#7940)
    /** The data provider framework copies providers (a child provider made from a template).  The copy has no run of
        the event function, no proxy and no checkpoint commit object of its own until it is started, and locks of its
        own, so that stopping or destroying it does not stop or release the original's event source, and no commit
        object of the original is valid for it.  It has no observers: the events that it raises do not reach the
        observers of the original
    */
    copy() {
        # the observers of the original are not notified of the copy's events
        observer_map = {};
        m = new Mutex();
        cond = new Condition();
        checkpoint_lock = new Mutex();
        remove proxy;
        remove running;
        thread_run = False;
        # a release of the original's event source in progress is not the copy's (qoretechnologies/qore#7968)
        releasing = False;
        waiting = 0;
        # the updates of the original are not the copy's (qoretechnologies/qore#10466)
        turns = ();
        end_count = 0;
        last_end = 0;
        closing = False;
        start_ended = False;
        remove wait_pool;
        delivering = {};
        delivery_lock = new Mutex();
        remove current_commit;
        # the copy does not store its checkpoints with the saver that the host configured for the original, and
        # does not resume from the original's position: the host configures them for the copy
        remove checkpoint_saver;
        remove checkpoint_state;
        checkpoint_seq = 0;
        stop_flag = False;
    }

    #! Called when all observers have been added to the object
    /** This method is meant to trigger event generation.  It waits for the end of an update of the connection in
        another thread, which starts the events itself if they ran before

        It returns when the event function has been called, and raises the error if this fails or if the event function
        ends with an error at once: before its first \c await and before it uses what it was given.  For an event
        function that runs in this process, it also waits for the creation of the program of the event function, and for
        the load of an app that is loaded on demand.

        It does not wait for a program that is in use, as its own caller can have it.  In these cases, it returns before
        the event function is called, and every error of the event function is reported late:
        - the in-process pool has its maximum size and no free program: the event function is called when there is one
        - the event function runs in the program of its catalogue, as no other program has its app (each start logs a
          warning then)

        An error that is reported late ends the events: it is not raised here, but logged as an error with the logger of
        the provider, or that of the module if the provider has none, and isActive() returns @ref False

        @throw EVENT-THREAD-ERROR the event function could not be called in this process or ended with an error at once
    */
    observersReady() {
        # refused before the call takes a turn (startEvent() checks it again)
        TenantActionRunner::refuseSandboxed("an event data provider");
        waitForTurn();
        on_exit endTurn();

        if (proxy || running) {
            throw "OBSERVABLE-ERROR", "observersReady() can only be called once";
        }

        event_options = TSAI::getDataContextHash();
        if (TsaiProcessState::Internal.runnerIsLimitedByOptions()) {
            call_function(start_events, self);
        } else {
            startEvent();
        }
    }

    #! Starts the events of a provider for the first time, for observersReady()
    private:internal static startFirst(TypeScriptActionEventDataProvider prov) {
        prov.startEvent();
    }

    #! Waits until the updates and starts that other threads called before have ended
    /** The caller ends its turn with endTurn(); if this method raises an error, there is no turn to end, and nothing
        has been changed

        @return the number of ends of the events at the time of the call, for startEvent()

        @throw UPDATE-CONNECTION-ERROR the thread has its turn already (code that the update calls) or gives an event
        of the provider to the observers, or the provider is being deleted
    */
    private:internal int waitForTurn() {
        int tid = gettid();
        # a stop waits until the event has been handled: this thread would wait for itself, or an update in another
        # thread and this one for each other
        if (isDelivering(tid)) {
            throw "UPDATE-CONNECTION-ERROR", sprintf("event data provider %y cannot be updated or started by an "
                "observer that handles one of its events", name);
        }
        AutoLock al(m);
        if (closing) {
            throwDeleted();
        }
        # this thread would wait for itself
        if (inlist(tid, turns)) {
            throw "UPDATE-CONNECTION-ERROR", sprintf("event data provider %y is being updated or started by the same "
                "thread", name);
        }
        int rv = end_count;
        turns += tid;
        # also when the thread is cancelled: the next one gets its turn
        on_error defer_thread_cancel(sub () { removeTurn(tid); });
        if (turns[0] != tid) {
            @debug {
                # TEST: tells a test that the call waits (test/ts-child-processes.qtest)
                *code hook = test_stop_hook;
                if (hook) {
                    hook("waiting");
                }
            }
            while (turns[0] != tid && !closing) {
                cond.wait(m);
            }
            if (closing) {
                throwDeleted();
            }
        }
        return rv;
    }

    #! Returns True if the thread gives an event of the provider to the observers
    private:internal bool isDelivering(int tid) {
        AutoLock al(delivery_lock);
        return delivering{tid.toString()} ?? False;
    }

    #! Gives an event to the observers
    private:internal deliver(hash<auto> event) {
        string tid = gettid().toString();
        bool nested;
        defer_thread_cancel(sub () {
            AutoLock al(delivery_lock);
            nested = delivering{tid} ?? False;
            delivering{tid} = True;
        });
        on_exit {
            if (!nested) {
                defer_thread_cancel(sub () {
                    AutoLock al(delivery_lock);
                    remove delivering{tid};
                });
            }
        }
        notifyObservers(event_id, event);
    }

    #! Ends the turn of the calling thread, also when it is cancelled
    private:internal endTurn() {
        defer_thread_cancel(sub () {
            AutoLock al(m);
            removeTurn(gettid());
        });
    }

    #! Removes a thread from those that have or wait for a turn; called with \c m held
    private:internal removeTurn(int tid) {
        turns = select turns, $1 != tid;
        cond.broadcast();
    }

    #! Waits until no other thread updates or starts the provider; called when it is deleted
    private:internal waitForTurnsToEnd() {
        int tid = gettid();
        AutoLock al(m);
        while (select turns, $1 != tid) {
            cond.wait(m);
        }
    }

    #! Throws the error of an update or a start of a provider that is being deleted
    private:internal throwDeleted() {
        throw "UPDATE-CONNECTION-ERROR", sprintf("event data provider %y is being deleted", name);
    }

    #! Called to stop generating events
    /** Stops polling for new events; see @ref stop() for an event function that runs in a \c ts-proxy child process,
        which is waited for with the default time

        @note an observer must neither call this method nor delete the provider while it handles an event of the
        provider: both wait until the event has been handled

        @throw EVENT-RELEASE-TIMEOUT the event function in a \c ts-proxy child process did not return in time; the
        child process has been terminated, and the events are stopped
    */
    stopEvents() {
        stop();
    }

    #! Update any connection used by the data provider
    /** @param conn the new AbstractConnection object
        @param connobj the new connection object itself (ex: RestClient for a "rest" connection)

        The event function is started again with the new connection, and no sandbox governs it then.  The host's own
        code can update the connection also when a sandbox governs it, if that sandbox does not limit connections,
        binds or the file system, and the parse options of the code allow the network and the file system.  Other
        sandboxed code is refused before anything changes, whatever connection it gives: the provider keeps its
        connection, and its events go on.  Code that no sandbox governs can update it with any
        parse options.  A tenant's code gets a provider with a connection of its own from copyForConnection()

        If the events cannot be stopped or started again, the error is raised.  The provider has the new connection
        then, and no events: a further update or observersReady() starts them

        Updates of the provider in several threads run one after the other in the order of the calls, so that the
        provider has one event source with the connection of the last one.  An update that fails or whose thread is
        cancelled lets the next one go on; one that is cancelled while it waits has changed nothing.  If the events
        are stopped with stopEvents() or stop() during an update or while it waits, the connection is changed, but the
        update starts nothing; the same applies when the provider is deleted, where an update that still waits raises
        an error.

        @note an observer cannot call this method while it handles an event of the provider, as the update waits until
        the event has been handled: the call is refused.  An observer that lets another thread call it must not wait for
        that thread

        @throw TS-TENANT-ERROR the calling code is a tenant's (it is restricted, or its sandbox has an isolation
        domain), or it is sandboxed and has limits that the event function would not have; nothing has been changed,
        and the host can update the connection
        @throw EVENT-ERROR the events could not be stopped or started again; the provider has the new connection
        @throw UPDATE-CONNECTION-ERROR \a connobj is no RestClient object, the method is called by code that an
        update in the same thread calls or by an observer that handles an event of the provider, or the provider is
        being deleted
    */
    updateConnectionObjects(object conn, object connobj) {
        if (TenantActionRunner::isTenantCode()) {
            throw "TS-TENANT-ERROR", "sandboxed code cannot update the connection of an event data provider";
        }
        # decided here, as no sandbox is seen in the restart
        bool sandboxed = SandboxManager::isSandboxed();
        if (sandboxed && !TsaiProcessState::Internal.runnerIsHostWithoutLimits()) {
            throw "TS-TENANT-ERROR", sprintf("the calling code cannot update the connection of event data provider %y: "
                "the update starts the event function again, which would run outside the limits of the calling code; "
                "the host can update the connection", name);
        }
        if (!(connobj instanceof RestClient)) {
            throw "UPDATE-CONNECTION-ERROR", sprintf("Data provider %y requires a \"RestClient\" object; got "
                "%y instead", self.className(), connobj.className());
        }
        int ends = waitForTurn();
        on_exit endTurn();
        changeConnection(cast<RestConnection>(conn), cast<RestClient>(connobj));
        resetConnectionData();
        try {
            if (sandboxed || TsaiProcessState::Internal.runnerIsLimitedByOptions()) {
                call_function(restart_events, self, ends);
            } else {
                TypeScriptActionEventDataProvider::restartEvents(self, ends);
            }
        } catch (hash<ExceptionInfo> ex) {
            error("EVENT-ERROR", "Exception restarting event listener: %s", TSAI::getExceptionText(ex));
        }
    }

    #! Stops the event function of a provider and starts it again, for updateConnectionObjects()
    /** Called in the turn of the update

        @param prov the provider, which has the new connection already
        @param ends the number of ends of the events when the update was called; see startEvent()
    */
    private:internal static restartEvents(TypeScriptActionEventDataProvider prov, int ends) {
        # keeps the place of a running event source between its stop and its start: no other one can take it
        EventSourcePlace place();
        # also when the start is not reached, or runs the event function without a child process
        on_exit place.giveUp();
        prov.stopIntern(NOTHING, NOTHING, NOTHING, place);
        @debug {
            # TEST: holds the update before the new start (see test/ts-child-processes.qtest)
            *code hook = test_stop_hook;
            if (hook) {
                hook("stopped");
            }
        }
        # the restarted event function runs until the provider is stopped again
        prov.startEvent(True, place, ends);
    }

    #! Is this object still generating events
    bool isActive() {
        return running ?? False;
    }

    #! The ordering of the feed is owned by the TypeScript event function
    /** The event function decides what it fetches and in what order it delivers, so this class cannot make an
        ordering claim on its behalf.
    */
    string getSourceOrdering() {
        return WSO_UNKNOWN;
    }

    #! Never called: the TypeScript event function owns its own polling loop
    /** @ref observersReady() starts the event function instead of the base class's polling thread, so the base
        class's loop — and therefore this method — never runs.
    */
    private pollOnce() {
        throw "UNSUPPORTED-OPERATION", sprintf("%y does not use the polling loop of its base class; the "
            "TypeScript event function owns its own loop", self.className());
    }

    #! Configures the checkpoint persistence of the provider: the position to resume from and the host's saver
    /** As @ref DataProvider::AbstractWatchDataProviderBase::setCheckpointPersistence()
        "AbstractWatchDataProviderBase::setCheckpointPersistence()", which this provider's event function does not
        mark as started: refused while a run of the event function is current, so that no holder of the provider can
        replace the saver or the position of a run (qoretechnologies/qore#7940), and refused while the event source
        of a stopped run is being released (qoretechnologies/qore#7968); a stopped provider can be configured before
        it is started again

        @param checkpoint the envelope last stored by the host's saver, if any
        @param saver the host's saver, called with the envelope of each checkpoint that the event function stores

        @throw WATCH-CHECKPOINT-ERROR a run of the event function is current, or the envelope is not in a recognized
        format
    */
    setCheckpointPersistence(*hash<auto> checkpoint, code<nothing(hash<auto>)> saver) {
        # the lock order is m, then checkpoint_lock (in restoreCheckpoint()); a run is started with m held
        m.lock();
        on_exit m.unlock();
        if (running || proxy || releasing) {
            throwCurrentRun();
        }
        {
            AutoLock al(checkpoint_lock);
            checkNoCurrentRun();
        }
        AbstractWatchDataProviderBase::setCheckpointPersistence(checkpoint, saver);
    }

    #! Throws WATCH-CHECKPOINT-ERROR if a run of the event function is current; called with \c checkpoint_lock held
    private:internal checkNoCurrentRun() {
        if (current_commit) {
            throwCurrentRun();
        }
    }

    #! Throws the WATCH-CHECKPOINT-ERROR of a configuration while a run of the event function is current
    private:internal throwCurrentRun() {
        throw "WATCH-CHECKPOINT-ERROR", sprintf("the checkpoint persistence of event data provider %y cannot be "
            "configured while its event function runs", getName());
    }

    #! Restores the checkpoint stored by a previous run of the event function
    /** @param checkpoint the envelope written by @ref persistEventCheckpoint()

        @throw WATCH-CHECKPOINT-ERROR the envelope is not in a recognized format, or a run of the event function is
        current
    */
    private restoreCheckpoint(hash<auto> checkpoint) {
        if (checkpoint.version.typeCode() != NT_INT || checkpoint.version != 1
                || checkpoint.seq.typeCode() != NT_INT || checkpoint.seq < 0) {
            throw "WATCH-CHECKPOINT-ERROR", sprintf("invalid TypeScript event checkpoint for %y; expecting version 1 "
                "and a non-negative seq", getName());
        }
        AutoLock al(checkpoint_lock);
        # the position of a current run is the run's own, also for the code of a subclass
        # (qoretechnologies/qore#7940)
        checkNoCurrentRun();
        checkpoint_state = checkpoint.state;
        checkpoint_seq = checkpoint.seq;
    }

    #! Returns the checkpoint state for the event function, if any
    /** Also used when an external event source is (re)started, so that a restarted child resumes from the position
        reached by the previous child rather than from the position restored at startup.
    */
    auto getCheckpointState() {
        AutoLock al(checkpoint_lock);
        return checkpoint_state;
    }

    #! Durably stores a checkpoint on behalf of the event function, with the commit object of its current run
    /** Called by @ref TypeScriptEventCheckpointCommit::commit(): in-process by the event function's checkpoint API,
        and from the event listener thread of the proxy when the event function runs in a separate process.

        @param commit the commit object; refused unless it is the object of the provider's current run of the event
        function: one kept after the provider was stopped or restarted, one of another provider and one created
        otherwise are refused, so that no holder of the provider can store its checkpoint (qoretechnologies/qore#7940)
        @param state the opaque state to store; the event function owns its shape; plain data (no object, closure or
        call reference) of at most @ref EventCheckpointMaxSize bytes serialized; the host's callback receives an
        untyped copy of it

        @note the checkpoint lock is held across the host's callback so that the sequence number stays
        monotonic under concurrent stores; the callback must therefore not call back into this provider

        @throw EVENT-CHECKPOINT-ERROR the commit object is not valid, or the state is not plain data or is too large
        @throw any exception raised by the host's checkpoint callback, so that an event function awaiting
        \c checkpoint.set() learns that the position was not made durable
    */
    persistEventCheckpoint(TypeScriptEventCheckpointCommit commit, auto state) {
        auto plain = TypeScriptActionEventDataProvider::plainCheckpointValue(state, "state");
        int size = Serializable::serialize(plain).size();
        if (size > EventCheckpointMaxSize) {
            throw "EVENT-CHECKPOINT-ERROR", sprintf("the checkpoint state of event data provider %y has %d bytes "
                "serialized; the limit is %d", getName(), size, EventCheckpointMaxSize);
        }
        # the commit object is checked in the critical section of the store, so that a run that ends meanwhile
        # cannot store (qoretechnologies/qore#7940)
        AutoLock al(checkpoint_lock);
        if (!current_commit || commit != current_commit) {
            throw "EVENT-CHECKPOINT-ERROR", sprintf("the checkpoint commit object is not valid for event data "
                "provider %y: only the object of its current run of the event function is", getName());
        }
        int next_seq = checkpoint_seq + 1;
        # persist before updating the in-memory state: a failed write must not look like a stored position; the
        # host's saver, also if a subclass declares a method of the same name
        AbstractWatchDataProviderBase::persistCheckpoint({
            "version": 1,
            "seq": next_seq,
            "state": plain,
        });
        checkpoint_state = plain;
        checkpoint_seq = next_seq;
    }

    #! Returns an untyped copy of the value (hash<auto> and list<auto> containers); throws EVENT-CHECKPOINT-ERROR if it
    #! is not plain data
    private:internal static auto plainCheckpointValue(auto v, string path) {
        switch (v.typeCode()) {
            case NT_LIST: {
                list<auto> rv = ();
                int i = 0;
                foreach auto e in (v) {
                    push rv, TypeScriptActionEventDataProvider::plainCheckpointValue(e, sprintf("%s[%d]", path, i++));
                }
                return rv;
            }
            case NT_HASH: {
                hash<auto> rv = {};
                foreach hash<auto> i in (v.pairIterator()) {
                    rv{i.key} = TypeScriptActionEventDataProvider::plainCheckpointValue(i.value, sprintf("%s.%s", path,
                        i.key));
                }
                return rv;
            }
            case NT_OBJECT:
            case NT_CLOSURE:
            case NT_CALLREF:
                throw "EVENT-CHECKPOINT-ERROR", sprintf("an event checkpoint state must be plain data, but %s is a "
                    "value of type %y", path, v.fullType());
        }
        return v;
    }

    #! Returns the checkpoint API passed to an in-process event function as its fourth argument
    /** @param commit the commit object of the run of the event function, which only the API holds
        @param called called before the host's code that stores a checkpoint, if given
    */
    private hash<auto> getCheckpointApi(TypeScriptEventCheckpointCommit commit, *code called) {
        return {
            "reportPoll": sub (int state) {
                TSAI::reportPoll(event.app, event.action, state);
            },
            "get": auto sub () {
                return getCheckpointState();
            },
            # the second argument is for single polls; it has no meaning here
            "set": sub (auto state, auto more) {
                # values arriving from JavaScript are wrapped; unwrap them before storing
                if (state instanceof JavaScriptObject) {
                    state = cast<JavaScriptObject>(state).toData();
                }
                if (called) {
                    called();
                }
                commit.commit(state);
            },
        };
    }

    #! to notify observers
    notify(hash<auto> event) {
        deliver(event);
    }

    #! Called from the proxy event listener thread when the event thread terminates prematurely
    /** @param proxy the proxy whose event listener calls the method: only its run is stopped, not a run that a
        restart started meanwhile with another proxy (qoretechnologies/qore#7968); a proxy that is gone (its process
        server was shut down) stops only a run whose proxy is gone as well, not a run started since then
    */
    terminated(*JavaScriptProgramProxy proxy) {
        info("Event thread terminated prematurely");
        # NOTE: terminated() is called from the proxy event listener thread
        stop(True, NOTHING, proxy);
    }

    #! Runs the event function in the thread of a run
    /** @param started gets one entry: a hash, which has the error as \c ex if the event function was not called or
        ended with an error at once; the thread that starts the run raises it then.  A later error is only logged
        @param commit the commit object of the run
    */
    private:internal startEventThread(Queue started, TypeScriptEventCheckpointCommit commit) {
        bool told = False;
        code tell = sub (*hash<ExceptionInfo> ex) {
            if (!told) {
                told = True;
                # also when the thread is cancelled: the other thread waits for it
                defer_thread_cancel(sub () {
                    AutoLock al(m);
                    started.push({"ex": ex});
                    cond.broadcast();
                });
            }
        };
        # also when the thread is cancelled: a stop waits for the end of the run.  The cancellation stays pending
        on_exit defer_thread_cancel(sub () {
            AutoLock al(m);
            # the run's commit object is no longer valid
            invalidateCommit(commit);
            running = False;
            remove wait_pool;
            if (waiting) {
                cond.broadcast();
            }
            try {
                info("Terminated JavaScript I/O event thread");
            } catch () {
                # the thread ends normally also if the logger fails
            }
        });
        # before the above: the other thread gets its entry while the run is still the current one
        on_exit tell();
        # called when the event function has been called, unless it has ended with an error already, and before this
        # thread waits for a program that another thread can have (see endEventStart()); the functions that it gets call
        # "tell" as well: they can wait for other code, which can wait for the end of the start
        _ts_event_called = sub () { tell(); };
        on_exit remove _ts_event_called;
        # a stop ends the wait for a program of the in-process pool; called with the lock of the pool held
        _ts_event_stopped = bool sub (JavaScriptInProcessPool pool) {
            AutoLock al(m);
            # either this thread sees the stop here, or the stop finds the pool and wakes this thread
            wait_pool = pool;
            return stop_flag;
        };
        on_exit remove _ts_event_stopped;
        *hash<DataContextInfo> ctx;
        try {
            ctx = getCallContextInfo(event_options);
            info("Running event function for @%s/%s: %s", event.app, event.action, event.key);
            getAsyncValue(event, ctx, sub (JavaScriptObject o) {
                tell();
                auto event = o.toData();
                if (event.typeCode() != NT_HASH) {
                    throw "INVALID-EVENT-DATA", sprintf("Cannot raise event %y with type %y; must be a hash "
                        "(JavaScript object)", event_id, event.fullType());
                }
                deliver(event);
            }, bool sub () {
                tell();
                return stop_flag;
            }, getCheckpointApi(commit, sub () { tell(); }));
            info("Event function for @%s/%s: %s returned", event.app, event.action, event.key);
        } catch (hash<ExceptionInfo> ex) {
            if (!told) {
                # the thread that starts the run raises it
                tell(ex);
                return;
            }
            handleLateError(ex, ctx);
        }
    }

    #! Handles an error that ended an event function in this process after its start
    /** @param ex the error
        @param ctx the context of the event function, whose logins no message has
    */
    private:internal handleLateError(hash<ExceptionInfo> ex, *hash<DataContextInfo> ctx) {
        # also in a thread that was cancelled: the error would be lost
        defer_thread_cancel(sub () {
            # a stop that comes with a cancellation is no error; any other cancellation is
            if (stop_flag && TSAI::isStopRequest(ex.err)) {
                try {
                    info("The thread of the event function was ended while it was stopped: %s", ex.err);
                } catch () {
                    # the thread ends normally also if the logger fails
                }
                return;
            }
            logEventError(TsaiProcessState::Internal.getCleanText(TSAI::getErrorLine(ex),
                TsaiProcessState::Internal.getLogins(ctx, event.app), ex.err + ": "));
        });
    }

    #! Logs the error that ended an event function after its start; raises no exception
    /** The error is logged once: with the logger of the provider, or with that of the module if the provider has none
        or its logger fails, or else written to the standard error output

        @param text the text of the error, on one line and without logins
    */
    private:internal logEventError(string text) {
        string msg = sprintf("The events of data provider %y for connection %y (app %y, action %y) have ended with an "
            "error: %s", name, conn ? conn.name : NOTHING, event.app, event.action, text);
        if (logger) {
            try {
                LoggerWrapper::error("%s", msg);
                return;
            } catch () {
                # logged below
            }
        }
        try {
            TSAI::error("%s", msg);
        } catch () {
            try {
                stderr.printf("%s\n", msg);
            } catch () {
                # nothing else can take the message
            }
        }
    }

    #! Starts the thread of a run and waits until the event function has been called; called with \c m held
    /** The lock is given up while it waits, so that a stop in another thread can tell the run to stop meanwhile

        @param commit the commit object of the run

        @return the TID

        @throw EVENT-THREAD-ERROR the event function was not called or ended with an error at once; the run has ended
    */
    private:internal int runEventThread(TypeScriptEventCheckpointCommit commit) {
        Queue started();
        int id = run_id;
        int tid;
        {
            running = True;
            thread_run = True;
            on_error running = False;
            tid = background startEventThread(started, commit);
        }
        *hash<ExceptionInfo> ex;
        {
            # this thread is stopped: so is the run, which the caller does not get
            on_error {
                if (running && run_id == id) {
                    stop_flag = True;
                    start_ended = True;
                    endProgramWait();
                }
            }
            while (started.empty()) {
                cond.wait(m);
            }
            ex = started.get().ex;
        }
        if (ex) {
            # the run ends without a wait for anything but the lock
            while (running && run_id == id) {
                ++waiting;
                on_exit --waiting;
                cond.wait(m);
            }
            error("EVENT-THREAD-ERROR", "Exception in event thread: %s", TSAI::getExceptionText(ex));
        }
        return tid;
    }

    #! Ends the wait of a stopped run for a program of the in-process pool; called with \c m held and the stop flag set
    /** The thread of the run can wait for a program that the caller of the stop has.  The lock is given up meanwhile,
        as the waiting thread acquires it with the lock of the pool held; the run can have ended when this returns
    */
    private:internal endProgramWait() {
        if (*JavaScriptInProcessPool pool = wait_pool) {
            # also when the thread is cancelled: the caller needs the lock afterwards
            defer_thread_cancel(sub () {
                m.unlock();
                on_exit m.lock();
                TsaiProcessState::Internal.poolWake(pool);
            });
        }
    }

    #! Sets the code that a stop calls in debug mode when it waits for a release of the event source by another
    #! thread (for tests)
    /** Called with the provider's lock held, each time before the stop waits (qoretechnologies/qore#7968)

        @param hook the code to call, or @ref nothing to remove it

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static setTestStopWaitHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript event data providers");
        test_stop_wait_hook = hook;
    }

    #! Sets the code that stop() calls in debug mode (for tests)
    /** The hook is called with the stage as its argument:
        - \c "enter": when stop() is called, before it takes the provider's lock
        - \c "gone": with the provider's lock held, when the stop ends a run in a \c ts-proxy child process whose
          proxy is gone (its process server was shut down)
        - \c "releasing": when the stop has given up the proxy and is about to release its event source, without a lock
        - \c "waiting": with the provider's lock held, when an update or a start waits for one in another thread
        - \c "stopped": by updateConnectionObjects(), after the stop and before the new start, without a lock

        @param hook the code to call, or @ref nothing to remove it

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static setTestStopHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript event data providers");
        test_stop_hook = hook;
    }

    #! Stops the run of the event function
    /** An event function that runs in a \c ts-proxy child process is released in the child, which tells it to stop
        and waits for it to return, at most for \a release_timeout: an event function that does not return when it is
        told to stop (it does not check \c should_stop()) cannot be stopped safely inside the child, so the child
        process is then terminated, and \c EVENT-RELEASE-TIMEOUT is raised; the next command of the proxy starts a
        new child.  The events are stopped in either case.  An event function that runs in this process is told to
        stop, and waited for until it returns.

        The event source is released without the provider's lock (qoretechnologies/qore#7968); a stop that finds a
        release by another thread in progress waits until it is done.

        A run in a \c ts-proxy child process whose proxy is gone, as the process server was shut down (see
        @ref TypeScriptActionInterface::shutdownServer()), has no event source left to release: the stop ends the run
        and returns, and the provider can be started again.

        @param in_listener True if called by the event listener thread of the proxy, when the event function has
        ended in the child
        @param release_timeout the time to wait for an event function in a \c ts-proxy child process to return; if
        not given, the time that a proxy waits for the reply to any command other than a call or a search (90
        seconds); see
        @ref JavaScriptProgramProxy::getReleaseTimeout().  @ref stopEvents() and the destructor use the default; the
        destructor logs the error
        @param expected the proxy of the run to stop (terminated()): a run with another proxy is not stopped; with
        \a in_listener, a proxy that is gone stops only a run whose proxy is gone as well

        @throw EVENT-RELEASE-TIMEOUT the event function in a \c ts-proxy child process did not return within
        \a release_timeout; the child process has been terminated, and the events are stopped
        @throw EVENT-RELEASE-ERROR \a release_timeout is not positive; the events have not been stopped
        @throw SANDBOX-REGISTRATION-ERROR the event function runs in a \c ts-proxy child process or is being started
        there, and the calling code is sandboxed or acts for sandboxed code; the events have not been stopped
    */
    stop(*bool in_listener, *timeout release_timeout, *JavaScriptProgramProxy expected) {
        stopIntern(in_listener, release_timeout, expected);
    }

    #! Stops the run of the event function; see stop()
    /** @param in_listener see stop()
        @param release_timeout see stop()
        @param expected see stop()
        @param place gets the place of the event source of the process server that this call releases, for the next
        start of this provider; it gets none if there is no such event source, or another thread releases it
    */
    private:internal stopIntern(*bool in_listener, *timeout release_timeout, *JavaScriptProgramProxy expected,
            *EventSourcePlace place) {
        # checked before anything is stopped
        JavaScriptProgramProxy::getReleaseTimeout(release_timeout);
        @debug {
            # TEST: tells a test that a stop is called (test/ts-event-stop-server-gone.qtest)
            *code hook = test_stop_hook;
            if (hook) {
                hook("enter");
            }
        }

        # the commit object of the run that this call stops becomes invalid when the run has ended, so that the event
        # function can store its position when it stops; not the object of a run that a restart in another thread
        # starts meanwhile
        *TypeScriptEventCheckpointCommit stopped;
        *JavaScriptProgramProxy released;
        {
            m.lock();
            on_exit m.unlock();

            # the run of another proxy than the listener's: a restart started it (qoretechnologies/qore#7968)
            if (expected && self.proxy != expected) {
                return;
            }
            # the listener of a proxy that is gone (a deleted object is read as nothing) stops only a run whose proxy
            # is gone as well: not a run in a thread of the provider, nor one started since with a new proxy
            if (in_listener && !expected && (thread_run || self.proxy)) {
                return;
            }

            {
                AutoLock al(checkpoint_lock);
                stopped = current_commit;
            }

            # also while an update starts the event source again: such a caller does not end the events of the host
            if (self.proxy || (!place && !in_listener && turns && (!thread_run || TsaiProcessState::server))) {
                # the server refuses the release to such a caller: checked before the run is given up
                TsaiProcessState::checkHostScope("stop an event source of the TypeScript action process pool");
            }
            if (!place && !in_listener) {
                # an update that was called before does not start the events again
                last_end = ++end_count;
            }
            released = remove self.proxy;
            if (!released) {
                on_exit invalidateCommit(stopped);
                stopInProcessRun();
                # a release of the event source by another thread (or by the listener's terminated()) is done when
                # the stop returns: its observer receives no more events, and the provider can be configured or
                # destroyed (qoretechnologies/qore#7968); the listener of a live proxy does not get here (see
                # above), and the listener of a proxy that is gone waits here only for the release of another proxy
                while (releasing) {
                    @debug {
                        # TEST: tells a test that the stop waits for the release (test/ts-event-checkpoint-proxy.qtest)
                        *code hook = test_stop_wait_hook;
                        if (hook) {
                            hook();
                        }
                    }
                    ++waiting;
                    cond.wait(m);
                    --waiting;
                }
                return;
            }
            # the events are stopped also when the release fails (module-v8#298)
            running = False;
            releasing = True;
        }

        # the event source is released without the provider's lock: for the last observer, the release waits for the
        # proxy's event listener, which takes the lock when the event function ends in the child process and calls
        # terminated() (qoretechnologies/qore#7968); a start waits until the release is done, so its end is marked also
        # when the thread is cancelled
        on_exit defer_thread_cancel(sub () {
            AutoLock al(m);
            invalidateCommit(stopped);
            releasing = False;
            cond.broadcast();
        });
        @debug {
            # TEST: stops the thread before the release (see test/ts-child-processes.qtest)
            *code hook = test_stop_hook;
            if (hook) {
                hook("releasing");
            }
        }
        if (TsaiProcessState::isLimitedStop()) {
            call_function(release_source, released, self, event.key, in_listener, release_timeout, place);
        } else {
            TypeScriptActionEventDataProvider::releaseSource(released, self, event.key, in_listener, release_timeout,
                place);
        }
    }

    #! Releases the event source of a provider in the process server; see stop()
    private:internal static releaseSource(JavaScriptProgramProxy proxy, TypeScriptActionEventDataProvider prov,
            string key, *bool in_listener, *timeout release_timeout, *EventSourcePlace place) {
        TsaiProcessState::server.releaseEventSource(proxy, prov, key, in_listener, release_timeout, place);
    }

    #! Stops the run of the event function in this process and waits for it to end; called with \c m held
    /** A run in a \c ts-proxy child process gets here only when its proxy is gone (the process server was shut
        down): nothing else ends it then, and it is ended here, without a wait
    */
    private:internal stopInProcessRun() {
        if (running) {
            # the stop flag is not set: as for the release of a run in a child process, a new run that is started
            # without a restart does not find it set
            if (!thread_run) {
                @debug {
                    # TEST: tells a test that the stop ends a run whose proxy is gone
                    # (test/ts-event-stop-server-gone.qtest)
                    *code hook = test_stop_hook;
                    if (hook) {
                        hook("gone");
                    }
                }
                running = False;
                if (waiting) {
                    cond.broadcast();
                }
                return;
            }
            if (!stop_flag) {
                stop_flag = True;
            }
            # the run that this call stops; a restart in another thread can start a new run meanwhile
            int id = run_id;
            endProgramWait();
            while (running && run_id == id) {
                ++waiting;
                cond.wait(m);
                --waiting;
            }
        }
    }

    #! Makes the commit object of a run invalid if it is still the current one
    /** Called with \c m held (the lock order is \c m, then \c checkpoint_lock)
    */
    private:internal invalidateCommit(*TypeScriptEventCheckpointCommit commit) {
        # also when the thread is cancelled: a commit object that stays counts as a current run
        defer_thread_cancel(sub () {
            AutoLock al(checkpoint_lock);
            if (commit && current_commit == commit) {
                remove current_commit;
            }
        });
    }

    #! Starts a run of the event function: returns the commit object of the run, which is the provider's current one
    /** Called with \c m held; the commit object is given only to the code that stores the run's checkpoints

        @param restart True if the provider restarts its event function, which then runs until the provider is
        stopped again
        @param ends for an update: the number of ends of the events when it was called; if they have been ended since
        then, nothing is started

        @return the commit object, or @ref nothing if nothing may be started: then nothing has been changed, so the
        host can configure the checkpoint persistence of the provider
    */
    private:internal *TypeScriptEventCheckpointCommit startRun(*bool restart, *int ends) {
        # the event source of the provider's previous run is released first (qoretechnologies/qore#7968)
        while (releasing) {
            ++waiting;
            on_exit --waiting;
            cond.wait(m);
        }

        # checked after the wait, which gives other threads the lock
        if (closing || (exists ends && last_end > ends)) {
            info("The events of data provider %y have been ended during the update of its connection", name);
            return;
        }
        if (!exists ends) {
            last_end = 0;
        }

        if (restart || start_ended) {
            stop_flag = False;
            start_ended = False;
        }
        ++run_id;

        TypeScriptEventCheckpointCommit commit(self);
        AutoLock al(checkpoint_lock);
        current_commit = commit;
        return commit;
    }

    #! Start event listening
    /** @param restart True if the provider restarts its event function, which then runs until the provider is
        stopped again
        @param place the place of the event source that the provider had in the process server, if it is held
        @param ends for an update: the number of ends of the events when it was called; if they have been ended since
        then, nothing is started
    */
    private startEvent(*bool restart, *EventSourcePlace place, *int ends) {
        # the host's resolver is called without the lock
        bool tenant = !SandboxManager::isSandboxed() && TenantActionRunner::isTenantCall(self);

        m.lock();
        on_exit m.unlock();

        # events are not available to sandboxed code yet (qoretechnologies/qore#6845 P4)
        TenantActionRunner::refuseSandboxed("an event data provider");
        # nor for a tenant's connection
        if (tenant) {
            throw "TS-TENANT-ERROR", sprintf("events are not available for a tenant's connection %y", conn.name);
        }

        *TypeScriptEventCheckpointCommit commit = startRun(restart, ends);
        if (!commit) {
            return;
        }
        on_error invalidateCommit(commit);
        if (TSAI::checkInProcessServer()) {
            # in-process pool uses the direct event thread path
            info("Starting in-process event thread for data provider %y for connection %y options %y", name,
                conn.name, TypeScriptProxy::valueNames(event_options));
            int tid = runEventThread(commit);
            info("Started in-process event thread in TID %d", tid);
        } else if (TSAI::checkServer()) {
            info("Starting external process for data provider %y for connection %y options %y", name, conn.name,
                TypeScriptProxy::valueNames(event_options));
            running = True;
            thread_run = False;
            on_error running = False;
            proxy = TsaiProcessState::server.setupEventSource(self, event.app, event.action, event.key,
                getCallContextInfo(event_options), commit, place);
        } else {
            info("Starting event thread for data provider %y for connection %y options %y", name, conn.name,
                TypeScriptProxy::valueNames(event_options));
            int tid = runEventThread(commit);
            info("Started event thread in TID %d", tid);
        }
    }

    private hash<DataProviderInfo> getStaticInfoImpl() {
        return ProviderInfo;
    }
}
}
