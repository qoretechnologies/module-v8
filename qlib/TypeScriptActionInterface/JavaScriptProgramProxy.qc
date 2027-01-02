# -*- mode: qore; indent-tabs-mode: nil -*-
#! Qore TypeScriptActionInterface module definition

/*  JavaScriptProgramProxy.qc Copyright 2024 - 2026 Qore Technologies, s.r.o.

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

#! Main namespace for the TypeScriptActionInterface module
public namespace TypeScriptActionInterface {
#! JavaScript program proxy class
/** Each proxy runs its JavaScript and TypeScript code in a \c ts-proxy child process.  The first proxy of a process
    starts a master listener thread, which accepts the connections of the child processes; the last proxy stops it
    when it is destroyed.  A proxy is destroyed when its last reference is released or when it is deleted, which stops
    its child process; a proxy with a registered event source is kept until its event source is released.
    shutdown() destroys every proxy of the process and stops the master listener explicitly.

    A proxy belongs to the process that created it: in a child process created with \c fork(), the \c ts-proxy
    process, the listener threads and the sockets of a proxy made in the parent belong to the parent.  Destroying such
    a proxy in the child stops nothing of the parent, and using it raises \c TS-PROXY-ERROR; a proxy created in the
    child starts its own master listener
*/
public class JavaScriptProgramProxy inherits TypeScriptProxy {
    public {
        #! A change in the health of the polling loop, sent over the event socket
        const PollStateCommand = "EVENT-POLL-STATE";

        #! Process name
        const ProcessName = "ts-proxy";

        #! Child connect timeout
        const ChildConnectTimeout = 30s;

        #! Setup event timeout
        const SetupEventTimeout = 60s;

        #! Default proxy request timeout
        const DefaultRequestTimeout = 90s;

        #! Default time a new \c ts-proxy child process has to start; see setStartupTimeout()
        const DefaultStartupTimeout = 60s;

        #! Hang guard for the end of a child whose command socket has been closed
        /** A \c ts-proxy child closes its command socket only by ending, so its end is waited for before it is
            restarted (see waitForChildEnd()); the wait ends when the child ends, and this limit is only reached if the
            child hangs while ending.
        */
        const ChildEndTimeout = 60s;

        #! The least time that the master listener waits for the complete first message of a connection
        /** It waits for the startup timeout if that is longer (see setStartupTimeout()).  Other connections do not
            wait meanwhile
        */
        const FirstMessageTimeout = 60s;

        #! The greatest size of the first message of a connection in bytes
        /** The message has the type, the key of the proxy, the PID of the child and, for an event connection, the
            number of the event source: little more than 100 bytes
        */
        const MaxFirstMessageSize = 4096;

        #! The most connections whose first message the master listener waits for at the same time
        const MaxFirstMessages = 256;

        #! The types of the functions of an app that only read or compute a value (see AsyncCallInfo)
        /** A call of such a function is sent again when its child process ended before it answered.  Any other call,
            such as that of an action, a webhook registration, a transaction or a function that runs after a login, can
            have changed something before the child ended, and nothing tells whether it has; a type that is not listed
            here counts as one of these
        */
        const RepeatableCalls = {
            # the values, options and types of an action's options
            "get_allowed_values": True,
            "get_element_allowed_values": True,
            "get_default_value": True,
            "get_dependent_options": True,
            "get_dependent_response_options": True,
            "get_dynamic_type": True,
            # the example and the format of an event's data
            "get_example_event_data": True,
            "webhook_find": True,
            "format_event_data": True,
            # the tables of an app, their types and a search of their records
            "get_table_list": True,
            "get_record_type": True,
            "search_records": True,
        };

        #! Environment variable that sets the startup timeout in seconds when the module is loaded
        /** @see setStartupTimeout()
        */
        const StartupTimeoutEnv = "QORE_TYPESCRIPT_PROXY_STARTUP_TIMEOUT_SECS";

        #! Event source info
        hash<EventSourceInfo> event;

        #! the number of event sources registered so far; protected by \c global_lock
        int event_count = 0;

        #! Bulk search request ID
        string search_id;
        # the time limit of the app's calls, if it has one: it applies to each block of the search
        *date search_limit;
    }

    # the state of the proxies is not readable by subclasses: it holds the process-wide lock, the proxies of every
    # caller, their command queues and the master listener (qoretechnologies/qore#7185)
    private:internal {
        #! The process that created the object; see inheritedByFork()
        int owner_pid = getpid();

        #! the checkpoint commit objects of the observers of the event source, by the keys of event.omap
        #! (qoretechnologies/qore#7940); not public, as only the event listener stores the observers' checkpoints
        hash<string, TypeScriptEventCheckpointCommit> event_commits = {};

        # Child process object
        Process proc;

        #! Listener TID
        int listener_tid;

        #! Listener counter
        Counter listener_cnt();

        #! Command queue
        Queue cmdq();

        #! Listener stop flag
        bool listener_stop;

        #! Child restart count
        int restart_count = 0;

        #! Restarting flag
        bool restarting;

        #! TID running the current restart
        *int restarting_tid;

        #! Restart condition
        Condition cond_restart();

        #! Restart waiting
        int wait_restart;

        #! Local lock
        Mutex m();

        #! Current command in progress
        hash<auto> command_in_progress;

        #! The number of commands sent; each command has its number, which its reply must repeat
        int command_count = 0;

        #! The logins of the connections whose options the child got, which are removed from its logged output
        /** In the order of their last use: the output is read later than it is written
        */
        hash<string, bool> child_logins;

        #! How many times the logins that were not used for the longest time were forgotten; see addChildLogins()
        int child_logins_forgotten = 0;

        #! The value of \c child_logins_forgotten when an output was last read to its end; PID and stream -> count
        /** An output with a lower value can have a login that is forgotten, and is not logged
        */
        hash<string, int> child_output_checked;

        #! Set if the logins of a command could not be determined: the output of the child is not logged then
        bool child_logins_unknown;

        #! The ends of the read output of the children that are not whole lines yet; PID and stream -> bytes
        /** A child that is ended and the one that replaces it can both have output
        */
        hash<string, binary> child_output;

        #! Set for an output whose current line is too long: the rest of the line is skipped; PID and stream -> True
        hash<string, bool> child_output_skip;

        #! Guards the logins and the kept output of the child (a leaf lock)
        Mutex child_output_m();

        #! The number of bytes that are read at once from the output of the child
        const MaxChildOutput = 64 * 1024;

        #! The length of a line of the output of the child, in bytes, that is kept until its end is read
        const MaxChildLine = 256 * 1024;

        #! The number of logins that are kept; connections get new tokens.  The half of them is kept when there are more
        const MaxChildLogins = 1000;

        #! The shortest start of a login that is removed where a value in the output of the child was cut
        const MinCutLogin = 4;

        #! The shortest start or end of a login that is removed anywhere in the output of the child
        const MinLoginPart = 8;

        #! Joins parts of a text whose bytes are its characters: the result has the encoding of the separator
        const NoBytes = force_encoding("", "ISO-8859-1");

        #! Whether the reply to the current command has started to arrive
        bool reply_started;

        #! Event count
        #Counter event_cnt();

        #! Event socket counter
        Counter es_cnt();

        #! The control of the running event listener thread, if any; see startEventListener()
        /** Each listener thread has its own: a thread that ends by itself (its event was released before it started,
            or its socket was closed) clears only its own, never that of a listener started after it, and a stop
            signals the listener that it finds, whose pipe stays open while it holds it
        */
        *EventListenerControl es_ctl;

        #! Guards \c es_ctl (a leaf lock)
        Mutex es_ctl_m();

        #! Set when the object is being destroyed; protected by @ref m (rank 2)
        /** Serialized with publishGeneration() under m; es_closing mirrors this under leaf es_ctl_m
            (qoretechnologies/module-v8#309, qoretechnologies/module-v8#382)
        */
        bool closing = False;

        #! Mirror of @ref closing protected by leaf @ref es_ctl_m (rank 4) for lock-free checks without @ref m
        bool es_closing = False;

        #! Active published child generation; protected by @ref m (rank 2)
        *hash<ChildGeneration> active_gen;

        #! Monotonic child generation counter; protected by @ref m (rank 2)
        int next_gen_id = 0;

        #! The number of threads that the event listener started to restart the child process
        /** Incremented with @ref es_ctl_m held when @ref closing is not set; the destructor waits for these
            threads, so that no restart uses the object after it has been destroyed (qoretechnologies/module-v8#309)
        */
        Counter restart_cnt();

        #! Serializes the start of the event listener with the destruction of the object; see startEventListener()
        Mutex es_lock();

        #! Set when the object is being destroyed: no event listener is started for it any more
        bool es_closed;

    }

    # the state that every proxy of the process shares: not visible to a subclass, as the objects it holds (the
    # socket to the master process, the queues and proxies of every caller, the locks) could be used through their
    # methods by the subclass of a tenant (qoretechnologies/qore#7185)
    private:internal {
        #! Time a new child process has to start; see setStartupTimeout()
        static date startup_timeout = TypeScriptActionInterfacePriv::getEnvTimeout(StartupTimeoutEnv,
            DefaultStartupTimeout);

        #! Master UNIX socket file path
        static string master_path;

        #! Master socket listener
        static Socket master();

        #! Global lock (immutable once initialized; shared with JavaScriptThreadProcessPool::m)
        static Mutex global_lock();

        #! Startup queue map; proxy unique hash -> the proxy's command queue
        /** The master listener sends the startup confirmation of a child process on the queue of its proxy; it does
            not use the proxy itself, which can be destroyed by another thread at any time
        */
        static hash<string, Queue> qmap = {};

        #! Proxy map; proxy unique hash -> proxy, as a weak reference
        /** The map does not keep a proxy alive: a proxy is destroyed when its last reference is released, and its
            destructor removes it.  shutdown() destroys the proxies in the map.  Changed with the global lock held
        */
        static hash<string, JavaScriptProgramProxy> cmap = {};

        #! Test hook called by removeProxy() in debug mode with the key of the proxy removed; see removeProxy()
        static *code test_remove_hook;

        #! Test hook called in debug mode by the event listener when the event function has ended in the child,
        #! before it tells the observers (see setTestEventTerminatedHook())
        static *code test_event_terminated_hook;

        #! Test hook called in debug mode by stopEventListener() once it has told the listener to stop, before it
        #! waits for it (see setTestStopEventListenerHook())
        static *code test_stop_event_listener_hook;

        #! Test hook called in debug mode when the event listener starts a thread to restart the child process after it
        #! has ended without being stopped, and by that thread (see setTestRestartThreadHook())
        static *code test_restart_thread_hook;

        #! Test hook called in debug mode by the event listener when it ends, before and after it decides whether to
        #! restart the child process (see setTestListenerEndHook())
        static *code test_listener_end_hook;

        #! Test hook called in debug mode by the destructor once it has marked the object as closing (see
        #! setTestClosingHook())
        static *code test_closing_hook;

        #! Test hook called in debug mode by releaseEventSourceLocked() while it has released the global lock (see
        #! setTestReleaseUnlockedHook())
        static *code test_release_unlocked_hook;

        #! Test hook called in debug mode while a child process is started (see setTestChildStartHook())
        static *code test_child_start_hook;

        #! Test hook called in debug mode by terminateAndWait() between terminate() and wait() (see
        #! setTestAfterTerminateHook())
        static *code test_after_terminate_hook;

        #! Test hook called in debug mode by startEventListener() between joining prior ctl and revalidating/installing
        static *code test_before_install_listener_hook;

        #! Test hook called in debug mode by startChildProcess() right before publishGeneration()
        static *code test_before_publish_hook;

        #! Test hook called in debug mode by stopUnusedMasterListener() right after detaching master under global_lock
        static *code test_after_master_detach_hook;

        #! Test hook called in debug mode by masterListenerThread() on_exit before master_listener_cnt.dec()
        static *code test_master_before_cnt_dec_hook;

        #! Test hook called in debug mode by stopUnusedMasterListener() when a waiter registers on master_stop_cond
        static *code test_master_waiter_registered_hook;

        #! Test hook called in debug mode by stopChildProcess() (allows scoping fault injection to a specific proxy)
        static *code test_stop_child_hook;

        #! Test hook called in debug mode by killChild() after selecting gen.id right before stopEventListenerForGen()
        static *code test_before_stop_event_listener_for_gen_hook;

        #! Test hook called in debug mode at the start of destructor() cleanup (allows injecting destructor errors)
        static *code test_proxy_destructor_hook;

        #! Test hook called in debug mode in masterListenerThread() right before handed_off = True / q.push(CC_OK)
        static *code test_master_hold_cc_ok_hook;

        #! Test hook called in debug mode in shutdown() under global_lock right before shutdown_done_cond.wait()
        static *code test_shutdown_waiter_registered_hook;

        #! Test hook called in debug mode in shutdown() under global_lock right after shutdown_done_cond.wait() returns
        static *code test_shutdown_waiter_resumed_hook;

        #! Test hook called in debug mode in startChildProcess() after registering on_exit cleanup and before child.running()
        static *code test_child_spawned_hook;

        #! Whether @ref test_child_spawned_hook expects (child, cmdq) instead of (child)
        static bool test_child_spawned_hook_with_queue = False;

        #! Test hook called in debug mode in terminateAndWait() after target.wait() completes with (target, reaped, wait_err)
        static *code test_post_wait_hook;

        #! Child Process handles whose termination/reap did not complete within the bounded wait
        /** Retained process-wide so ownership is not dropped on restart or proxy destruction while the child
            may still exit and be reaped later via @ref reapUnreapedProcs().  Protected by @ref unreaped_m.
        */
        static list<Process> unreaped_procs = ();

        #! Leaf lock guarding @ref unreaped_procs
        static Mutex unreaped_m();

        #! Event proxy map; proxy unique hash -> proxy with a registered event source
        /** A strong reference: a proxy with a registered event source is kept while its event source is registered,
            and the master listener starts its event listener when its child process connects for the event source
        */
        static hash<string, JavaScriptProgramProxy> emap = {};

        #! Master listener TID
        static int master_listener_tid;

        #! Master listener counter
        static Counter master_listener_cnt();

        #! Master listener stop flag
        static bool master_listener_stop;

        #! The process that started the master listener; see abandonInheritedMaster()
        static int master_pid;

        #! File to signal the master listener thread
        static File sem_write;

        #! File to read in the master listener thread
        static ReadOnlyFile sem_read;

        #! Semaphore descriptor info
        static hash<SocketPollInfo> sem_info();

        #! Master listener shutdown state; protected by \c global_lock
        static bool master_stopping = False;
        static Condition master_stop_cond();
        static int master_stop_waiters = 0;
        static *hash<ExceptionInfo> master_stop_err;

        #! Global shutdown drain state; protected by \c global_lock
        static bool shutting_down = False;
        static int shutdown_depth = 0;
        static int active_shutdown_deletes = 0;
        static Condition shutdown_done_cond();
        static int shutdown_done_waiters = 0;
    }

    private {
        #! Restart flag: do not restart event
        const RF_NO_EVENT   = (1 << 0);

        #! Restart flag: do not restart process
        const RF_NO_RESTART = (1 << 1);

        #! Restart flag: send the command again also when another thread has started the new child
        const RF_REPEAT     = (1 << 2);
    }

    #! Creates the object
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: a proxy is
        registered in the process-wide proxy map and starts a child process that runs the host's catalogues
    */
    constructor() [dom=PROCESS_CONTROL] : TypeScriptProxy(True) {
        # process-wide (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("create a TypeScript action program proxy");
        string uh = self.uniqueHash();
        {
            global_lock.lock();
            on_exit global_lock.unlock();
            # a weak reference: the map does not keep the object alive
            cmap{uh} := self;
            qmap{uh} = cmdq;
        }
        # also when the thread is cancelled
        on_error defer_thread_cancel(sub () {
            bool should_stop = False;
            {
                global_lock.lock();
                on_exit global_lock.unlock();
                remove cmap{uh};
                remove qmap{uh};
                # Do not block in stopUnusedMasterListener() if a prior master stop already failed unjoined
                # (checkStartMasterListener() rejected with master_stop_err)
                should_stop = (!cmap && master_path.val() && !master_stop_err);
            }
            if (should_stop) {
                try {
                    stopUnusedMasterListener();
                } catch (hash<ExceptionInfo> ex) {
                    TSAI::error("Error stopping unused master listener on constructor failure: %s",
                        TSAI::getExceptionText(ex));
                }
            }
        });

        startChildProcess();
    }

    destructor() {
        string uh = self.uniqueHash();
        if (inheritedByFork()) {
            # the lock is not acquired: a thread of the parent could have held it when the process was copied
            remove cmap{uh};
            remove qmap{uh};
            abandonInForkedChild();
            return;
        }
        # the object is removed from the maps, and the master listener is stopped when it was the last proxy, also
        # when stopping its child process fails
        on_exit {
            if (gettid() == master_listener_tid && master_pid == getpid()) {
                # the master listener thread released the last reference, which it took to start the event listener
                # of the object: it cannot wait for itself to stop, and must not wait for the global lock, which a
                # thread waiting for it to confirm the startup of a child process can hold
                try {
                    background removeProxy(uh);
                } catch (hash<ExceptionInfo> ex) {
                    TSAI::error("Cannot remove a proxy in a thread of its own: %s", TSAI::getExceptionText(ex));
                }
            } else {
                removeProxy(uh);
            }
        }
        # Remove from emap under global_lock (rank 1) before acquiring per-proxy locks
        {
            global_lock.lock();
            on_exit global_lock.unlock();
            remove emap{uh};
        }
        # 1. Atomically mark closing in strict lock order m (2) -> es_lock (3) -> es_ctl_m (4)
        #    and snapshot abort_gen if a restart is in progress
        *hash<ChildGeneration> abort_gen;
        {
            AutoLock al_m(m);
            AutoLock al_es(es_lock);
            AutoLock al_ctl(es_ctl_m);
            closing = True;
            es_closed = True;
            es_closing = True;
            if (restarting && active_gen) {
                active_gen.closed = True;
                abort_gen = active_gen;
            }
        }
        @debug {
            # TEST: tells a test that the object is closing (see test/ts-proxy-event-races.qtest)
            *code hook = test_closing_hook;
            if (hook) {
                hook();
            }
        }
        # 2. Signal/close abort_gen OUTSIDE all locks
        if (abort_gen) {
            try {
                abort_gen.proc.terminate();
            } catch () {
            }
            if (abort_gen.sock) {
                try {
                    abort_gen.sock.close();
                } catch () {
                }
            }
        }
        # 3. Wait for restarting to clear under m only (global_lock NOT held), then detach final_gen
        *hash<ChildGeneration> final_gen;
        {
            AutoLock al_m(m);
            while (restarting) {
                ++wait_restart;
                {
                    on_exit --wait_restart;
                    cond_restart.wait(m);
                }
            }
            final_gen = remove active_gen;
        }
        # 4. Stop child, drain listeners and restart threads, reap unreaped handles — ALL outside locks.
        #    Every cleanup phase runs unconditionally; first exception is captured and rethrown at end.
        *hash<ExceptionInfo> first_ex;
        @debug {
            *code dhook = test_proxy_destructor_hook;
            if (dhook) {
                try {
                    dhook(self);
                } catch (hash<ExceptionInfo> ex) {
                    first_ex = ex;
                }
            }
        }
        if (final_gen) {
            try {
                stopChildProcess(final_gen);
            } catch (hash<ExceptionInfo> ex) {
                if (!first_ex) {
                    first_ex = ex;
                }
            }
            # Guaranteed fallback if stopChildProcess threw before closing socket or terminating child
            if (final_gen.sock) {
                try {
                    final_gen.sock.close();
                } catch () {
                }
            }
            try {
                if (final_gen.proc.running()) {
                    terminateAndWaitProc(final_gen.proc);
                }
            } catch (hash<ExceptionInfo> ex) {
                if (!first_ex) {
                    first_ex = ex;
                }
            }
        }
        try {
            stopEventListenerForGen(NOTHING);
        } catch (hash<ExceptionInfo> ex) {
            if (!first_ex) {
                first_ex = ex;
            }
        }
        try {
            es_cnt.waitForZero();
        } catch (hash<ExceptionInfo> ex) {
            if (!first_ex) {
                first_ex = ex;
            }
        }
        try {
            restart_cnt.waitForZero();
        } catch (hash<ExceptionInfo> ex) {
            if (!first_ex) {
                first_ex = ex;
            }
        }
        try {
            reapUnreapedProcs();
        } catch (hash<ExceptionInfo> ex) {
            if (!first_ex) {
                first_ex = ex;
            }
        }
        # if proc is still retained in unreaped_procs, clear self.proc so proxy destruction does not block
        # in Process::~Process() while static unreaped_procs keeps ownership for eventual reaping
        if (proc && isUnreapedProc(proc)) {
            remove proc;
        }
        if (first_ex) {
            throw first_ex.err, first_ex.desc, first_ex.arg;
        }
    }

    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the proxies run
        the calls of trusted code in a child process with the host's catalogues
    */
    hash<auto> getInfo() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action program proxy");
        hash<auto> rv = {
            "proxy-pid": proc.id(),
            "restart-count": restart_count,
        };
        if (*EventListenerControl ctl = getEventListenerControl()) {
            rv."event-listener-tid" = ctl.tid;
        }
        @debug {
            if (getenv("TS_PROXY_TEST_RESTART_WAIT_FAST_PATHS").val()) {
                rv."test-no-restart-retry" = testRetryWhileRestarting(-1, RF_NO_RESTART) ? 1 : 0;
                rv."test-owner-retry" = testRetryWhileRestarting(gettid(), RF_NO_EVENT | RF_NO_RESTART) ? 1 : 0;
            }
        }
        return rv;
    }

    #! Clears static master state under \c global_lock once masterListenerThread exit is confirmed
    static private:internal clearMasterStateLocked() {
        remove master_listener_stop;
        remove sem_read;
        remove sem_write;
        remove sem_info;
        remove master_listener_tid;
        remove master_path;
        remove master_stop_err;
    }

    #! Stops the master listener if no proxy remains; called with ZERO locks held
    static private:internal stopUnusedMasterListener(bool wait_if_stopping = False) {
        if (master_pid && master_pid != getpid()) {
            abandonInheritedMaster();
            return;
        }
        *Socket m_sock;
        *File m_sem_w;
        *string m_path;
        *Counter m_cnt;
        {
            AutoLock al(global_lock);
            if (master_stopping) {
                if (wait_if_stopping) {
                    while (master_stopping) {
                        ++master_stop_waiters;
                        on_exit --master_stop_waiters;
                        @debug {
                            *code whook = test_master_waiter_registered_hook;
                            if (whook) {
                                whook();
                            }
                        }
                        master_stop_cond.wait(global_lock);
                    }
                    if (master_stop_err) {
                        throw master_stop_err.err, master_stop_err.desc, master_stop_err.arg;
                    }
                }
                return;
            }
            if (cmap || !master_path.val()) {
                return;
            }
            if (!master && !master_stop_err) {
                remove master_path;
                return;
            }
            # Covers both normal stop (master present) and recovery retry after prior unjoined failure
            master_stopping = True;
            master_listener_stop = True;
            m_sock = remove master;
            m_sem_w = sem_write;
            m_path = master_path;
            m_cnt = master_listener_cnt;
        }

        bool joined = False;
        *hash<ExceptionInfo> stop_ex;
        {
            # also when the thread is cancelled: every start of a child process waits for the stop to end
            on_exit defer_thread_cancel(sub () {
                AutoLock al(global_lock);
                if (joined) {
                    clearMasterStateLocked();
                } else {
                    # Unconfirmed join: keep master_path & master_listener_cnt for recovery;
                    # record explicit failure so waiters and starters NEVER see false completion.
                    master_stop_err = stop_ex ?? <ExceptionInfo>{
                        "err": "MASTER-STOP-ERROR",
                        "desc": "master listener thread did not complete join",
                    };
                }
                master_stopping = False;
                if (master_stop_waiters) {
                    master_stop_cond.broadcast();
                }
            });

            # Pre-join phase: any exception here is captured, NEVER skips mandatory wake + join
            try {
                @debug {
                    *code dhook = test_after_master_detach_hook;
                    if (dhook) {
                        dhook();
                    }
                    if (getenv("TS_PROXY_TEST_FORCE_MASTER_DETACH_ERROR").val()) {
                        throw "MASTER-DETACH-ERROR", "Forced error between detach and join";
                    }
                }
            } catch (hash<ExceptionInfo> ex) {
                stop_ex = ex;
            }

            # Mandatory wake + fallback shutdown (independent try/catch blocks, outside global_lock)
            if (m_sem_w) {
                try {
                    @debug {
                        if (getenv("TS_PROXY_TEST_FORCE_MASTER_WAKE_ERROR").val()) {
                            throw "FILE-WRITE-ERROR", "Forced wake write failure";
                        }
                    }
                    m_sem_w.write(".");
                } catch (hash<ExceptionInfo> ex) {
                    @debug {
                        TSAI::debug("stopUnusedMasterListener(): wake write error: %s", TSAI::getExceptionText(ex));
                    }
                }
            }
            if (m_sock) {
                try {
                    m_sock.shutdown();
                } catch (hash<ExceptionInfo> ex) {
                    @debug {
                        TSAI::debug("stopUnusedMasterListener(): master shutdown error: %s",
                            TSAI::getExceptionText(ex));
                    }
                }
            }

            # Mandatory join OUTSIDE global_lock
            try {
                @debug {
                    if (getenv("TS_PROXY_TEST_FORCE_MASTER_JOIN_ERROR").val()) {
                        throw "MASTER-JOIN-ERROR", "Forced error during master join";
                    }
                }
                if (m_cnt) {
                    m_cnt.waitForZero();
                }
                joined = True;
            } catch (hash<ExceptionInfo> ex) {
                if (!stop_ex) {
                    stop_ex = ex;
                }
            }

            # Post-join cleanup only after confirmed thread exit
            if (joined) {
                if (m_sock) {
                    try {
                        delete m_sock;
                    } catch () {
                    }
                }
                if (m_path.val()) {
                    TSAI::info("Shut down master listener on %y", m_path);
                    try {
                        unlink(m_path);
                    } catch (hash<ExceptionInfo> ex) {
                        if (!stop_ex) {
                            stop_ex = ex;
                        }
                    }
                }
            }
        }
        if (stop_ex) {
            throw stop_ex.err, stop_ex.desc, stop_ex.arg;
        }
    }

    #! Removes a destroyed proxy, and stops the master listener if no proxy remains
    static private:internal removeProxy(string uh) {
        {
            bool lck = !global_lock.lockOwner();
            if (lck) {
                global_lock.lock();
            }
            on_exit if (lck) {
                global_lock.unlock();
            }

            remove cmap{uh};
            remove qmap{uh};
        }
        # Stop master listener strictly outside global_lock (unless caller unexpectedly holds it)
        if (!global_lock.lockOwner()) {
            stopUnusedMasterListener();
        }
        @debug {
            # TEST: tells a test that the proxy has been removed (see test/ts-proxy-lifetime.qc)
            *code hook = test_remove_hook;
            if (hook) {
                hook(uh);
            }
        }
    }

    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the lock is that
        of every proxy of the process
    */
    static Mutex getGlobalLock() [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("get the lock of the TypeScript action proxies");
        return JavaScriptProgramProxy::global_lock;
    }

    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the lock is that
        of every proxy of the process
    */
    static init(Mutex m) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749): global_lock is immutable once initialized (module-v8#382)
        TsaiProcessState::checkHostScope("set the lock of the TypeScript action proxies");
    }

    #! Sets the time a new \c ts-proxy child process has to start
    /** A child process has started when it has connected to its parent; a child that has not started within this
        time is terminated, and starting it fails with \c CHILD-ERROR.  When the module is loaded, the timeout is
        taken from the \c QORE_TYPESCRIPT_PROXY_STARTUP_TIMEOUT_SECS environment variable (a number of seconds)
        if it is set, and is @ref DefaultStartupTimeout (60 seconds) otherwise.

        @param limit the startup timeout; must be at least one second

        @throw STARTUP-TIMEOUT-ERROR the timeout is less than one second

        @par Example:
        @code{.py}
# allow child processes two minutes to start on a heavily loaded host
JavaScriptProgramProxy::setStartupTimeout(2m);
        @endcode
    */
    static setStartupTimeout(date limit) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("set the startup timeout of the TypeScript action proxies");
        if (limit < 1s) {
            throw "STARTUP-TIMEOUT-ERROR", sprintf("the startup timeout must be at least one second; got %y", limit);
        }
        startup_timeout = limit;
    }

    #! Returns the time a new \c ts-proxy child process has to start
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the timeout is the
        host's configuration

        @see setStartupTimeout()
    */
    static date getStartupTimeout() [dom=PROCESS_CONTROL] {
        # the host's configuration (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("get the startup timeout of the TypeScript action proxies");
        return startup_timeout;
    }

    #! Sets the code that the removal of a proxy calls in debug mode with the key of the proxy (for tests)
    /** @param hook the code to call, or @ref nothing to remove it

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static setTestRemoveHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        test_remove_hook = hook;
    }

    #! Sets the code that the event listener calls in debug mode when the event function has ended in the child (for
    #! tests)
    /** The listener calls it before it calls the observers' terminated() (qoretechnologies/qore#7968)

        @param hook the code to call, or @ref nothing to remove it

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static setTestEventTerminatedHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        test_event_terminated_hook = hook;
    }

    #! Sets the code that the stop of an event listener calls in debug mode once it has told the listener to stop
    #! (for tests)
    /** The stop calls it before it waits for the listener to end (qoretechnologies/qore#7968)

        @param hook the code to call, or @ref nothing to remove it

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static setTestStopEventListenerHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        test_stop_event_listener_hook = hook;
    }

    #! Sets the code that a restart of the child process after the end of the event listener calls in debug mode (for
    #! tests)
    /** The listener starts a thread for the restart when it has ended without being stopped, as when the child process
        has ended (qoretechnologies/module-v8#309).  The hook is called with the stage as its first argument:
        - \c "start": by the listener, before it starts the thread
        - \c "run": by the thread, before it calls checkRestart()
        - \c "done": by the thread, with the result of checkRestart() as the second argument
        - \c "told": by the thread, before it ends, with @ref True if the observers were told that the event source
          has ended

        @param hook the code to call, or @ref nothing to remove it

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static setTestRestartThreadHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        test_restart_thread_hook = hook;
    }

    #! Sets the code that the event listener calls in debug mode when it ends (for tests)
    /** The hook is called with the stage as its first argument (qoretechnologies/module-v8#309):
        - \c "check": before the listener decides whether to restart the child process
        - \c "decided": after it, with @ref True as the second argument if it starts a restart

        @param hook the code to call, or @ref nothing to remove it

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static setTestListenerEndHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        test_listener_end_hook = hook;
    }

    #! Sets the code that the destructor calls in debug mode once it has marked the object as closing (for tests)
    /** From then on, the event listener starts no restart of the child process, and checkRestart() restarts nothing
        (qoretechnologies/module-v8#309)

        @param hook the code to call, or @ref nothing to remove it

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static setTestClosingHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        test_closing_hook = hook;
    }

    #! Sets the code that the release of an event source calls in debug mode while it has released the global lock
    #! (for tests)
    /** The release of the last observer of an event source releases the lock while it stops the event listener and
        releases the event function in the child process (qoretechnologies/module-v8#310); the hook is called before
        that, without the lock

        @param hook the code to call, or @ref nothing to remove it

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static setTestReleaseUnlockedHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        test_release_unlocked_hook = hook;
    }

    #! Sets the code that the start of a child process calls in debug mode (for tests)
    /** The hook is called without a lock, unless noted, with the stage and the PID of the child process:
        - \c "restart": before a restart, with the PID of the previous child process
        - \c "created": when the process exists
        - \c "started": when its start message has been received
        - \c "wait": by a command that waits for the restart of another thread, with the proxy's lock held

        @param hook the code to call, or @ref nothing to remove it

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static setTestChildStartHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        test_child_start_hook = hook;
    }

    #! Sets the code that terminateAndWait() calls in debug mode between terminate() and wait() (for tests)
    /** @param hook the code to call with the pinned Process handle, or @ref nothing to remove it

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static setTestAfterTerminateHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        test_after_terminate_hook = hook;
    }

    static setTestBeforeInstallListenerHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        test_before_install_listener_hook = hook;
    }

    static setTestBeforePublishHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        test_before_publish_hook = hook;
    }

    static setTestAfterMasterDetachHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        test_after_master_detach_hook = hook;
    }

    static setTestMasterBeforeCntDecHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        test_master_before_cnt_dec_hook = hook;
    }

    static setTestMasterWaiterRegisteredHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        test_master_waiter_registered_hook = hook;
    }

    static setTestStopChildHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        test_stop_child_hook = hook;
    }

    static setTestBeforeStopEventListenerForGenHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        test_before_stop_event_listener_for_gen_hook = hook;
    }

    static setTestProxyDestructorHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        test_proxy_destructor_hook = hook;
    }

    #! Pushes a message directly into this proxy's startup command queue (debug tests only)
    testPushCmdq(hash<auto> msg) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a test hook of the TypeScript action proxies");
        @debug {
            cmdq.push(msg);
        }
    }

    #! Returns the current master_path (debug tests only)
    static *string testGetMasterPath() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("read the master listener state of the TypeScript action proxies");
        AutoLock al(global_lock);
        return master_path;
    }

    #! Returns current event listener count (debug tests only)
    int testGetEventListenerCount() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("read the event listener state of the TypeScript action proxies");
        return es_cnt.getCount();
    }

    #! Returns the number of the event source (debug tests only; returns NOTHING without debugging)
    *int testGetEventNumber() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("read the event listener state of the TypeScript action proxies");
        @debug {
            return event.no;
        }
        return NOTHING;
    }

    #! Returns the event listener Counter handle (debug tests only; returns NOTHING without debugging)
    *Counter testGetEventListenerCounter() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("read the event listener state of the TypeScript action proxies");
        @debug {
            return es_cnt;
        }
    }

    #! Logs the output of the given process as that of a child process (debug tests only)
    testLogChildOutput(*Process target, *bool always_output) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a test hook of the TypeScript action proxies");
        @debug {
            logChildOutput(always_output, target);
        }
    }

    #! Pins and kills the current child process via killChild() (debug tests only)
    testKillCurrentChild() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a test hook of the TypeScript action proxies");
        @debug {
            *Process target;
            {
                AutoLock al(m);
                target = active_gen ? active_gen.proc : proc;
            }
            if (target) {
                killChild(target);
            }
        }
    }

    #! Sets the hook called in masterListenerThread() right before handed_off = True / q.push(CC_OK) (debug tests only)
    static setTestMasterHoldCcOkHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        @debug {
            test_master_hold_cc_ok_hook = hook;
        }
    }

    #! Sets the hook called in shutdown() under global_lock right before shutdown_done_cond.wait() (debug tests only)
    static setTestShutdownWaiterRegisteredHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        @debug {
            test_shutdown_waiter_registered_hook = hook;
        }
    }

    #! Sets the hook called in shutdown() under global_lock right after shutdown_done_cond.wait() returns (debug tests only)
    static setTestShutdownWaiterResumedHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        @debug {
            test_shutdown_waiter_resumed_hook = hook;
        }
    }

    #! Sets the hook called in startChildProcess() after registering on_exit cleanup and before child.running() (debug tests only)
    static setTestChildSpawnedHook(*code hook, bool with_queue = False) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        @debug {
            test_child_spawned_hook = hook;
            test_child_spawned_hook_with_queue = hook ? with_queue : False;
        }
    }

    #! Sets the hook called in terminateAndWait() after target.wait() completes (debug tests only)
    static setTestPostWaitHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action proxies");
        @debug {
            test_post_wait_hook = hook;
        }
    }

    #! Returns @ref True if the module's test hooks are active: the module is compiled with debugging enabled (for tests)
    /** A test of the hooks skips otherwise, also when the module is loaded from a binary module compiled without it

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static bool testHooksActive() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("check the test hooks of the TypeScript action proxies");
        bool rv = False;
        @debug {
            rv = True;
        }
        return rv;
    }

    #! Returns the TID of the master listener thread (for tests)
    /** @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static int getTestMasterListenerTid() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("get the master listener of the TypeScript action proxies");
        return master_listener_tid;
    }

    #! Returns @ref True if the master listener thread has stopped within the given time (for tests)
    /** @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static bool testWaitMasterListenerStopped(timeout limit) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("wait for the master listener of the TypeScript action proxies");
        return !master_listener_cnt.waitForZero(limit);
    }

    #! Adds the object to the event proxy map and connects to the master listener as the child of an event source
    #! does (for tests)
    /** @return the socket of the event connection, on which the caller sends its \c CC_EVENT_START message

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    private Socket testConnectEventProxy() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("register a TypeScript action proxy for events");
        emap{self.uniqueHash()} = self;
        Socket sock();
        sock.connectUNIX(master_path);
        return sock;
    }

    #! Removes the object from the event proxy map (for tests)
    /** @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    private testDisconnectEventProxy() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("deregister a TypeScript action proxy for events");
        remove emap{self.uniqueHash()};
    }

    #! Destroys every proxy of the process and stops the master listener
    /** This stops the \c ts-proxy child processes of the proxies; a proxy used afterwards raises
        \c OBJECT-ALREADY-DELETED.  A proxy is also destroyed when its last reference is released, and the last one
        stops the master listener, so calling this is only needed to stop proxies that are still referenced, such as
        those with a registered event source.

        In a child process created with \c fork(), this abandons the proxies and the master listener of the parent
        and stops nothing of the parent.
    */
    static shutdown() [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("shut down the TypeScript action proxies");
        if (master_pid && master_pid != getpid()) {
            # the lock is not acquired in a child process created with fork(): a thread of the parent could have
            # held it when the process was copied
            abandonInheritedMaster();
            return;
        }
        # not ended in the middle when the thread is cancelled
        defer_thread_cancel(\JavaScriptProgramProxy::shutdownAll());
    }

    #! Destroys every proxy of this process and stops the master listener; see shutdown()
    private:internal static shutdownAll() {
        *hash<ExceptionInfo> first_err;
        int total_drained = 0;
        {
            {
                AutoLock al(global_lock);
                shutting_down = True;
                ++shutdown_depth;
            }
            on_exit {
                AutoLock al(global_lock);
                if (--shutdown_depth == 0) {
                    shutting_down = False;
                }
            }

            while (True) {
                list<JavaScriptProgramProxy> batch = ();
                {
                    AutoLock al(global_lock);
                    foreach string uh in (keys cmap) {
                        *JavaScriptProgramProxy proxy;
                        try {
                            proxy = cmap{uh};
                        } catch (hash<ExceptionInfo> ex) {
                            # weak reference already destroyed on another thread
                        }
                        remove cmap{uh};
                        remove qmap{uh};
                        if (proxy) {
                            batch += proxy;
                        }
                    }
                    if (batch) {
                        active_shutdown_deletes += batch.size();
                        total_drained += batch.size();
                    } else if (active_shutdown_deletes > 0) {
                        ++shutdown_done_waiters;
                        {
                            on_exit --shutdown_done_waiters;
                            @debug {
                                *code swhook = test_shutdown_waiter_registered_hook;
                                if (swhook) {
                                    swhook();
                                }
                            }
                            shutdown_done_cond.wait(global_lock);
                            @debug {
                                *code srhook = test_shutdown_waiter_resumed_hook;
                                if (srhook) {
                                    srhook(active_shutdown_deletes, cmap.size());
                                }
                            }
                        }
                        continue;
                    } else if (!cmap) {
                        break;
                    }
                }
                foreach JavaScriptProgramProxy proxy in (batch) {
                    on_exit {
                        AutoLock al(global_lock);
                        if (--active_shutdown_deletes == 0 && shutdown_done_waiters) {
                            shutdown_done_cond.broadcast();
                        }
                    }
                    try {
                        delete proxy;
                    } catch (hash<ExceptionInfo> ex) {
                        # the proxy's destructor is running in another thread, which completes it
                        if (ex.err != "DOUBLE-DELETE-EXCEPTION" && !first_err) {
                            first_err = ex;
                        }
                    }
                }
            }
            TSAI::info("Shut down %d client%s", total_drained, total_drained == 1 ? "" : "s");
            try {
                stopUnusedMasterListener(True);
            } catch (hash<ExceptionInfo> ex) {
                if (!first_err) {
                    first_err = ex;
                }
            }
            try {
                reapUnreapedProcs();
            } catch (hash<ExceptionInfo> ex) {
                if (!first_err) {
                    first_err = ex;
                }
            }
        }
        if (first_err) {
            throw first_err.err, first_err.desc, first_err.arg;
        }
    }

    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the proxies run
        the calls of trusted code in a child process with the host's catalogues
    */
    bool supportsEvent(string key) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action program proxy");
        return event && event.key == key && !event.ended;
    }

    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the proxies run
        the calls of trusted code in a child process with the host's catalogues
    */
    *hash<auto> searchRecords(string app, string id, string conn_name, hash<auto> conn_opts, int block_size,
            *hash<DataProviderExpression> where_cond, hash<auto> search_options, *hash<DataContextInfo> options,
            *date call_limit, *reference<*int> repeated) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action program proxy");
        ASSERT(!event && !search_id);
        search_id = id;
        search_limit = call_limit;
        on_error remove search_id;
        info("Setting up search for PID %d @%s: %y", proc.id(), app, id);
        date limit = getSearchLimit();
        *hash<auto> reply;
        *hash<auto> rv = sendCommandArgs(limit, PC_SEARCH_RECORDS, (app, conn_name, conn_opts, block_size,
            where_cond ? Serializable::serialize(where_cond) : NOTHING, search_options),
            # the child calls the app's search function and reads the first block: each has the limit
            limit + limit + DefaultRequestTimeout, NOTHING, NOTHING, NOTHING, NOTHING, NOTHING, NOTHING, \reply);
        # the number of records of a short page given again that ended the search (qoretechnologies/qore#10000)
        repeated = reply.repeated;
        if (!rv.firstValue().lsize()) {
            remove search_id;
            info("Search @%s: %y complete -> %y", app, id, TypeScriptProxy::valueNames(rv));
        } else {
            # also when the command started a new child, which ended the search of the previous one: the first block
            # is the answer of the child that runs now, which has the search
            search_id = id;
            info("Search @%s: %y started -> %y", app, id, TypeScriptProxy::valueNames(rv));
        }
        return rv;
    }

    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the proxies run
        the calls of trusted code in a child process with the host's catalogues
    */
    releaseSearch(string id) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action program proxy");
        ASSERT(!event);
        if (search_id) {
            ASSERT(search_id == id);
            info("Releasing search for PID %d: %y", proc.id(), id);
            # a search that is not released in the child ends with it: the proxy is used for others
            on_error if (search_id) {
                endUnansweredChild(PC_RELEASE_SEARCH, proc, s);
            }
            sendCommandArgs(NOTHING, PC_RELEASE_SEARCH, NOTHING, NOTHING, True, RF_NO_EVENT | RF_NO_RESTART);
            info("Search %y released", id);
            remove search_id;
        } else {
            info("Search %y already released", id);
        }
    }

    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the proxies run
        the calls of trusted code in a child process with the host's catalogues
    */
    *hash<auto> getRecords(string id, *reference<*int> repeated) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action program proxy");
        if (search_id != id) {
            throwInterrupted(id);
        }
        auto rv;
        try {
            date limit = getSearchLimit();
            *hash<auto> reply;
            rv = sendCommandArgs(limit, PC_GET_RECORDS, NOTHING, limit + DefaultRequestTimeout, NOTHING, NOTHING,
                NOTHING, NOTHING, NOTHING, NOTHING, \reply);
            # the number of records of a short page given again that ended the search (qoretechnologies/qore#10000)
            repeated = reply.repeated;
        } catch (hash<ExceptionInfo> ex) {
            # the search has ended with its child, and the new child, which got the command, does not have it
            if (ex.err == "NO-ACTIVE-SEARCH") {
                throwInterrupted(id);
            }
            rethrow;
        }
        if (!rv.firstValue().lsize()) {
            info("Search %y complete -> %y", id, TypeScriptProxy::valueNames(rv));
            remove search_id;
        } else {
            info("Search %y continuing -> %y", id, TypeScriptProxy::valueNames(rv));
        }
        return rv;
    }

    #! Returns the time limit that the child applies to each block of the search
    /** As with a call, the child reports a block that exceeds it, so the parent waits longer; see getAsyncValue()
    */
    private:internal date getSearchLimit() {
        return search_limit ?? TsaiProcessState::Internal.getCallTimeout();
    }

    #! Raises the error of a search whose child process has ended between two blocks
    static private:internal throwInterrupted(string id) {
        throw "SEARCH-ERROR", sprintf("Search %y was interrupted due to a proxy restart", id);
    }

    #! Sets up the event source of the proxy and starts its event function in the child process
    /** Called without the global lock held, as it waits for the child process; the event source is registered with
        the lock held, which addEventSourceLocked() and releaseEventSourceLocked() hold when they change it
        (qoretechnologies/module-v8#310)

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the proxies run
        the calls of trusted code in a child process with the host's catalogues
    */
    setupEventSource(TypeScriptActionEventDataProvider observable, string app, string action, string key,
            *hash<DataContextInfo> options, *TypeScriptEventCheckpointCommit commit) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action program proxy");
        ASSERT(!event && !search_id);
        string ekey = observable.uniqueHash();
        int event_no;
        hash<EventSourceInfo> source;
        {
            global_lock.lock();
            on_exit global_lock.unlock();

            event_no = ++event_count;
            source = <EventSourceInfo>{
                "key": key,
                "app": app,
                "action": action,
                "options": options,
                "omap": {
                    ekey: observable,
                },
                "no": event_no,
            };
            event = source;
            # the commit object with which the event listener stores the observer's checkpoints
            # (qoretechnologies/qore#7940)
            if (commit) {
                event_commits{ekey} = commit;
            }

            # the proxy is kept while it has an event source; the master listener starts its event listener
            emap{self.uniqueHash()} = self;
        }
        # the child process that got the setup command last
        *Process target = proc;
        on_error removeEventSource(ekey, event_no, target);
        # one limit for all children that are started for the setup
        RetryCounter rc();
        while (True) {
            setupEventSourceIntern(source, RF_NO_EVENT | RF_REPEAT, \target, rc);
            bool ready;
            {
                # the event function runs in the child now
                on_error endEventSetupChild(target);
                ready = defer_thread_cancel(\markEventReady(), event_no, target);
            }
            if (ready) {
                break;
            }
            # the event connection of the child ended before the setup was complete: the next child gets the setup
            endEventSetupChild(target);
            if (!rc.canRestart()) {
                throw "CMD-ERROR", sprintf("the child process ended each time when it had set up the event source %y",
                    key);
            }
        }
    }

    #! Completes the setup of an event source: from now on a restart of the child sets it up again
    /** Decided under the global lock, as is the decision of the restart thread (canRestartEvent()): either that thread
        finds the event source ready, or the setup finds here that the event connection of the child has ended

        @param event_no the number of the event source
        @param child the child process that has set up the event source

        @return False if the event connection of the child has ended: the setup must be made again

        @throw EVENT-ERROR the event source has been released
    */
    private:internal bool markEventReady(int event_no, Process child) {
        AutoLock al(global_lock);
        if (!event || event.no != event_no) {
            throw "EVENT-ERROR", "the event source was released while it was set up";
        }
        # only the end of this child counts: another child of the setup can be noted before or after it
        if (event.lost_children{child.uniqueHash()}) {
            return False;
        }
        event.ready = True;
        remove event.lost_children;
        return True;
    }

    #! Returns True if a restart thread must set up the event source with the given number again
    /** An event source whose setup is not complete is left to the thread of the setup, which is told that the child has
        gone; see markEventReady()

        @param event_no the number of the event source
        @param child the child process whose event connection has ended
    */
    private:internal bool canRestartEvent(int event_no, *Process child) {
        AutoLock al(global_lock);
        if (!event || event.no != event_no || event.ended) {
            return False;
        }
        if (!event.ready) {
            if (child) {
                event.lost_children{child.uniqueHash()} = child;
            }
            return False;
        }
        return True;
    }

    #! Sets up an event source in the child process
    /** @param current_event the event source
        @param restart_flags the restart flags of the command
        @param target assigned the child process that gets the command; not given by a restart
        @param rc the count of the children that are started for the command
    */
    private:internal setupEventSourceIntern(hash<EventSourceInfo> current_event, int restart_flags,
            *reference<*Process> target, *RetryCounter rc) {
        info("Setting up event source for PID %d @%s/%s %y", proc.id(), current_event.app, current_event.action,
            current_event.key);
        # take the checkpoint state from an observer rather than from the value captured at registration, so a
        # restarted child resumes from the position the previous child reached rather than replaying from startup
        auto checkpoint_state = current_event.omap.firstValue().getCheckpointState();
        auto no = sendCommandArgs(NOTHING, PC_SETUP_EVENT,
            (current_event.app, current_event.action, current_event.key, current_event.options, checkpoint_state,
            current_event.no), NOTHING, True, restart_flags, NOTHING, \target, NOTHING, NOTHING, NOTHING, rc);
        # the child runs the event function from its reply on; a restart gives no target, as it ends its child itself
        on_error if (target) {
            endEventSetupChild(target);
        }
        # no event of a child that does not know the number would arrive
        if (no !== current_event.no) {
            throw "CMD-ERROR", sprintf("the child process did not confirm the number of the event source %y; "
                "ts-proxy and the TypeScriptActionInterface module must have the same version", current_event.key);
        }
        info("Event source for @%s/%s %y ready", current_event.app, current_event.action, current_event.key);
    }

    #! Ends the child process whose event source is not used, as its setup failed after the reply of the child
    /** The child would refuse the next event source of the proxy, as it still runs this one.  The listener is told
        first, so that it does not start the child again, and no event connection of this child is accepted any more.
        Runs to its end also when the thread is cancelled, and raises no exception, as the error of the setup counts
    */
    private:internal endEventSetupChild(Process target) {
        defer_thread_cancel(sub () {
            try {
                invalidateChannelForProc(target);
                if (*int gen_id = getGenIdForProc(target)) {
                    stopEventListenerForGen(gen_id, True);
                }
                terminateAndWait(target);
                error("The setup of the event source failed after its reply; child process PID %d has been ended",
                    target.id());
            } catch (hash<ExceptionInfo> ex) {
                try {
                    error("Error ending the child process after the setup of its event source: %s",
                        TSAI::getErrorLine(ex));
                } catch () {
                    # the logger fails
                }
            }
        });
    }

    #! Leaf helper: safe to call without holding @ref m
    private:internal bool isEsClosing() {
        AutoLock al(es_ctl_m);
        return es_closing;
    }

    #! Atomic generation commit under @ref m (rank 2): serialized with destructor()'s closing = True
    private:internal *hash<ChildGeneration> publishGeneration(Process child, Socket sock) {
        AutoLock al(m);
        if (closing) {
            return NOTHING;
        }
        hash<ChildGeneration> gen = <ChildGeneration>{
            "id": ++next_gen_id,
            "proc": child,
            "sock": sock,
            "closed": False,
        };
        active_gen = gen;
        proc = child;
        s = sock;
        return gen;
    }

    #! Generation-exact invalidation: detach socket under @ref m, close socket OUTSIDE @ref m
    private:internal invalidateGeneration(hash<ChildGeneration> gen) {
        *Socket to_close;
        {
            AutoLock al(m);
            if (active_gen && active_gen.id == gen.id) {
                active_gen.closed = True;
                to_close = remove active_gen.sock;
            }
        }
        *Socket s_close = to_close ?? gen.sock;
        if (s_close) {
            try {
                s_close.close();
            } catch (hash<ExceptionInfo> ex) {
                @debug {
                    debug("Error closing command socket for PID %d: %s", gen.proc.id(), TSAI::getExceptionText(ex));
                }
            }
        }
    }

    #! Returns the control of the running event listener thread, if any
    private:internal *EventListenerControl getEventListenerControl() {
        AutoLock al(es_ctl_m);
        return es_ctl;
    }

    #! Generation-exact detach under leaf @ref es_ctl_m; marks ctl.exit = True BEFORE unlock; signals/joins OUTSIDE locks
    /** @param gen_id the generation whose listener is told to stop; any generation if not given
        @param no_wait return without waiting for the listener to end
    */
    private:internal stopEventListenerForGen(*int gen_id, *bool no_wait) {
        *EventListenerControl ctl;
        {
            AutoLock al(es_ctl_m);
            if (!es_ctl || (exists gen_id && es_ctl.gen_id != gen_id)) {
                return;
            }
            # prevents exiting thread from requesting restart (P1076-1105)
            es_ctl.exit = True;
            ctl = remove es_ctl;
        }
        ctl.stop();
        @debug {
            # TEST: tells a test that the listener has been told to stop (see test/ts-event-checkpoint-proxy.qtest)
            *code hook = test_stop_event_listener_hook;
            if (hook) {
                hook();
            }
        }
        if (no_wait) {
            return;
        }
        # joins ONLY this listener, never shared es_cnt
        ctl.done.waitForZero();
        TSAI::info("Shut down event listener for PID %d", ctl.child_pid);
    }

    #! Stops the event listener thread, if any, and waits for it to end
    private:internal stopEventListener() {
        stopEventListenerForGen(NOTHING);
        es_cnt.waitForZero();
    }

    #! Starts the event listener for the event connection of the child process; called by the master listener
    /** The connection can be handled after its event source has been released, when the proxy already has another one
        with the same child process: only a connection with the number of the present event source is accepted.

        @param event_socket the event connection
        @param v the first message of the connection, with the PID of the child (\c pid) and the number of the event
        source (\c no), which the child got with the setup command

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the proxies run
        the calls of trusted code in a child process with the host's catalogues
    */
    startEventListener(Socket event_socket, hash<auto> v) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action program proxy");
        # Phase 1: Validate identity, pin target_gen_id, and detach ONLY the observed prior ctl
        #          in one strict m (2) -> es_lock (3) -> es_ctl_m (4) critical section.
        bool reject = False;
        *int target_gen_id;
        *EventListenerControl prior_ctl;
        {
            AutoLock al_m(m);
            AutoLock al_es(es_lock);
            AutoLock al_ctl(es_ctl_m);
            if (closing || es_closed || !active_gen || active_gen.closed
                    || v.pid.typeCode() != NT_INT || active_gen.proc.id() != v.pid || event.no !== v.no) {
                reject = True;
            } else {
                target_gen_id = active_gen.id;
                if (es_ctl) {
                    es_ctl.exit = True;
                    prior_ctl = remove es_ctl;
                }
            }
        }
        if (reject) {
            info("Ignoring stale or unattested event connection (pid=%y, event source %y)", v.pid, v.no);
            try {
                event_socket.close();
            } catch () {
            }
            return;
        }

        # Phase 2: Signal & join ONLY the observed prior_ctl OUTSIDE all locks
        if (prior_ctl) {
            prior_ctl.stop();
            @debug {
                *code hook = test_stop_event_listener_hook;
                if (hook) {
                    hook();
                }
            }
            prior_ctl.done.waitForZero();
        }

        @debug {
            *code bhook = test_before_install_listener_hook;
            if (bhook) {
                bhook(v.pid, target_gen_id);
            }
        }

        # Phase 3: Revalidate pinned target_gen_id + install atomically under m -> es_lock -> es_ctl_m
        *hash<ExceptionInfo> spawn_ex;
        {
            AutoLock al_m(m);
            AutoLock al_es(es_lock);
            AutoLock al_ctl(es_ctl_m);
            # read once, as it can be released at any time
            *hash<EventSourceInfo> current_event = event;
            if (closing || es_closed || !active_gen || active_gen.closed
                    || active_gen.id != target_gen_id || active_gen.proc.id() != v.pid || es_ctl
                    || current_event.no !== v.no) {
                reject = True;
            } else {
                EventListenerControl ctl(target_gen_id, v.pid);
                es_cnt.inc();
                es_ctl = ctl;
                try {
                    @debug {
                        if (getenv("TS_PROXY_TEST_FORCE_LISTENER_SPAWN_ERROR").val()) {
                            throw "THREAD-CREATION-FAILURE", "Forced listener spawn failure";
                        }
                    }
                    # the event source for which the child made this connection, as the numbers are equal
                    ctl.tid = background eventListenerThread(event_socket, ctl, current_event, active_gen.proc);
                } catch (hash<ExceptionInfo> ex) {
                    if (es_ctl == ctl) {
                        remove es_ctl;
                    }
                    ctl.done.dec();
                    es_cnt.dec();
                    reject = True;
                    spawn_ex = ex;
                }
            }
        }

        # Phase 4: Close rejected/failed socket OUTSIDE all locks
        if (reject) {
            try {
                event_socket.close();
            } catch () {
            }
            if (spawn_ex) {
                throw spawn_ex.err, spawn_ex.desc, spawn_ex.arg;
            }
            info("Ignoring event connection that is stale by now (pid=%y, event source %y)", v.pid, v.no);
        }
    }

    /** @param event_socket the event connection of the child
        @param ctl the control of the thread
        @param current_event the event source for which the child made the connection; only its observers get the
        messages of the child, as the proxy can have been given to another provider while messages were still to be read
        @param child the child process that made the connection; the proxy can have another one when the thread starts
    */
    private:internal eventListenerThread(Socket event_socket, EventListenerControl ctl,
            *hash<EventSourceInfo> current_event, Process child) {
        hash<auto> einfo;
        on_exit {
            # not ended by a cancellation of this thread: a release of the event waits for the thread to end
            defer_thread_cancel(sub () {
                # only its own control: a listener started after this one has its own
                AutoLock al(es_ctl_m);
                if (es_ctl == ctl) {
                    remove es_ctl;
                }
            });

            ctl.done.dec();
            es_cnt.dec();
            if (einfo) {
                info("Stopped event thread for PID %d for @%s/%s %y", ctl.child_pid, einfo.app, einfo.action, einfo.key);
            } else {
                info("Stopped event thread for PID %d", ctl.child_pid);
            }
        }

        if (!current_event) {
            if (ctl.exit) {
                # event already released
                info("Cannot start event listener thread: no event source registered");
            } else {
                error("Failed to start event listener thread: no event source registered");
            }
            return;
        }
        @debug {
            # TEST: the listener holds after it has read the event until a byte is read from the FIFO that the hook
            # names, and reports it in the FIFO named by TS_PROXY_TEST_LISTENER_READY, so that a test can release
            # the event meanwhile
            if ((*string hold = getenv("TS_PROXY_TEST_LISTENER_HOLD")).val()) {
                if ((*string ready = getenv("TS_PROXY_TEST_LISTENER_READY")).val()) {
                    File f();
                    f.open2(ready, O_WRONLY);
                    f.write("1");
                }
                ReadOnlyFile release(hold);
                release.read(1);
            }
        }
        info("Started event thread for PID %d for @%s/%s %y", proc.id(), current_event.app, current_event.action,
            current_event.key);
        einfo = current_event{"app", "action", "key"};
        int einfo_no = current_event.no;

        # the child of this listener, when it has closed the event socket: it ends then
        *Process ended;

        on_error error("Error in event listener thread for PID %d: %s", proc.id(), TSAI::getExceptionText($1));
        softlist<hash<SocketPollInfo>> poll_list = (ctl.info, <SocketPollInfo>{
            "events": SOCK_POLLIN,
            "socket": event_socket,
        });
        while (True) {
            int i;
            try {
                # setup polling
                Socket::poll(poll_list, -1);
                if (ctl.exit) {
                    break;
                }
                if (!event_socket.isOpen()) {
                    error("The event socket for PID %d is closed; terminating", proc.id());
                    ended = child;
                    break;
                }

                # first read message size
                i = event_socket.recvi8(5s);
                if (!i) {
                    continue;
                }
            } catch (hash<ExceptionInfo> ex) {
                logChildOutput();
                if (ex.err == "SOCKET-TIMEOUT") {
                    continue;
                }
                if (isSocketClosedError(ex)) {
                    error("The event socket for PID %d is closed; terminating", proc.id());
                    ended = child;
                    break;
                }
                error("Error in listener thread: %s; continuing to listen for events", TSAI::getExceptionText(ex));
                continue;
            }
            auto v;
            try {
                string yaml = event_socket.recv(i, DefaultIoTimeout);
                if (!yaml.val()) {
                    throw "CMD-ERROR", sprintf("Missing response payload of size %d", i);
                }
                v = parse_yaml(yaml);
                if (v.typeCode() != NT_HASH) {
                    throw "CMD-ERROR", sprintf("Expecting type \"hash\"; got %y", v.fullType());
                }
                if (v.cmd.typeCode() != NT_STRING) {
                    throw "CMD-ERROR", sprintf("Expecting \"cmd\" as a string; got %y", v.cmd.fullType());
                }
            } catch (hash<ExceptionInfo> ex) {
                logChildOutput();
                if (isSocketClosedError(ex)) {
                    error("Error in event listener thread: %s; terminating", TSAI::getExceptionText(ex));
                    ended = child;
                    break;
                }
                error("Error in listener thread: %s; continuing to listen for events", TSAI::getExceptionText(ex));
                continue;
            }
            debug("Got event message: %y", TypeScriptProxy::valueNames(v));

            if (v.cmd == CC_EVENT) {
                *hash<string, TypeScriptActionEventDataProvider> observers = getEventObservers(einfo_no);
                if (!observers) {
                    error("No observers for event for key %y; ignoring", v.key);
                }
                foreach hash<auto> obs in (observers.pairIterator()) {
                    try {
                        info("Calling notify() for %y: %y", obs.key, TypeScriptProxy::valueNames(v.event));
                        obs.value.notify(v.event);
                        info("notify() done for %y", obs.key);
                    } catch (hash<ExceptionInfo> ex) {
                        error("Error notifying observer %y for key %y: %s", obs.key, v.key, TSAI::getExceptionText(ex));
                    }
                }
                continue;
            }
            if (v.cmd == PollStateCommand) {
                # Once per event source, even when several observers share it
                if (v.state.typeCode() == NT_INT) {
                    try {
                        TSAI::reportPoll(current_event.app, current_event.action, v.state);
                    } catch () {
                        # A failing logger must not interrupt the delivery of events and checkpoints
                    }
                }
                continue;
            }
            if (v.cmd == CC_EVENT_CHECKPOINT) {
                *hash<string, TypeScriptActionEventDataProvider> observers = getEventObservers(einfo_no);
                if (!observers) {
                    error("No observers for event checkpoint for key %y; ignoring", v.key);
                    continue;
                }
                foreach hash<auto> obs in (observers.pairIterator()) {
                    try {
                        *TypeScriptEventCheckpointCommit commit = event_commits{obs.key};
                        # read before the number: the commit objects of a new event source are set after its number
                        if (!getEventObservers(einfo_no)) {
                            break;
                        }
                        if (!commit) {
                            error("No checkpoint commit object for observer %y for key %y; ignoring the checkpoint",
                                obs.key, v.key);
                            continue;
                        }
                        commit.commit(v.state);
                    } catch (hash<ExceptionInfo> ex) {
                        # the item covered by this checkpoint has already been delivered, so a failed write costs
                        # re-delivery on the next start, never a lost event
                        error("Error storing event checkpoint for observer %y for key %y: %s", obs.key, v.key,
                            TSAI::getExceptionText(ex));
                    }
                }
                continue;
            }
            if (v.cmd == CC_EVENT_TERMINATED) {
                @debug {
                    # TEST: holds the listener before it tells the observers (see test/ts-event-checkpoint-proxy.qtest)
                    *code hook = test_event_terminated_hook;
                    if (hook) {
                        hook();
                    }
                }
                *hash<string, TypeScriptActionEventDataProvider> observers = endEventSource(einfo_no);
                if (!observers) {
                    error("No observers for event for key %y; ignoring", v.key);
                }
                foreach hash<auto> obs in (observers.pairIterator()) {
                    try {
                        obs.value.terminated(self);
                    } catch (hash<ExceptionInfo> ex) {
                        error("Error notifying observer %y of terminated event thread for key %y: %s", obs.key, v.key,
                            TSAI::getExceptionText(ex));
                    }
                }
                break;
            }
            error("Unknown command received on event listener: %y; ignoring", v.cmd);
        }
        # a listener that was not stopped ended because the child process ended or closed the event socket: the
        # child is restarted in a thread of its own, unless the object is being destroyed, whose destructor stopped
        # the child (qoretechnologies/module-v8#309)
        @debug {
            # TEST: holds the listener before it decides (see test/ts-proxy-event-races.qtest)
            *code hook = test_listener_end_hook;
            if (hook) {
                hook("check");
            }
        }
        bool restart = False;
        bool is_closing = False;
        {
            # es_closing is read and the restart counted under leaf es_ctl_m
            AutoLock al(es_ctl_m);
            if (!ctl.exit) {
                if (es_closing) {
                    is_closing = True;
                } else {
                    # the destructor waits for the restart thread
                    restart_cnt.inc();
                    restart = True;
                }
            }
        }
        if (is_closing) {
            info("Event listener thread terminated while the proxy is being destroyed; not restarting");
        }
        # the count is released by startRestartThread(), or here on every other path, or the destructor would wait for it
        # forever
        bool started = False;
        on_exit if (restart && !started) {
            restart_cnt.dec();
        }
        @debug {
            # TEST: tells a test the decision of the listener (see test/ts-proxy-event-races.qtest)
            *code hook = test_listener_end_hook;
            if (hook) {
                hook("decided", restart);
            }
        }
        if (restart) {
            info("Event listener thread terminated prematurely");
            started = True;
            startRestartThread(einfo_no, ended);
        }
    }

    #! Starts a thread that restarts the child process after the event listener has ended prematurely
    /** The restart sets up the event source again.  When it fails, it is tried again, at most
        RetryCounter::MaxRestarts times in all; then terminated() is called on the observers, as when the event
        function ends by itself.

        Called with the count of the thread in @ref restart_cnt, which is released when the thread ends, or here if it is
        not started; raises no exception

        The thread does nothing more when the event source has been released: its proxy can be in use for something
        else then, with the same child process.

        @param event_no the number of the event source of the listener
        @param ended the child process that has closed its event socket, if that ended the listener; the end of the
        socket is seen before the child has been reaped, so its end is waited for before the restart is decided
        @param failed if True, the setup of the event source has failed on \a ended, which is ended without a wait
    */
    private:internal startRestartThread(int event_no, *Process ended, *bool failed) {
        try {
            @debug {
                # TEST: tells a test that a restart thread is started (see test/ts-proxy-event-races.qtest)
                *code hook = test_restart_thread_hook;
                if (hook) {
                    hook("start");
                }
            }
            background sub () {
                # the observers of an event source whose child process cannot be started again
                *hash<string, TypeScriptActionEventDataProvider> lost;
                # called when the count has been released: an observer takes locks that a thread that destroys the
                # object, and waits for the count, can hold
                on_exit tellTerminated(lost);
                # released before the closure releases the object, whose destructor waits for it
                on_exit restart_cnt.dec();
                try {
                    @debug {
                        # TEST: holds the restart thread before it restarts (see test/ts-proxy-event-races.qtest)
                        *code hook = test_restart_thread_hook;
                        if (hook) {
                            hook("run");
                        }
                    }
                    if (ended && ended.running() && (failed || !waitForChildEnd(ended))) {
                        endEventChild(ended, event_no);
                    }
                    *bool restarted;
                    for (int i = 1; canRestartEvent(event_no, ended); ++i) {
                        restarted = checkRestart();
                        # when the restart failed, or that of another thread that this one waited for, the child has
                        # been ended and its command socket is closed
                        *Socket sock = s;
                        # the child of this listener can also be the one that another thread has just started
                        if (restarted !== False && sock && sock.isOpen() && (!ended || proc != ended)) {
                            break;
                        }
                        restarted = False;
                        if (isEsClosing() || !isEventRegistered(event_no)) {
                            break;
                        }
                        if (i == RetryCounter::MaxRestarts) {
                            error("The event source has not been set up again after %d attempts; its observers are "
                                "told that it has ended", i);
                            lost = endEventSource(event_no);
                            break;
                        }
                    }
                    debug("Restart after the end of the event listener: %y", restarted);
                    @debug {
                        # TEST: tells a test the result of the restart (see test/ts-proxy-event-races.qtest)
                        *code hook = test_restart_thread_hook;
                        if (hook) {
                            hook("done", restarted);
                        }
                    }
                } catch (hash<ExceptionInfo> ex) {
                    error("Error restarting proxy after event listener error: %s", TSAI::getExceptionText(ex));
                    # also when the thread is cancelled
                    defer_thread_cancel(sub () { lost = endEventSource(event_no); });
                }
            }();
        } catch (hash<ExceptionInfo> ex) {
            # the thread was not started: when the destruction of the object began before it was marked as closing,
            # the closure cannot capture it (BACKGROUND-CLOSURE-INVALID-CAPTURE), and the child is not restarted
            error("Cannot start the restart of the child process after the end of the event listener: %s",
                TSAI::getExceptionText(ex));
            # as in the thread: the observers are told when the count has been released
            *hash<string, TypeScriptActionEventDataProvider> lost;
            on_exit tellTerminated(lost);
            on_exit restart_cnt.dec();
            if (!isEsClosing()) {
                # also when the thread is cancelled
                defer_thread_cancel(sub () { lost = endEventSource(event_no); });
            }
        }
    }

    #! Sets up the event source again for the observers that remain after the setup has failed
    private:internal restartForObservers(int event_no, *Process target) {
        {
            AutoLock al(es_ctl_m);
            if (es_closing) {
                return;
            }
            # the destructor waits for the restart thread
            restart_cnt.inc();
        }
        info("The setup of the event source has failed; it is set up again for its other observers");
        startRestartThread(event_no, target, True);
    }

    #! Returns True if the event source with the given number is still registered and has not ended
    private:internal bool isEventRegistered(int event_no) {
        global_lock.lock();
        on_exit global_lock.unlock();
        return event && event.no == event_no && !event.ended;
    }

    #! Returns True if the event source with the given number has not been released
    private:internal bool isEventPresent(int event_no) {
        AutoLock al(global_lock);
        return event && event.no == event_no;
    }

    #! Returns the observers of the event source with the given number; nothing if the proxy has another one or none
    private:internal *hash<string, TypeScriptActionEventDataProvider> getEventObservers(int event_no) {
        # read once, as it can be released at any time
        *hash<EventSourceInfo> current_event = event;
        return current_event && current_event.no == event_no ? current_event.omap : NOTHING;
    }

    #! Marks the event source with the given number as ended and returns the observers that must be told
    /** An observer that comes later gets an event source of its own

        @return the observers; nothing if the event source has been released or had ended already
    */
    private:internal *hash<string, TypeScriptActionEventDataProvider> endEventSource(int event_no) {
        global_lock.lock();
        on_exit global_lock.unlock();
        if (!event || event.no != event_no || event.ended) {
            return;
        }
        event.ended = True;
        return event.omap;
    }

    #! Tells observers that their event source has ended; called with no lock held
    private:internal tellTerminated(*hash<string, TypeScriptActionEventDataProvider> observers) {
        foreach hash<auto> obs in (observers.pairIterator()) {
            try {
                obs.value.terminated(self);
            } catch (hash<ExceptionInfo> ex) {
                TSAI::error("Error notifying observer %y of the end of its event source: %s", obs.key,
                    TSAI::getExceptionText(ex));
            }
        }
        @debug {
            # TEST: tells a test that the observers have been told (see test/ts-proxy-unanswered.qtest)
            *code hook = test_restart_thread_hook;
            if (hook) {
                hook("told", observers ? True : False);
            }
        }
    }

    #! Ends the child process of an event source, if the event source is still registered
    /** Decided and done with the global lock held, with which an event source is released: the child process of a
        released event source can be in use for something else already, and is not touched

        @param child the child process
        @param event_no the number of the event source
    */
    private:internal endEventChild(Process child, int event_no) {
        {
            global_lock.lock();
            on_exit global_lock.unlock();
            if (!event || event.no != event_no) {
                info("Child process PID %d is not ended: its event source has been released", child.id());
                return;
            }
            try {
                # does not wait for the end of the child
                child.terminate();
            } catch (hash<ExceptionInfo> ex) {
                error("Error terminating child PID %d: %s", child.id(), TSAI::getErrorLine(ex));
            }
        }
        terminateAndWait(child);
    }

    #! Removes the observer whose setup of the event source has failed
    /** Other observers can have been added while the setup ran; they have been told that the event source is ready, and
        cannot see the error.  The event source is set up for them on a new child process, or they are told that it has
        ended (see startRestartThread())

        @param ekey the key of the observer
        @param event_no the number of the event source
        @param target the child process that got the setup command
    */
    private:internal removeEventSource(string ekey, int event_no, *Process target) {
        bool stop = False;
        bool others = False;
        # also when the thread is cancelled
        defer_thread_cancel(sub () {
            AutoLock al(global_lock);
            # it can have been released
            if (!event || event.no != event_no) {
                return;
            }
            remove event.omap{ekey};
            remove event_commits{ekey};
            if (!event.omap) {
                remove event;
                event_commits = {};
                remove emap{self.uniqueHash()};
                stop = True;
            } else {
                others = True;
                # the thread of the setup has given up: a restart sets up the event source for the others
                event.ready = True;
                remove event.lost_children;
            }
        });
        if (others) {
            defer_thread_cancel(sub () { restartForObservers(event_no, target); });
        }
        # the listener is not waited for: it can be waiting for the lock of the provider, which this thread holds.  The
        # event source is not registered any more, so its messages are ignored
        if (stop) {
            try {
                # also when the thread is cancelled: this does not wait
                defer_thread_cancel(\stopEventListenerForGen(), NOTHING, True);
            } catch (hash<ExceptionInfo> ex) {
                # the error of the setup counts
                info("Not stopping the event listener: %s", TSAI::getErrorLine(ex));
            }
        }
    }

    #! Add an additional observable to the event source; called with the global lock held
    /** The process pool does not use this: each event source that it sets up has one provider
        (qoretechnologies/qore#9908).  A proxy of the pool must not get a further observer: the pool takes the proxy
        back when one observer is released, although the event source goes on for the others

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the proxies run
        the calls of trusted code in a child process with the host's catalogues
    */
    addEventSourceLocked(TypeScriptActionEventDataProvider observable, string key,
            *TypeScriptEventCheckpointCommit commit) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action program proxy");
        if (!event) {
            throw "EVENT-ERROR", sprintf("Event key %y is not registered", key);
        }
        if (event.key != key) {
            throw "EVENT-ERROR", sprintf("Event key %y is already registered; cannot add event %y to the same proxy",
                event.key, key);
        }
        string ekey = observable.uniqueHash();
        if (event.omap{ekey}) {
            throw "EVENT-ERROR", sprintf("Event key %y for observable %y is already registered", key, ekey);
        }
        event.omap{ekey} = observable;
        if (commit) {
            event_commits{ekey} = commit;
        }
    }

    #! Removes an observer of the event source; called with the global lock held
    /** When the last observer has been removed, the event is released in the child process (\c RELEASE-EVENT): the
        child tells the event function to stop, and waits for it to return.  An event function that does not return
        when it is told to stop (it does not check \c should_stop()) cannot be stopped safely inside the child, as it
        owns the child's %JavaScript state, so the release waits for it at most for \a release_timeout: when no reply
        has arrived by then, the child process is terminated, which ends the event function, and the release raises
        \c EVENT-RELEASE-TIMEOUT.  The proxy stays usable: its next command starts a new child.  Any other error of
        the release is logged, and a child that still runs is terminated.

        @param observable the observer to remove
        @param key the key of the event
        @param in_listener True if called by the event listener thread, when the event has ended in the child: the
        event is not released in the child then
        @param release_timeout the time to wait for the event function to return; if not given, the time that the
        proxy waits for the reply to any command other than a call or a search (@ref DefaultRequestTimeout, 90
        seconds); see
        @ref getReleaseTimeout()

        @throw EVENT-RELEASE-TIMEOUT the event function did not return within \a release_timeout; the child process
        has been terminated; the \c arg of the exception is a hash with the \c key of the event, the \c pid of the
        terminated child and the \c timeout
        @throw EVENT-RELEASE-ERROR \a release_timeout is not positive
        @throw EVENT-ERROR the event or the observer is not registered with this proxy
        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the proxies run
        the calls of trusted code in a child process with the host's catalogues
    */
    releaseEventSourceLocked(TypeScriptActionEventDataProvider observable, string key, *bool in_listener,
            *timeout release_timeout) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action program proxy");
        date limit = getReleaseTimeout(release_timeout);
        if (!event) {
            throw "EVENT-ERROR", sprintf("Event key %y is not registered", key);
        }
        if (event.key != key) {
            throw "EVENT-ERROR", sprintf("Event key %y is registered; cannot remove observable from unregistered "
                "event %y in this proxy", event.key, key);
        }
        string ekey = observable.uniqueHash();
        if (!event.omap{ekey}) {
            throw "EVENT-ERROR", sprintf("Observable %y is not registered under event key %y", ekey, key);
        }
        # the event source and its observers are changed with the lock held, which the setup of an event source and
        # the addition of an observer hold: a setup for the same event while the lock is released below does not
        # find the event source being released (qoretechnologies/module-v8#310)
        remove event.omap{ekey};
        remove event_commits{ekey};
        if (event.omap) {
            return;
        }
        info("Releasing event %y", key);
        remove event;
        event_commits = {};
        remove emap{self.uniqueHash()};
        if (!in_listener) {
            # release global_lock while stopping the listener and sending PC_RELEASE_EVENT: stopEventListener() waits
            # for the listener thread to exit, but the listener thread may be running a notify() callback (FSM, etc.)
            # that needs to acquire global_lock through the JS proxy pool, which would deadlock. The contract for this
            # method is that global_lock is held on entry and exit, so we re-acquire it before returning.  Only the
            # blocking work runs without the lock, and no state of the event source is used after it: the pool keeps
            # the proxy among its active proxies until the release returns, so it sets up no other event source on
            # the proxy meanwhile (see JavaScriptThreadProcessPool::releaseEventSource())
            global_lock.unlock();
            # also when the thread is cancelled: the caller releases the lock
            # in code of the module: a call reference to builtin code is refused if the caller may not control threads
            on_exit defer_thread_cancel(sub () { global_lock.lock(); });
            *Process target = proc;
            # when the release does not reach the child process, as when the thread is cancelled, the event function
            # would run on there, and the process refuses to start the event again: the next command starts a new one
            on_error defer_thread_cancel(sub () {
                try {
                    if (target && target.running()) {
                        # the listener is told first, so that it does not restart the child, but it is not waited for:
                        # it can be in a callback that needs a lock of the caller, and this wait could not be
                        # cancelled
                        if (*int gen_id = getGenIdForProc(target)) {
                            stopEventListenerForGen(gen_id, True);
                        }
                        terminateAndWait(target);
                    }
                } catch (hash<ExceptionInfo> ex) {
                    error("Cannot terminate the child process after a failed release: %s", TSAI::getErrorLine(ex));
                }
            });

            @debug {
                # TEST: holds the release without the lock (see test/ts-proxy-event-races.qtest)
                *code hook = test_release_unlocked_hook;
                if (hook) {
                    hook();
                }
            }
            stopEventListener();
            if (cancelRestartForEventRelease(key)) {
                return;
            }
            # the reply is waited for until the deadline with no wake-up before it (module-v8#298)
            target = proc;
            # as the command failed: a command of another thread can change self.reply_started while the pinned child is
            # ended and waited for
            bool cmd_reply_started = False;
            try {
                sendCommandArgs(NOTHING, PC_RELEASE_EVENT, key, limit, True, RF_NO_EVENT | RF_NO_RESTART, True,
                    \target, \cmd_reply_started);
            } catch (hash<ExceptionInfo> ex) {
                # a child that has not answered in time has been ended by sendCommandArgs()
                if (target && (target.running() || ex.err == "SOCKET-TIMEOUT")) {
                    int pid = target.id();
                    # the event function owns the JavaScript state of the child and cannot be stopped safely inside
                    # it: the child process is terminated and bounded-waited, and the next command starts a new child
                    bool reaped = killChild(target);
                    # a timeout before the reply has started: a reply whose text does not follow its size is a
                    # failure of the child's send, reported as any other error
                    if (ex.err == "SOCKET-TIMEOUT" && !cmd_reply_started) {
                        error("The event function of event key %y did not return within %y after it was told to "
                            "stop; proxy process PID %d %s", key, limit, pid,
                            reaped ? "terminated" : "termination did not confirm exit");
                        string msg = reaped
                            ? sprintf("the event function of event key %y did not return within %y after it was told "
                                "to stop; its ts-proxy child process PID %d has been terminated, and the next command "
                                "starts a new child", key, limit, pid)
                            : sprintf("the event function of event key %y did not return within %y after it was told "
                                "to stop; termination of its ts-proxy child process PID %d could not be confirmed, "
                                "its command channel has been closed, and the next command starts a new child",
                                key, limit, pid);
                        throw "EVENT-RELEASE-TIMEOUT", msg, {
                                "key": key,
                                "pid": pid,
                                "timeout": limit,
                            };
                    }
                    error("Event key %y was released with an error; proxy process %s: %s", key,
                        reaped ? "terminated" : "termination did not confirm exit", TSAI::getErrorLine(ex));
                } else {
                    error("Event key %y was released with an error; proxy process is dead: %s", key,
                        TSAI::getErrorLine(ex));
                }
            }
        }
        #debug("JavaScriptProgramProxy::releaseEventSourceLocked() key: %y remaining: %y stop: %y", key,
        #    keys event.omap);
    }

    #! Returns the time that the release of an event waits for its event function to return
    /** @param release_timeout the time given by the caller, if any

        @return \a release_timeout, or, if it is not given, the time that a proxy waits for the reply to any command
        other than a call or a search (@ref DefaultRequestTimeout, 90 seconds)

        @throw EVENT-RELEASE-ERROR \a release_timeout is not positive: the wait for an event function is always
        bounded

        @see releaseEventSourceLocked()
    */
    static date getReleaseTimeout(*timeout release_timeout) {
        if (!exists release_timeout) {
            return DefaultRequestTimeout;
        }
        if (release_timeout <= 0) {
            throw "EVENT-RELEASE-ERROR", sprintf("the time to wait for an event function to return when its event is "
                "released must be positive; got %d ms", release_timeout);
        }
        return release_timeout * 1ms;
    }

    private:internal bool cancelRestartForEventRelease(string key) {
        *hash<ChildGeneration> abort_gen;
        {
            AutoLock al(m);
            if (!restarting) {
                return False;
            }
            if (active_gen) {
                active_gen.closed = True;
                abort_gen = active_gen;
            }
        }
        error("Aborting restarted child during event key %y release", key);
        if (abort_gen) {
            try {
                abort_gen.proc.terminate();
            } catch (hash<ExceptionInfo> ex) {
                @debug {
                    debug("Error terminating child during event key %y release: %s", key, TSAI::getExceptionText(ex));
                }
            }
            if (abort_gen.sock) {
                try {
                    abort_gen.sock.close();
                } catch (hash<ExceptionInfo> ex) {
                    @debug {
                        debug("Error closing command socket during event key %y release: %s", key,
                            TSAI::getExceptionText(ex));
                    }
                }
            }
        }
        return True;
    }

    private:internal bool testRetryWhileRestarting(int tid, int flags) {
        {
            AutoLock al(m);
            restarting = True;
            restarting_tid = tid;
        }
        on_exit {
            AutoLock al(m);
            remove restarting;
            remove restarting_tid;
            if (wait_restart) {
                cond_restart.broadcast();
            }
        }

        hash<ExceptionInfo> ex = <ExceptionInfo>{
            "err": "SOCKET-NOT-OPEN",
            "desc": "forced restart fast-path test error",
        };
        RetryCounter rc();
        return retryIntern(ex, rc, flags) ? True : False;
    }

    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the proxies run
        the calls of trusted code in a child process with the host's catalogues
    */
    auto getAsyncValue(hash<AsyncCallInfo> api, ...) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action program proxy");
        # the child gets the directory of a dynamic app from the registration here; see PC_APP_CALL
        list<auto> args += (api.app, TsaiProcessState::Internal.getDynamicAppPath(api.app), api.action, api.key);
        if (argv) {
            args += argv;
        }
        # the child applies the call's time limit itself and reports a call that exceeds it, so the parent waits
        # longer, by the time it allows any other command, to detect a child that does not answer at all.  Event
        # functions, which have no limit, are never sent this way; they are started with PC_SETUP_EVENT
        date limit = api.to ?? TsaiProcessState::Internal.getCallTimeout();
        auto rv = sendCommandArgs(limit, PC_APP_CALL, args, limit + DefaultRequestTimeout, NOTHING, NOTHING, NOTHING,
            NOTHING, NOTHING, !RepeatableCalls{api.type});
        debug("getAsyncValue(%y): %y", TypeScriptProxy::valueNames(argv), TypeScriptProxy::valueNames(rv));
        return rv;
    }

    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the proxies run
        the calls of trusted code in a child process with the host's catalogues
    */
    *HashDataType getDynamicType(string cmd, string app, string action, *string conn_name, *hash<auto> conn_opts,
            auto req) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action program proxy");
        *binary bin = sendCommandArgs(NOTHING, cmd, (app, action, conn_name, conn_opts, req));
        *HashDataType rv = bin ? Serializable::deserialize(bin) : NOTHING;
        debug("getDynamicType(app %y action %y req %y conn_opts: %y): %y", app, action,
            TypeScriptProxy::valueNames(req), TypeScriptProxy::valueNames(conn_opts),
            TypeScriptProxy::valueNames(rv));
        return rv;
    }

    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the proxies run
        the calls of trusted code in a child process with the host's catalogues
    */
    *hash<string, hash<ActionOptionInfo>> getDynamicOptions(string app, string action, *string conn_name,
            *hash<auto> conn_opts, auto req) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action program proxy");
        *binary bin = sendCommandArgs(NOTHING, PC_GET_DYNAMIC_OPTIONS, (app, action, conn_name, conn_opts, req));
        *hash<string, hash<ActionOptionInfo>> rv = bin ? Serializable::deserialize(bin) : NOTHING;
        debug("getDynamicOptions(app %y action %y req %y): %y", app, action, TypeScriptProxy::valueNames(req),
            TypeScriptProxy::valueNames(rv));
        return rv;
    }

    static private:internal masterListenerThread(Counter c, Socket master_sock, ReadOnlyFile sem_read_local,
            hash<SocketPollInfo> sem_info_local) {
        TSAI::info("Master listener thread started");
        c.dec();
        on_exit {
            on_exit master_listener_cnt.dec();
            TSAI::info("Master listener thread stopped");
            @debug {
                *code mhook = test_master_before_cnt_dec_hook;
                if (mhook) {
                    mhook();
                }
            }
        }
        # the connections whose first message is not complete, in the order of their arrival
        list<FirstMessageReader> readers();
        on_exit map $1.close(), readers;
        while (True) {
            list<hash<SocketPollInfo>> ready;
            # setup polling
            try {
                softlist<hash<SocketPollInfo>> poll_list = (sem_info_local, <SocketPollInfo>{
                    "events": SOCK_POLLIN,
                    "socket": master_sock,
                });
                map poll_list += $1.getPollInfo(), readers;
                ready = Socket::poll(poll_list, FirstMessageReader::getPollTimeout(readers));
            } catch (hash<ExceptionInfo> ex) {
                if (master_listener_stop) {
                    break;
                }
                TSAI::error("Master listener poll error: %s", TSAI::getExceptionText(ex));
                continue;
            }
            if (master_listener_stop) {
                break;
            }
            # what has arrived is read before another connection is accepted, as that can close the oldest silent one
            readers = select readers, !readFirstMessage($1);
            if (!(select ready, $1.socket == master_sock)) {
                continue;
            }
            timeout to = 1s;
            *Socket s0;
            try {
                s0 = master_sock.accept(to);
                if (s0) {
                    TSAI::debug("Got connection from %y", s0.getPeerInfo());
                }
            } catch (hash<ExceptionInfo> ex) {
                if (master_listener_stop) {
                    break;
                }
                TSAI::error("Master listener accept error: %s", TSAI::getExceptionText(ex));
                continue;
            }
            if (s0) {
                FirstMessageReader reader(s0, getFirstMessageTimeout());
                if (!readFirstMessage(reader)) {
                    # a message that has arrived since the other connections were read is not taken for a silent one
                    int max = getMaxFirstMessages();
                    if (readers.size() >= max) {
                        readers = select readers, !readFirstMessage($1);
                    }
                    readers = FirstMessageReader::makeRoom(readers, max);
                    readers += reader;
                }
            }
        }
    }

    #! Returns the time that the master listener waits for the first message of a connection that it accepts now
    /** The startup timeout can be lowered later; a child that was started before then has the longer time
    */
    static private:internal date getFirstMessageTimeout() {
        date rv = startup_timeout > FirstMessageTimeout ? startup_timeout : FirstMessageTimeout;
        @debug {
            *string ms = getenv("TS_PROXY_TEST_FIRST_MESSAGE_TIMEOUT_MS");
            if (ms.val() && ms.toInt() > 0) {
                rv = ms.toInt() * 1ms;
            }
        }
        TSAI::debug("Waiting up to %y for the first message of the connection", rv);
        return rv;
    }

    #! Returns the most connections whose first message is waited for
    static private:internal int getMaxFirstMessages() {
        int rv = MaxFirstMessages;
        @debug {
            *string max = getenv("TS_PROXY_TEST_MAX_FIRST_MESSAGES");
            if (max.val() && max.toInt() > 0) {
                rv = max.toInt();
            }
        }
        return rv;
    }

    #! Reads what has arrived of the first message of a connection, without waiting, and handles the complete message
    /** @param reader the connection

        @return False if the rest of the message is waited for; True if the connection has been handled or closed
    */
    static private:internal bool readFirstMessage(FirstMessageReader reader) {
        try {
            # handleFirstMessage() closes the connection itself, unless it has given it to the proxy
            bool complete = False;
            on_error if (!complete) {
                reader.close();
            }
            *string yaml = reader.read();
            if (!exists yaml) {
                return False;
            }
            auto v = parse_yaml(yaml);
            complete = True;
            handleFirstMessage(reader.sock, v);
        } catch (hash<ExceptionInfo> ex) {
            TSAI::error("Proxy connection: error processing request: %s", TSAI::getExceptionText(ex));
        }
        return True;
    }

    #! Gives a connection with its first message to its proxy, or closes it
    static private:internal handleFirstMessage(Socket s0, auto v) {
        bool handed_off = False;
        on_exit if (!handed_off) {
            try {
                s0.close();
            } catch () {
            }
        }
        if (v.typeCode() != NT_HASH) {
            TSAI::error("Proxy connection: expecting type \"hash\"; got %y; closing", v.fullType());
            return;
        }
        if (v.cmd.typeCode() != NT_STRING) {
            TSAI::error("Proxy connection: expecting \"cmd\" as a string; got %y; closing", v.cmd.fullType());
            return;
        }
        # the proxies are not used here, except for an event connection: a proxy can be destroyed by another thread at
        # any time, but not while it is in the event proxy map, which keeps it alive
        if (v.cmd == CC_EVENT_START) {
            *JavaScriptProgramProxy proxy;
            {
                AutoLock al(global_lock);
                proxy = emap{v.pkey};
            }
            if (!proxy) {
                TSAI::error("Proxy connection: no proxy with an event source for the key of PID %y; known keys: %d; "
                    "ignoring message: %y", v.pid, emap.size(), TypeScriptProxy::valueNames(v));
                return;
            }
            # the reference taken here can be the last one of the proxy when this returns, so the destructor can run in
            # this thread (see removeProxy())
            handed_off = True;
            proxy.startEventListener(s0, v);
            return;
        }
        if (v.cmd != CC_STARTED) {
            TSAI::error("Proxy connection: expecting \"cmd\" = %y; got %y instead; closing", CC_STARTED, v.cmd);
            return;
        }
        # the command queue of the proxy
        *Queue q;
        {
            AutoLock al(global_lock);
            q = qmap{v.pkey};
        }
        if (!q) {
            TSAI::error("Proxy connection: invalid proxy key of PID %y; known keys: %d; ignoring message: %y", v.pid,
                qmap.size(), TypeScriptProxy::valueNames(v));
            return;
        }
        TSAI::debug("Got message from proxy PID %d: %y", v.pid, TypeScriptProxy::valueNames(v));
        hash<auto> msg = {
            "cmd": CC_OK,
            "socket": s0,
            "pid": v.pid,
        };
        TSAI::info("Received startup confirmation message for proxy PID %d; sending notification on msg queue", v.pid);
        @debug {
            *code hhook = test_master_hold_cc_ok_hook;
            if (hhook) {
                *string action = hhook(v.pid, q, s0);
                if (action == "close") {
                    return;
                }
                if (action == "retain") {
                    handed_off = True;
                    return;
                }
            }
        }
        handed_off = True;
        q.push(msg);
    }

    #! Returns True if the object was made in a parent of this process, which was created with fork()
    /** The \c ts-proxy child process, the listener threads and the sockets of such an object belong to the parent:
        the child process of the parent has none of the parent's threads, and the protocol streams and the child
        process are the parent's
    */
    private:internal bool inheritedByFork() {
        return owner_pid != getpid();
    }

    #! Throws an exception if the object was made in a parent of this process, which was created with fork()
    /** Commands sent by this process would be mixed with the commands of the parent on the parent's connection to
        its \c ts-proxy child process

        @throw TS-PROXY-ERROR the object was made in a parent of this process
    */
    private:internal checkNotInherited() {
        if (inheritedByFork()) {
            throw "TS-PROXY-ERROR", sprintf("this TypeScript proxy was made by the parent process (PID %d) and cannot "
                "be used in a child process created with fork() (PID %d)", owner_pid, getpid());
        }
    }

    #! Abandons the object in a child process created with fork(); see inheritedByFork()
    /** Nothing is stopped or waited for, and no lock is acquired: the \c ts-proxy child process and the listener
        threads of the object belong to the parent, and a thread of the parent could have held the locks when the
        process was copied.  The sockets and files of the object are closed in this process only when the object's
        members are destroyed.
    */
    private:internal abandonInForkedChild() {
        if (proc) {
            # the object must not stop the parent's child process when it is destroyed
            try {
                proc.detach();
            } catch (hash<ExceptionInfo> ex) {
                # the process module abandons a Process object made in a parent process itself
                # (PROCESS-FORK-ERROR)
            }
        }
    }

    #! Abandons the master listener of the parent in a child process created with fork()
    /** The master listener thread does not exist in the child, and the master socket and its file belong to the
        parent: the socket is closed in this process only, and its file is not removed.  The proxies made in the
        parent are abandoned by their destructors (see abandonInForkedChild()).  The lock is not acquired.
    */
    static private:internal abandonInheritedMaster() {
        if (cmap) {
            # the proxies made in the parent are removed; a proxy that this process is creating stays.  The weak
            # references of the map are removed rather than copied, as a copy would hold strong references
            int pid = getpid();
            foreach string uh in (keys cmap) {
                bool parent;
                try {
                    parent = cmap{uh}.owner_pid != pid;
                } catch (hash<ExceptionInfo> ex) {
                    # a proxy of the parent destroyed in this process
                    parent = True;
                }
                if (parent) {
                    remove cmap{uh};
                    remove qmap{uh};
                }
            }
        }
        # the proxies of the parent with an event source are released, which abandons them when they are destroyed
        # (see abandonInForkedChild()); the map holds strong references
        {
            int pid = getpid();
            foreach string uh in (keys emap) {
                if (emap{uh}.owner_pid != pid) {
                    remove emap{uh};
                }
            }
        }
        remove master;
        remove master_path;
        remove master_listener_tid;
        remove master_listener_stop;
        remove sem_read;
        remove sem_write;
        remove sem_info;
        # the counter counts the listener thread of the parent
        master_listener_cnt = new Counter();
        remove master_pid;
        master_stopping = False;
        master_stop_waiters = 0;
        remove master_stop_err;
        shutting_down = False;
        shutdown_depth = 0;
        active_shutdown_deletes = 0;
        shutdown_done_waiters = 0;
    }

    #! Stops a detached child generation using its pinned socket, process, and generation ID exclusively
    private:internal stopChildProcess(hash<ChildGeneration> gen) {
        @debug {
            *code shook = test_stop_child_hook;
            if (shook) {
                shook(self, gen);
            }
            if (getenv("TS_PROXY_TEST_FORCE_STOP_CHILD_ERROR").val()) {
                throw "STOP-CHILD-ERROR", "Forced error in stopChildProcess";
            }
        }
        # send shutdown command directly on pinned gen.sock (never reads detached active_gen)
        if (gen.sock) {
            try {
                sendCommandOneWayStopOnSock(gen.sock, PC_EXIT);
            } catch (hash<ExceptionInfo> ex) {
                # ignore send error; fall through to bounded wait / kill
            }
        }
        date start = now_us();
        while (gen.proc.running() && (now_us() - start) <= 500ms) {
            usleep(100ms);
        }
        if (gen.proc.running()) {
            killChildGen(gen);
        } else {
            if (gen.sock) {
                try {
                    gen.sock.close();
                } catch () {
                }
            }
            stopEventListenerForGen(gen.id);
            logChildOutput(True, gen.proc);
            info("Child terminated normally");
        }
    }

    #! Sends a one-way stop command directly on a pinned socket without restarting
    private:internal sendCommandOneWayStopOnSock(Socket sock, string cmd, *list<auto> args) {
        string yaml = makeSend(cmd, {"args": args});
        if (!sock.isOpen()) {
            throw "SOCKET-NOT-OPEN", "command socket is closed";
        }
        sendString(sock, yaml);
    }

    #! Returns the bounded wait timeout for child exit and cleanup
    static private:internal date getChildEndTimeout() {
        date timeout = ChildEndTimeout;
        @debug {
            *string child_end_timeout_ms = getenv("TS_PROXY_TEST_CHILD_END_TIMEOUT_MS");
            if (child_end_timeout_ms.val() && child_end_timeout_ms.toInt() > 0) {
                timeout = child_end_timeout_ms.toInt() * 1ms;
            }
        }
        return timeout;
    }

    #! Retains a Process handle whose termination/reap did not complete within the bounded wait
    static private:internal retainUnreapedProc(Process target) {
        AutoLock al(unreaped_m);
        foreach Process p in (unreaped_procs) {
            if (p == target) {
                return;
            }
        }
        unreaped_procs += target;
    }

    #! Returns True if the given Process handle is currently retained in @ref unreaped_procs
    static private:internal bool isUnreapedProc(Process target) {
        AutoLock al(unreaped_m);
        foreach Process p in (unreaped_procs) {
            if (p == target) {
                return True;
            }
        }
        return False;
    }

    #! Attempts a non-blocking reap of any previously unreaped child handles
    static private:internal reapUnreapedProcs() {
        list<Process> pending;
        {
            AutoLock al(unreaped_m);
            if (!unreaped_procs) {
                return;
            }
            pending = unreaped_procs;
            unreaped_procs = ();
        }
        list<Process> still_unreaped = ();
        foreach Process p in (pending) {
            bool reaped = False;
            try {
                reaped = p.wait(0ms);
            } catch (hash<ExceptionInfo> ex) {
                @debug {
                    TSAI::debug("Error polling unreaped child PID %d: %s", p.id(), TSAI::getExceptionText(ex));
                }
            }
            if (!reaped) {
                still_unreaped += p;
            }
        }
        if (still_unreaped) {
            AutoLock al(unreaped_m);
            unreaped_procs += still_unreaped;
        }
    }

    #! Calls reapUnreapedProcs(); in a thread that was stopped, children that cannot be reaped are kept without an error
    static private:internal reapOlderProcs() {
        try {
            reapUnreapedProcs();
        } catch () {
            if (!TSAI::isStopped()) {
                rethrow;
            }
        }
    }

    #! Closes the command socket if it still belongs to the given child generation (strictly OUTSIDE @ref m)
    /** @param target the child process
        @param no_wait if @ref True, nothing is done if another thread holds the lock
    */
    private:internal invalidateChannelForProc(Process target, *bool no_wait) {
        *Socket to_close;
        {
            if (!no_wait) {
                m.lock();
            } else if (m.trylock()) {
                return;
            }
            on_exit m.unlock();
            if (active_gen && active_gen.proc == target) {
                active_gen.closed = True;
                to_close = remove active_gen.sock;
            } else if (proc == target && s) {
                to_close = s;
            }
        }
        if (to_close) {
            try {
                to_close.close();
            } catch (hash<ExceptionInfo> ex) {
                @debug {
                    debug("Error closing command socket for PID %d: %s", target.id(), TSAI::getExceptionText(ex));
                }
            }
        }
    }

    #! Returns the generation ID of @a target if it is currently the active generation, else NOTHING
    private:internal *int getGenIdForProc(Process target) {
        AutoLock al(m);
        if (active_gen && active_gen.proc == target) {
            return active_gen.id;
        }
        return NOTHING;
    }

    #! Terminates and bounded-waits on a raw Process handle (used for uncommitted startup children and fallback)
    private:internal bool terminateAndWaitProc(Process target) {
        return terminateAndWait(target);
    }

    #! Terminates the pinned child process and waits up to a bounded guard for it to exit and be reaped
    /** Process::terminate() sends SIGKILL and returns without waiting for the child to exit or be
        reaped (qoretechnologies/qore#8835), so callers that require the child to be gone before
        proceeding must wait on the pinned handle here with a finite guard.

        Older children that are retained in @ref unreaped_procs are reaped after that.

        @param target the pinned Process handle to terminate and reap (defaults to @ref proc)

        @return True if the child is confirmed exited and reaped; False if termination failed while
        the child remained alive or if the bounded wait timed out or raised an error (ownership of
        @a target is retained in @ref unreaped_procs for later reaping)
    */
    private:internal bool terminateAndWait(*Process target = proc) {
        if (!target) {
            reapOlderProcs();
            return True;
        }
        int pid = target.id();
        bool term_failed = False;
        try {
            @debug {
                if (getenv("TS_PROXY_TEST_FORCE_TERMINATE_ERROR").val()) {
                    throw "PROCESS-TERMINATE-ERROR", "Forced terminate error for testing";
                }
            }
            target.terminate();
        } catch (hash<ExceptionInfo> ex) {
            term_failed = True;
            error("Error terminating child PID %d: %s", pid, TSAI::getExceptionText(ex));
        }
        # invalidate this generation's command socket so a live child after failed termination (or a child
        # whose exit is not yet confirmed) cannot deliver late/stale replies to subsequent requests; preserves
        # any concurrently installed replacement child's socket
        try {
            invalidateChannelForProc(target);
        } catch () {
            if (!TSAI::isStopped()) {
                rethrow;
            }
            # without waiting for the lock: a thread that writes a message with it held keeps it for as long as its
            # logger waits.  Then the next command finds that the child has ended, and closes the socket; a child
            # that could not be ended stays in use, and a reply that is not to the command is refused by its number
            defer_thread_cancel(\invalidateChannelForProc(), target, True);
        }
        @debug {
            # TEST: barrier between terminate() and wait() to verify that a concurrent restart installing a new
            # child does not cause this caller to wait on the replacement (module-v8#382)
            *code hook = test_after_terminate_hook;
            if (hook) {
                hook(target);
            }
        }
        # if terminate() failed, poll non-blockingly in case the child had already exited (ESRCH),
        # without burning the wait guard on a live child we failed to signal
        date timeout = term_failed ? 0ms : getChildEndTimeout();
        bool reaped = False;
        *string wait_err;
        # Process::wait() with a timeout does not end when the thread is stopped: such a thread does not wait at all
        if (!TSAI::isStopped()) {
            try {
                reaped = target.wait(timeout);
            } catch (hash<ExceptionInfo> ex) {
                error("Error waiting for terminated child PID %d: %s", pid, TSAI::getExceptionText(ex));
                wait_err = sprintf("%s: %s", ex.err, ex.desc);
            }
        }
        {
            # only after the steps for this child, so that an error here does not leave it running
            on_error {
                if (!reaped) {
                    defer_thread_cancel(\retainUnreapedProc(), target);
                }
            }
            reapOlderProcs();
        }
        if (!reaped) {
            if (!wait_err) {
                if (term_failed) {
                    error("Child PID %d is still running after failed terminate(); retaining handle for later reaping",
                        pid);
                } else {
                    error("Terminated child PID %d did not exit within %y; retaining handle for later reaping", pid,
                        timeout);
                }
            }
            # also in a thread that was stopped; the lock is only held for short steps in memory
            defer_thread_cancel(\retainUnreapedProc(), target);
            @debug {
                *code pwh = test_post_wait_hook;
                if (pwh) {
                    pwh(target, False, wait_err);
                }
            }
            return False;
        }
        @debug {
            *code pwh = test_post_wait_hook;
            if (pwh) {
                pwh(target, True, NOTHING);
            }
        }
        return True;
    }

    private:internal bool killChildGen(hash<ChildGeneration> gen) {
        invalidateGeneration(gen);
        bool reaped = terminateAndWait(gen.proc);
        if (reaped) {
            info("Forced child to terminate");
        } else {
            error("Forced child termination did not confirm exit for PID %d", gen.proc.id());
        }
        @debug {
            *code bhook = test_before_stop_event_listener_for_gen_hook;
            if (bhook) {
                bhook(gen.id);
            }
        }
        stopEventListenerForGen(gen.id);
        logChildOutput(True, gen.proc);
        return reaped;
    }

    private:internal bool killChild(*Process target = proc) {
        *int gen_id = target ? getGenIdForProc(target) : NOTHING;
        bool reaped = terminateAndWait(target);
        if (reaped) {
            info("Forced child to terminate");
        } else {
            error("Forced child termination did not confirm exit for PID %d", target ? target.id() : -1);
        }
        if (exists gen_id) {
            @debug {
                *code bhook = test_before_stop_event_listener_for_gen_hook;
                if (bhook) {
                    bhook(gen_id);
                }
            }
            stopEventListenerForGen(gen_id);
        } else if (!target) {
            stopEventListenerForGen(NOTHING);
        }
        logChildOutput(True, target);
        return reaped;
    }

    static private:internal *bool isSocketClosedError(hash<ExceptionInfo> ex) {
        return ex.err == "SOCKET-NOT-OPEN" || ex.err == "SOCKET-CLOSED" || ex.err == "EPIPE" || ex.desc =~ /EPIPE/;
    }

    #! Starts the child process
    private:internal startChildProcess() {
        if (isEsClosing()) {
            throw "PROXY-CLOSING", "proxy is closing";
        }
        # not ended in the middle when the thread is cancelled: the listener is shared by all proxies
        defer_thread_cancel(\checkStartMasterListener());
        list<string> args = (
            sprintf("-s=%s", master_path),
            "-vvv",
        );
        # the process environment is read rather than ENV, which holds the environment of the process when it
        # started
        if ((*string logdir = getenv("TS_PROXY_LOGDIR")).val()) {
            args += sprintf("-l=%s", logdir);
        }
        string uh = self.uniqueHash();
        # the child gets the process environment as it is now, read atomically, with the variables below; the
        # environment option of the Process class replaces the child's environment.  ENV would give the child the
        # environment of the process when it started, without the changes made since then with setenv() and
        # unsetenv() (including the fault-injection variables of the tests, which the child reads)
        hash<auto> env = JavaScriptProgram::getEnvironment() + {
            "TS_PROXY_PROCESS_KEY": uh,
        };
        # the child applies the same time limit to the calls it runs; it takes whole seconds
        env{TypeScriptActionInterface::CallTimeoutEnv} =
            string((TsaiProcessState::Internal.getCallTimeout().durationMilliseconds() + 999) / 1000);
        date startup_limit = startup_timeout;
        string cmd = "ts-proxy";
        @debug {
            # When running with --enable-debug, spawn child via qore interpreter
            # so that @debug blocks in ts-proxy are also active
            string ts_proxy_path = trim(`which ts-proxy 2>/dev/null`);
            if (ts_proxy_path.val()) {
                cmd = "qore";
                args = ("--enable-debug", ts_proxy_path) + args;
            }
        }
        reapUnreapedProcs();
        date deadline = now_us() + startup_limit;
        Process child(cmd, args, {
            "env": env,
            "close_fds": True,
        });
        bool committed = False;
        *Socket handshake_sock;
        on_exit if (!committed) {
            if (handshake_sock) {
                try {
                    handshake_sock.close();
                } catch () {
                }
            }
            # also when the thread is cancelled: the release of a running child process waits for its end
            defer_thread_cancel(\terminateAndWaitProc(), child);
        }
        setNewChildOutput(child);
        @debug {
            *code sh = test_child_spawned_hook;
            if (sh) {
                if (test_child_spawned_hook_with_queue) {
                    sh(child, cmdq);
                } else {
                    sh(child);
                }
            }
        }
        @debug {
            if (test_child_start_hook) {
                test_child_start_hook("created", child.id());
            }
        }
        if (!child.running()) {
            logChildOutput(True, child);
            throw "CHILD-ERROR", "Failed to start child process";
        }
        info("Started child process (PID %d)", child.id());
        while (True) {
            if (isEsClosing()) {
                throw "PROXY-CLOSING", "proxy is closing during child startup";
            }
            date remaining = deadline - now_us();
            if (remaining <= 0us) {
                logChildOutput(True, child);
                throw "CHILD-ERROR", sprintf("The child process did not start within the startup "
                    "timeout (%y); see JavaScriptProgramProxy::setStartupTimeout()", startup_limit);
            }
            date slice = remaining < 250ms ? remaining : 250ms;
            if (slice < 1ms) {
                slice = 1ms;
            }
            hash<auto> h;
            try {
                h = cmdq.get(slice);
            } catch (hash<ExceptionInfo> ex) {
                logChildOutput(False, child);
                if (ex.err != "QUEUE-TIMEOUT") {
                    rethrow;
                }
                if (!child.running()) {
                    rethrow "CHILD-ERROR", sprintf("The child process exited before it started");
                }
                continue;
            }
            # Take immediate ownership of any attached socket on dequeue
            *Socket msg_sock = h.socket;
            bool pid_valid = (h.pid.typeCode() == NT_INT && h.pid == child.id());

            if (h.cmd == CC_OK) {
                # Positive identity match is REQUIRED for startup success
                if (!pid_valid || !msg_sock) {
                    if (msg_sock) {
                        try {
                            msg_sock.close();
                        } catch () {
                        }
                    }
                    continue;
                }
                handshake_sock = msg_sock;
                break;
            }

            if (h.cmd == CC_ERR) {
                # Socketless internal error (no pid, no socket) OR matching-PID error aborts startup;
                # stale/unattested socket-bearing CC_ERR is discarded after closing its socket.
                bool internal_err = (!exists h.pid && !msg_sock);
                if (!pid_valid && !internal_err) {
                    if (msg_sock) {
                        try {
                            msg_sock.close();
                        } catch () {
                        }
                    }
                    continue;
                }
                handshake_sock = msg_sock;
                logChildOutput(False, child);
                throw h.ex.err, sprintf("Error in child process startup response: %s", h.ex.desc), h.ex.arg;
            }

            # Any other unexpected command: ignore if stale/mismatched PID, else fail and close socket
            if (exists h.pid && !pid_valid) {
                if (msg_sock) {
                    try {
                        msg_sock.close();
                    } catch () {
                    }
                }
                continue;
            }
            handshake_sock = msg_sock;
            throw "CHILD-ERROR", sprintf("Unexpected startup response %y", h.cmd);
        }
        @debug {
            *code phook = test_before_publish_hook;
            if (phook) {
                phook(child, handshake_sock);
            }
        }
        *hash<ChildGeneration> gen = publishGeneration(child, handshake_sock);
        if (!gen) {
            throw "PROXY-CLOSING", "proxy closed before child commit";
        }
        committed = True;
        logChildOutput(False, child);
        info("Child process ready");
        @debug {
            if (test_child_start_hook) {
                test_child_start_hook("started", child.id());
            }
        }
    }

    static private:internal checkStartMasterListener() {
        global_lock.lock();
        on_exit global_lock.unlock();

        if (master_pid && master_pid != getpid()) {
            # this process was created with fork() by the process that started the master listener; it starts a
            # master listener of its own
            abandonInheritedMaster();
        }
        while (master_stopping) {
            ++master_stop_waiters;
            on_exit --master_stop_waiters;
            master_stop_cond.wait(global_lock);
        }
        if (shutting_down) {
            throw "PROXY-SHUTDOWN-ERROR", "TypeScript proxy subsystem is shutting down";
        }
        if (master_stop_err) {
            # Recover cleanly if the prior master thread has now exited; otherwise refuse start
            if (!master_listener_cnt || master_listener_cnt.getCount() == 0) {
                *string stale_path = master_path;
                clearMasterStateLocked();
                if (stale_path.val()) {
                    try {
                        unlink(stale_path);
                    } catch () {
                    }
                }
            } else {
                throw master_stop_err.err, master_stop_err.desc, master_stop_err.arg;
            }
        }
        if (master_path.val()) {
            @assert(master);
            return;
        }

        # the name is unique: the processes of several containers that share the directory can have the same host name and
        # PID; a file that exists is therefore not removed, and binding to it fails
        string name = sprintf("ts-proxy-%d-%s.sock", getpid(), replace(UUID::get(), "-", ""));
        master_path = tmp_location() + "/" + name;
        # the path of a socket can have 103 bytes on macOS and 107 on Linux
        if (master_path.size() >= 104) {
            master_path = "/tmp/" + name;
        }
        on_error remove master_path, remove master;

        if (!master) {
            master = new Socket();
        }
        @assert(master);
        master.bindUNIX(master_path);
        # only this user's processes can connect, whatever the umask is; no connection is accepted before listen()
        if (chmod(master_path, 0600)) {
            throw "TS-PROXY-ERROR", sprintf("cannot set the mode of the socket file %y: %s", master_path, strerror());
        }
        master.listen();
        TSAI::info("Started master listener on %y", master_path);

        # setup semaphor to stop the master listener thread efficiently
        hash<PipeInfo> info = File::getPipe();
        sem_read = info.read;
        sem_write = info.write;
        sem_info = <SocketPollInfo>{
            "events": SOCK_POLLIN,
            "socket": sem_read,
        };

        master_listener_cnt.inc();
        Counter c(1);
        {
            on_error master_listener_cnt.dec();
            master_listener_tid = background masterListenerThread(c, master, sem_read, sem_info);
        }
        master_pid = getpid();
        c.waitForZero();
        TSAI::info("Master listener running in TID %d", master_listener_tid);
    }

    #! Sends a command from the parent to the child with a response
    /** A command has a number, which its reply repeats.  Once the command has begun to be sent, only its complete
        reply leaves the child as it is, also a reply that reports an error (\c CC_ERR): when the command ends in any
        other way (the thread is cancelled or interrupted, the reply does not arrive in time, cannot be read or is
        the reply to another command), the child is ended, and the next command starts a new one.  Such a command is
        not sent again, nor is a command whose reply has arrived, also if it reports an error.

        When the child ended, or its socket was closed, before a reply arrived, a command that only reads or sets up
        something is sent again, to a new child.  A call that can have changed something (@a once) is sent again only
        when it is certain that the child has not run it.  Once the child has got such a call completely, an error of
        the socket before the complete reply is final and says that the call may have been carried out: it is
        \c TS-ACTION-TIMEOUT if the reply did not arrive in time, and \c CHILD-PROCESS-ENDED otherwise, also if a part
        of the reply had arrived.

        @param io_timeout the time limit of a call, which the child applies
        @param cmd the command
        @param args the arguments of the command
        @param response_timeout the time the parent waits for the reply
        @param no_restart_event if True, a restarted child does not set up the event source again
        @param restart_flags the restart flags (\c RF_*)
        @param deadline if True, the reply is waited for with reads whose timeout is the time left until
        \a response_timeout, so that the wait ends when the reply arrives or at the deadline (see waitForResponse())
        @param out_proc assigned the child process that gets the command
        @param out_reply_started assigned True if the command failed after its reply had started to arrive
        @param once if True, the command is not sent again when the child may have run it (see RepeatableCalls)
        @param out_reply assigned the whole reply of the child, whose \c rv is returned
        @param counter the count of the children that are started for the command, if it is shared by several commands

        @throw CHILD-PROCESS-ENDED the child ended or closed its socket after it got a command that is sent only once,
        and before it answered completely; the command may have been carried out, and the \c may_have_completed key of
        the argument is @ref True
        @throw TS-ACTION-TIMEOUT the child did not answer a command that is sent only once in time, and is ended; the
        command may have been carried out, and the \c may_have_completed key of the argument is @ref True
        @throw CHILD-ERROR the command needs a new child, which did not start; the text tells if the command has not
        been sent, or the call has not been carried out, and the \c alterr key of the argument is always
        \c SOCKET-CLOSED; the \c may_have_completed key is @ref False for a command that is sent only once, and missing
        for any other
    */
    private:internal auto sendCommandArgs(*date io_timeout, string cmd, *softlist<auto> args,
            date response_timeout = DefaultRequestTimeout, *bool no_restart_event, *int restart_flags,
            *bool deadline, *reference<*Process> out_proc, *reference<bool> out_reply_started, *bool once,
            *reference<*hash<auto>> out_reply, *RetryCounter counter) {
        @debug {
            *string response_timeout_ms = getenv("TS_PROXY_TEST_RESPONSE_TIMEOUT_MS");
            if (response_timeout_ms && response_timeout_ms.val()) {
                try {
                    int ms = response_timeout_ms.toInt();
                    if (ms > 0) {
                        response_timeout = ms * 1ms;
                    }
                } catch (hash<ExceptionInfo> ex) {
                    # ignore invalid value
                }
            }
        }
        checkNotInherited();
        addChildLogins(cmd, args);
        int no = ++command_count;
        string yaml = makeSend(cmd, {"no": no, "args": args});
        hash<auto> h;
        RetryCounter rc = counter ?? new RetryCounter();
        int flags = restart_flags ?? (no_restart_event ? RF_NO_EVENT : 0);

        # the child that gets the command: another thread can replace it by a new one meanwhile
        *Process cmd_proc;
        *Socket cmd_sock;
        # True when a child has got the command or a part of it
        bool tried = False;
        while (True) {
            # True from the start of the send until the complete reply has been read
            bool pending = False;
            # True when the complete reply has been read
            bool answered = False;
            # True when the complete command has been sent
            bool sent = False;
            # True when the reply says that a call in the child has reached its time limit
            bool limit_reached = False;
            try {
                command_in_progress = {
                    "cmd": cmd,
                    "args": args,
                    "timeout": io_timeout,
                    "start": now_us(),
                };
                if (!yaml.val()) {
                    yaml = makeSend(cmd, {"no": no, "args": args});
                }
                reply_started = False;
                debug("Sending command %y (%d bytes); waiting up to %d ms for the reply", cmd, yaml.size(),
                    response_timeout.durationMilliseconds());
                @debug {
                    # TEST: simulate the parent command send hitting the real Qore Socket::send()
                    # EPIPE shape (SOCKET-SEND-ERROR / "Broken pipe") that occurs when the child closes
                    # its end of the command socket mid-send. Unlike TS_PROXY_TEST_FORCE_SOCKET_CLOSE
                    # (which forces the recv-side SOCKET-NOT-OPEN), this exercises the send-side path;
                    # fires once, so the retry sends to the restarted child.
                    if (getenv("TS_PROXY_TEST_FORCE_PARENT_SEND_ERROR").val()) {
                        unsetenv("TS_PROXY_TEST_FORCE_PARENT_SEND_ERROR");
                        throw "SOCKET-SEND-ERROR", "error while executing Socket::send(): Broken pipe", EPIPE;
                    }
                    # TEST: same but on EVERY attempt (not cleared) - for the bounded-restart test.
                    if (getenv("TS_PROXY_TEST_FORCE_PARENT_SEND_ERROR_ALWAYS").val()) {
                        throw "SOCKET-SEND-ERROR", "error while executing Socket::send(): Broken pipe", EPIPE;
                    }
                }
                cmd_proc = proc;
                cmd_sock = s;
                if (exists out_proc) {
                    out_proc = cmd_proc;
                }
                if (!cmd_sock || !cmd_sock.isOpen()) {
                    throw "SOCKET-NOT-OPEN", "command socket is closed";
                }
                # a child that ended while no command ran is noticed here, and a new one gets the command
                readIdleMessages(cmd_sock, cmd_proc);
                pending = True;
                tried = True;
                sendString(cmd_sock, yaml);
                sent = True;
                on_exit remove command_in_progress;
                h = waitForResponse(response_timeout, deadline, no, \pending, \answered, \limit_reached, cmd_sock,
                    cmd_proc);
                if (limit_reached) {
                    endUnansweredChild(cmd, cmd_proc, cmd_sock, True);
                }
            } catch (hash<ExceptionInfo> ex) {
                out_reply_started = reply_started;
                # the code of the call can still be waiting in the child and must not go on during the next command,
                # which starts a new child
                if (limit_reached) {
                    endUnansweredChild(cmd, cmd_proc, cmd_sock, True);
                }
                on_error if (pending) {
                    endUnansweredChild(cmd, cmd_proc, cmd_sock);
                }
                # a call that can have changed something is not sent again when the child may have run it, and its error
                # says so with a code of its own, as callers repeat a call after the error of a socket.  The child
                # reads a command completely before it runs it, so it has not run one that was not sent completely, or
                # that it had not read completely when it ended
                if (once && sent && !answered && ex.err =~ /^SOCKET-/) {
                    # no "alterr" key: a caller that repeats a call by it would run this one twice
                    hash<auto> arg = {"err": ex.err, "desc": ex.desc, "arg": ex.arg, "may_have_completed": True};
                    if (ex.err == "SOCKET-TIMEOUT") {
                        error("The child process did not answer %y in time; the call is not sent again: %s", cmd,
                            TSAI::getExceptionText(ex));
                        throw "TS-ACTION-TIMEOUT", sprintf("the process that ran the call did not answer in time and "
                            "is ended; the call may have been carried out (%s: %s)", ex.err, ex.desc),
                            arg + {"timeout_ms": response_timeout.durationMilliseconds()};
                    }
                    # a proxy that is being destroyed sends its child another command, the one that ends it: it can be
                    # the unread one
                    if (!isCommandUnread(ex) || isEsClosing()) {
                        error("The child process ended or closed its command socket before it answered %y completely; "
                            "the call is not sent again: %s", cmd, TSAI::getExceptionText(ex));
                        throw "CHILD-PROCESS-ENDED", sprintf("the process that ran the call ended before it answered; "
                            "the call may have been carried out (%s: %s)", ex.err, ex.desc), arg;
                    }
                }
                # a command whose answer has arrived is not sent again, also if the answer is an error, whatever its code
                # or text is: only a command whose child has ended before it replied, or whose socket is closed, can be
                if (answered || (pending && (reply_started || (ex.err != "SOCKET-NOT-OPEN" && !isChildEndError(ex))))) {
                    error("Error running %y: %s", cmd, getChildErrorText(ex));
                    rethrow;
                }
                # a command with RF_NO_EVENT is retried when this call restarted the child: the restart has not set
                # up the event source again, so the retried command is the only one that runs; an event setup sent
                # to a child that had ended, such as one ended by a release whose event function did not return in
                # time, failed while its child was restarted (module-v8#298).  After the restart of another thread, it
                # is retried only with RF_REPEAT, as the setup of an event source, which such a restart leaves to it
                # (see EventSourceInfo::ready).  It is not retried when no child was restarted.
                # The commands that must not run on a new child have RF_NO_RESTART, with which no child is restarted
                bool own_restart;
                *hash<ExceptionInfo> start_error;
                # another thread can have replaced the child already: the new one is not checked for the old one's end
                bool replaced = (flags & RF_REPEAT) && cmd_proc && proc != cmd_proc;
                bool restarted = replaced || retryIntern(ex, rc, flags, \own_restart, \start_error);
                if (restarted && !own_restart && (flags & RF_REPEAT)) {
                    # the restart of another thread counts as well
                    if (restarted = rc.canRestart()) {
                        rc.restart();
                    }
                }
                if (restarted && (!(flags & RF_NO_EVENT) || own_restart || (flags & RF_REPEAT))) {
                    if (pending && proc == cmd_proc) {
                        endUnansweredChild(cmd, cmd_proc, cmd_sock);
                    }
                    info("Restarting command due to error");
                    continue;
                }
                error("Error running %y: %s", cmd, TSAI::getExceptionText(ex));
                if (start_error) {
                    # the caller gets the reason why no child runs the command, not how the end of the old child
                    # showed; a command that is sent only once has not been run by any child here (see above)
                    string state = !tried ? "; the command has not been sent"
                        : (once ? "; the call has not been carried out" : "");
                    # a caller that repeats a command after a closed connection can go on doing so: the command has not
                    # been run, or it may be sent again.  The code is fixed: that of the old error depends on the moment
                    # at which the end of the old child was noticed.  Only for a call that is sent once is it certain
                    # that no child has run it: the children that ended can have run any other command
                    throw start_error.err, start_error.desc + state, {"alterr": "SOCKET-CLOSED"}
                        + (once ? {"may_have_completed": False} : {});
                }
                rethrow;
            }
            break;
        }
        if (h.cmd != CC_OK) {
            # a message of a type that the parent does not know: nothing tells whether it is the reply or a message
            # that the child sent of its own accord, after which the reply is still to come and would be read as the
            # reply to the next command.  The command fails, and is not retried, as the child may have run it; the
            # pinned child is terminated, so that the next command starts a new child and gets its own reply
            int cmd_pid = cmd_proc ? cmd_proc.id() : -1;
            error("Child PID %d sent a message of unknown type %y in reply to %y (valid replies: %y); terminating "
                "it", cmd_pid, h.cmd, cmd, keys ValidResponses);
            endUnansweredChild(cmd, cmd_proc, cmd_sock);
            throw "CMD-ERROR", sprintf("Unknown response %y to command %y; valid responses: %y; the child process "
                "has been terminated", h.cmd, cmd, keys ValidResponses);
        }
        out_reply = h;
        return h.rv;
    }

    #! Ends a child that can still send the reply to a command that has ended; see sendCommandArgs()
    /** The socket is closed first, so that nothing is read from it any more even if the child cannot be ended.  Runs
        to its end also when the thread is cancelled, and raises no exception, as the error of the command counts.  A
        search that the child ran is lost.  For an event source, its listener sees the end of the child and restarts
        it, as when a child ends by itself; when the child ends before it has a listener, as in the setup of the event
        after a restart, the thread that restarts it tries again (see startRestartThread())

        @param cmd the command
        @param target the child process that got the command
        @param sock its command socket
        @param limit_reached True if the child has replied and is ended because a call in it reached its time limit
    */
    private:internal endUnansweredChild(string cmd, *Process target, *Socket sock, *bool limit_reached) {
        defer_thread_cancel(sub () {
            try {
                remove search_id;
                if (sock) {
                    sock.close();
                }
                # its end is waited for, so that nothing runs any more when the command fails
                terminateAndWait(target);
                if (limit_reached) {
                    info("A call reached its time limit during command %y; child process PID %d has been ended", cmd,
                        target ? target.id() : -1);
                } else {
                    error("Command %y ended without its complete reply; child process PID %d has been ended", cmd,
                        target ? target.id() : -1);
                }
            } catch (hash<ExceptionInfo> ex) {
                error("Error ending the child process after command %y: %s", cmd, TSAI::getErrorLine(ex));
            }
        });
    }

    #! Waits for the reply to the command that has been sent and returns it
    /** A status message (\c CC_STATUS), which the child sends of its own accord on \c SIGUSR1, is logged and skipped;
        a reply with \c CC_ERR is raised as an exception.  Any other message is returned.

        @param to the time to wait for the reply
        @param deadline if True, the read of the size of the reply waits for the time left until \a to has passed
        since the call, so that the wait ends when the reply arrives or at the deadline, and the text of the reply,
        which follows its size at once, is read with \c DefaultIoTimeout; otherwise the size of the reply is read
        once a second, and the output of the child is logged in between
        @param no the number of the command, which the reply must have; a status message has none, and is known by its
        type
        @param pending set to False when the complete reply has been read
        @param answered set to True when the complete reply has been read
        @param limit_reached set to True if the child tells with the reply that the call has reached its time limit: the
        child must not be used again
        @param sock the command socket of the child that got the command; the present one if not given.  Another thread
        can start a new child while the reply is waited for, whose socket has the replies to other commands
        @param target the child that got the command; the present one if not given

        @throw SOCKET-NOT-OPEN the socket has been closed, as when another thread has ended the child
        @throw SOCKET-TIMEOUT no reply has arrived in time
        @throw CMD-ERROR the reply cannot be read, or is not the reply to the command

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the proxies run
        the calls of trusted code in a child process with the host's catalogues
    */
    hash<auto> waitForResponse(date to = DefaultIoTimeout, *bool deadline, *int no, *reference<bool> pending,
            *reference<bool> answered, *reference<bool> limit_reached, *Socket sock,
            *Process target) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action program proxy");
        sock = sock ?? s;
        target = target ?? proc;
        int pid = target.id();
        auto v;
        date start = now_us();
        while (True) {
            int i;
            @debug {
                # TEST: simulate the command IPC socket being closed/reset by the peer while the
                # child process is still alive (reproduces the align-products SOCKET-NOT-OPEN race);
                # fires once
                if (getenv("TS_PROXY_TEST_FORCE_SOCKET_CLOSE").val()) {
                    unsetenv("TS_PROXY_TEST_FORCE_SOCKET_CLOSE");
                    info("TEST: forcing command socket close to simulate a peer reset mid-command");
                    sock.close();
                }
                # TEST: simulate a command that ALWAYS breaks the command channel (e.g. a
                # webhook_register that drops the socket during lazy-init on every attempt);
                # unlike the hook above this one is NOT cleared, so it reproduces the infinite
                # restart/respawn loop and verifies the RetryCounter::MaxRestarts bound
                if (getenv("TS_PROXY_TEST_FORCE_SOCKET_CLOSE_ALWAYS").val()) {
                    info("TEST: forcing command socket close on every command (deterministic failure)");
                    sock.close();
                }
            }
            try {
                # first read message size
                if (deadline) {
                    # the read ends when the reply arrives or at the deadline
                    i = sock.recvi8(getTimeLeft(start, to));
                } else {
                    i = sock.recvi8(1s);
                }
                reply_started = True;
                if (!i) {
                    throw "CMD-ERROR", sprintf("Invalid response received from proxy with PID %d", pid);
                }
            } catch (hash<ExceptionInfo> ex) {
                logChildOutput(False, target);
                if (ex.err == "SOCKET-TIMEOUT") {
                    date d = now_us() - start;
                    if (deadline || d > to) {
                        rethrow "SOCKET-TIMEOUT", sprintf("Timed out after %y waiting for a response from the async "
                            "JavaScript call", to);
                    }
                    continue;
                }
                rethrow;
            }
            # once its size has arrived, the reply is being sent: the child sends its text at once after its size,
            # and fails a send that the parent does not read within DefaultIoTimeout
            string yaml = deadline ? sock.recv(i, DefaultIoTimeout) : recv(i, to, sock);
            if (!yaml.val()) {
                throw "CMD-ERROR", sprintf("Missing response payload of size %d", i);
            }
            v = parse_yaml(yaml);
            if (v.typeCode() != NT_HASH) {
                throw "CMD-ERROR", sprintf("Expecting type \"hash\"; got %y", v.fullType());
            }
            if (v.cmd.typeCode() != NT_STRING) {
                throw "CMD-ERROR", sprintf("Expecting \"cmd\" as a string; got %y", v.cmd.fullType());
            }

            # the command only: an answer can hold a connection's token, as the answer of a post-auth call can;
            # the answers are in the module's debug messages
            info("Received from PID %d: %y", pid, v.cmd);
            if (v.cmd == CC_STATUS) {
                # the status message that the child sends of its own accord on SIGUSR1, with the stacks of its
                # threads; it can arrive at any time, also while no command runs, as the parent reads the command
                # socket only for a reply: it is logged, and the reply is still to come (module-v8#299)
                info("Status message from PID %d (SIGUSR1); thread stacks: %s", pid, v.info);
                # no reply has started yet: the end of the child before its reply is handled as if no message had
                # arrived
                reply_started = False;
                continue;
            }
            break;
        }
        if (v.cmd == CC_OK || v.cmd == CC_ERR) {
            if (exists no && v.no !== no) {
                throw "CMD-ERROR", sprintf("The child process with PID %d sent a reply %s instead of the reply to "
                    "command %d", pid, exists v.no
                        ? sprintf("to command %y", v.no)
                        : "without a command number (it may have loaded another version of the TypeScriptProxy "
                            "module)", no);
            }
            pending = False;
            answered = True;
            if (v.call_limit_reached) {
                limit_reached = True;
            }
        }
        if (v.cmd == CC_ERR) {
            logChildOutput(False, target);
            _ts_child_error = {"desc": v.ex.desc, "text": v.ex.text ?? v.ex.err};
            # checked again: the child can have another version of the module
            throw v.ex.err, v.ex.desc, TypeScriptActionDataProviderBase::getSentErrorArg(v.ex.err, v.ex.arg);
        }
        return v;
    }

    #! Returns the time left until the given time has passed since the given start, at least one millisecond
    /** A read with a timeout of zero does not wait, and raises \c SOCKET-TIMEOUT at once when no data is available
    */
    private:internal static date getTimeLeft(date start, date to) {
        date left = to - (now_us() - start);
        return left < 1ms ? 1ms : left;
    }

    #! Reads the text of a message, whose size has been read
    /** The text is read with one call, however many parts it arrives in: a read that times out after it has got a part
        of its data closes the socket, as the rest could not be told apart from what follows it

        @param size the size of the text in bytes
        @param to the time to wait for the complete text; without it, there is no limit
        @param sock the command socket that the size was read from; the present one if not given

        @throw SOCKET-TIMEOUT the complete text has not arrived in time

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the proxies run
        the calls of trusted code in a child process with the host's catalogues
    */
    string recv(int size, *date to, *Socket sock) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action program proxy");
        sock = sock ?? s;
        date start = now_us();
        try {
            return to ? sock.recv(size, to) : sock.recv(size);
        } catch (hash<ExceptionInfo> ex) {
            if (ex.err == "SOCKET-TIMEOUT") {
                rethrow "SOCKET-TIMEOUT", sprintf("Operation interrupted after waiting %y for data",
                    now_us() - start);
            }
            rethrow;
        }
    }

    #! Returns True if the command is to be retried
    /** @param ex the error of the command
        @param rc the retry counter of the command
        @param restart_flags the restart flags (\c RF_*)
        @param own_restart set to True if this call restarted the child, and not another thread whose restart it
        waited for
        @param start_error set to the error of the start if this call could not start a new child
    */
    private:internal *bool retryIntern(hash<ExceptionInfo> ex, *RetryCounter rc, *int restart_flags,
            *reference<bool> own_restart, *reference<*hash<ExceptionInfo>> start_error) {
        if (checkRestart(rc, restart_flags, ex, \own_restart, \start_error)) {
            return True;
        }
        if ((restart_flags ?? 0) & RF_NO_RESTART) {
            return False;
        }
        return !rc;
    }

    #! Returns True if the error of a command's socket shows that the child had not read the command completely
    /** On Linux, a UNIX socket that is closed with unread data gives the other end ECONNRESET, and an end of file
        otherwise.  The parent sends one command at a time, so the unread data belongs to it, unless the proxy is being
        destroyed: the command that ends the child is sent while another one can still run.  Other systems do not make
        this difference.  A proxy must therefore be used by one call at a time, as the pool gives it out: the unread
        command of one thread would make that of another one, which has run, count as unread
    */
    static private:internal bool isCommandUnread(hash<ExceptionInfo> ex) {
        return PlatformOS == "Linux" && ex.err == "SOCKET-RECV-ERROR" && ex.arg == ECONNRESET;
    }

    #! Reads the messages that the child sent while no command ran
    /** Only a status message (\c CC_STATUS) can arrive then; it is logged.  After an error, the command that was to be
        sent is sent to a new child

        @throw SOCKET-CLOSED the child has ended, or closed its command socket
        @throw CMD-ERROR the child sent another message; it has been ended
    */
    private:internal readIdleMessages(Socket sock, *Process target) {
        while (sock.isDataAvailable(0)) {
            on_error if ($1.err != "SOCKET-CLOSED") {
                endUnansweredChild("(none)", target, sock);
            }
            auto v = parse_yaml(sock.recv(sock.recvi8(DefaultIoTimeout), DefaultIoTimeout));
            if (v.typeCode() != NT_HASH || v.cmd !== CC_STATUS) {
                throw "CMD-ERROR", sprintf("The child process with PID %d sent a message of type %y while no command "
                    "ran; it has been terminated", target ? target.id() : -1,
                    v.typeCode() == NT_HASH ? v.cmd : v.type());
            }
            info("Status message from PID %d (SIGUSR1); thread stacks: %s", target ? target.id() : -1, v.info);
        }
    }

    #! Returns True if the error is how the end of the child shows on its command socket
    /** A child that ends closes its command socket: a read of the reply sees the end of the connection
        (SOCKET-CLOSED), or, on Linux, a reset (SOCKET-RECV-ERROR with ECONNRESET) if the child had not read the
        command, and a send sees a broken pipe or a reset (SOCKET-SEND-ERROR with EPIPE or ECONNRESET).
    */
    static private:internal bool isChildEndError(hash<ExceptionInfo> ex) {
        switch (ex.err) {
            case "SOCKET-CLOSED":
                return True;
            case "SOCKET-RECV-ERROR":
                return ex.arg == ECONNRESET;
            case "SOCKET-SEND-ERROR":
                return ex.arg == EPIPE || ex.arg == ECONNRESET || ex.desc =~ /Broken pipe/i;
        }
        return False;
    }

    #! Waits for the end of a child whose command socket has been closed before any reply arrived
    /** A \c ts-proxy child closes its command socket only by ending, but the end of its socket is seen before the
        child has been reaped, so Process::running() can still return True; the restart decision is made once the
        child has ended.  Process::wait() returns when the child ends; @ref ChildEndTimeout is only a hang guard.

        The same applies to the end of its event socket.

        @return True if the child has ended
    */
    private:internal bool waitForChildEnd(*Process target = proc) {
        @debug {
            # TEST: the test's child stays running after closing its command socket until it is released here, so
            # that the end of the socket is always seen while the child is running
            if ((*string release = getenv("TS_PROXY_TEST_CLOSE_COMMAND_SOCKET_RELEASE")).val()) {
                File f();
                f.open2(release, O_WRONLY);
                f.write("1");
                f.close();
            }
        }
        date timeout = getChildEndTimeout();
        info("The child's socket was closed; waiting for the child to end");
        if (target && target.wait(timeout)) {
            return True;
        }
        error("The child's socket was closed, but the child has not ended after %y", timeout);
        return False;
    }

    private:internal *bool checkRestart(*RetryCounter rc, *int restart_flags, *hash<ExceptionInfo> ex,
            *reference<bool> own_restart, *reference<*hash<ExceptionInfo>> start_error) {
        int flags = restart_flags ?? 0;
        # the end of a child shows on its command socket before the child has been reaped; the decision to restart it
        # is made when it has ended, with no lock held
        if (ex && !reply_started && isChildEndError(ex) && proc && proc.running()) {
            waitForChildEnd();
        }
        # with no lock held: the check of the output takes time
        logChildOutput();
        {
            AutoLock al(m);
            # a proxy being destroyed is not restarted: closing is protected by m (rank 2)
            if (closing) {
                info("Not restarting the child process: the proxy is being destroyed");
                return False;
            }
            if (restarting) {
                if (restarting_tid == gettid()) {
                    error("Restart logic was re-entered by the restart owner; not waiting on itself");
                    return False;
                }
                if (flags & RF_NO_RESTART) {
                    error("Restart already in progress; not waiting for a no-restart command");
                    return False;
                }
                @debug {
                    # with the lock held: the restart cannot end before the wait begins
                    if (test_child_start_hook) {
                        test_child_start_hook("wait", proc.id());
                    }
                }
                while (restarting) {
                    ++wait_restart;
                    {
                        on_exit --wait_restart;
                        cond_restart.wait(m);
                    }
                }
                return True;
            }

            # Restart the child when it has died, or when the command IPC socket was closed/reset
            # while the child process is still alive.  A broken command channel makes the child
            # unusable for commands, so it must be restarted and the command retried; otherwise the
            # underlying socket error propagates as a fatal error.  This last case is a race:
            # under load (e.g. the lazy-init first-call latency) the command can sit in
            # waitForResponse long enough for the peer to drop the socket while proc.running() is
            # still true - the qorus-api align-products CI failure.
            #
            # The break surfaces two ways depending on which side of the channel notices first:
            #   - recv side (parent blocked in waitForResponse): SOCKET-NOT-OPEN
            #   - send side (parent's command send races the child's close): the Qore Socket::send()
            #     EPIPE, i.e. err "SOCKET-SEND-ERROR", desc "...Broken pipe", arg == EPIPE
            # Both mean the command frame never completed, so both are safe to restart and retry (see
            # design/ts-proxy.md: "EPIPE or socket-close failures ... should [be treated] as restart
            # conditions").  Match SOCKET-SEND-ERROR only for EPIPE/broken-pipe (a genuinely dead
            # peer) - a send timeout is a distinct SOCKET-TIMEOUT error, not this - and deliberately
            # do NOT widen this to SOCKET-CLOSED: that can occur recv-side after the child has already
            # executed the command, where a retry could re-run a non-idempotent action.  A child that
            # ends before any reply arrived (SOCKET-CLOSED, or ECONNRESET on Linux) has been waited for
            # above, so it is restarted here as not running, as a child that had already been reaped is.
            bool socket_dead = ex && (ex.err == "SOCKET-NOT-OPEN"
                || (ex.err == "SOCKET-SEND-ERROR" && (ex.arg == EPIPE || ex.desc =~ /Broken pipe/i)));
            if (!proc.running() || socket_dead) {
                string reason = proc.running() ? "command socket closed" : "aborted";
                if (flags & RF_NO_RESTART) {
                    error("Child process %s; not restarting", reason);
                    return;
                }
                # Bound the number of restarts for a single command; a command that
                # deterministically breaks the command channel (e.g. the lazy-init first-call
                # latency on a webhook_register) must fail after RetryCounter::MaxRestarts
                # attempts instead of respawning the child process forever at 100% CPU.
                if (rc && !rc.canRestart()) {
                    error("Child process %s, but the command has already been restarted %d times; giving up "
                        "instead of restarting again", reason, RetryCounter::MaxRestarts);
                    if (ex) {
                        throw ex.err, ex.desc, ex.arg;
                    }
                    return;
                }
                error("Child process %s; restarting", reason);
                @assert(proc);
                @debug("JavaScriptProgramProxy::checkRestart() restart trigger (%s) for PID %d", reason, proc.id());
                if (rc) {
                    rc.restart();
                }
                bool restarted = False;
                restarting = True;
                restarting_tid = gettid();
                {
                    # Installed in outer block: spans entire unlocked restartProcessIntern()!
                    # also when the thread is cancelled: every other command waits for the restart to end
                    on_exit defer_thread_cancel(sub () {
                        AutoLock al_done(m);
                        remove restarting;
                        remove restarting_tid;
                        if (wait_restart) {
                            cond_restart.broadcast();
                        }
                    });
                    delete al;
                    try {
                        @debug {
                            if (test_child_start_hook) {
                                test_child_start_hook("restart", proc.id());
                            }
                        }
                        # run the restart unlocked
                        @debug("JavaScriptProgramProxy::checkRestart() restart begin for PID %d", proc.id());
                        restartProcessIntern(flags & RF_NO_EVENT ? True : False, \start_error);
                        restarted = True;
                        @debug("JavaScriptProgramProxy::checkRestart() restart complete for PID %d", proc.id());
                    } catch (hash<ExceptionInfo> ex1) {
                        @debug("JavaScriptProgramProxy::checkRestart() restart failed for PID %d: %s",
                            proc ? proc.id() : -1, TSAI::getExceptionText(ex1));
                        error("Error restarting child process: %s", TSAI::getExceptionText(ex1));
                        if (ex1.err == "THREAD-CANCELLED" || ex1.err == "PROGRAM-INTERRUPTED") {
                            rethrow;
                        }
                    }
                }
                if (restarted) {
                    own_restart = True;
                }
                return restarted ? True : False;
            }
        }
        return;
    }

    # Called with no locks held; start_error is set only to an error of the start, not to one of the event source's setup
    private:internal restartProcessIntern(*bool no_restart_event, *reference<*hash<ExceptionInfo>> start_error) {
        @debug {
            # read the process environment like the other test hooks; the ENV hash does not see setenv()
            if (getenv("TS_PROXY_TEST_FORCE_RESTART_ERROR").val()) {
                throw "TS-PROXY-TEST-ERROR", "Forced restart error for testing";
            }
        }
        *hash<ChildGeneration> old_gen;
        *Process old_proc;
        {
            AutoLock al(m);
            old_gen = active_gen;
            old_proc = old_gen ? old_gen.proc : proc;
        }
        @assert(old_proc);
        int pid = old_proc.id();
        if (old_gen) {
            invalidateGeneration(old_gen);
        }
        if (old_proc.running()) {
            @debug {
                info("restartProcessIntern(): terminating child PID %d", pid);
            }
            terminateAndWait(old_proc);
        }

        error("Restarting child process after an error");
        *hash<auto> out = logChildOutput(True, old_proc);

        ++restart_count;

        try {
            startChildProcess();
        } catch (hash<ExceptionInfo> ex) {
            start_error = ex;
            rethrow;
        }
        # a child whose event source is not set up again is not used
        on_error endUnansweredChild("restart", proc, s);

        if (no_restart_event) {
            return;
        }

        *hash<EventSourceInfo> event;
        *string search_id;
        {
            global_lock.lock();
            on_exit global_lock.unlock();

            event = self.event;
            search_id = remove self.search_id;
        }

        if (event && !event.ready) {
            info("Event source %y is set up by the thread that starts it", event.key);
        } else if (event) {
            info("Restarting event listener for @%s/%s %y", event.app, event.action, event.key);
            setupEventSourceIntern(event, RF_NO_EVENT | RF_NO_RESTART);
            # the child is ended then
            if (!isEventPresent(event.no)) {
                throw "EVENT-ERROR", sprintf("event source %y was released while the child process was restarted",
                    event.key);
            }
        } else if (search_id.val()) {
            info("Search %y aborted", search_id);
        }
    }

    #! Adds the logins in the arguments of a command for the child to those that are removed from its output
    private:internal addChildLogins(string cmd, *softlist<auto> args) {
        AutoLock al(child_output_m);
        try {
            *string app;
            # the options of a connection are an argument of their own, or in the context, which is one of the arguments
            # of the app's function.  The list is made value by value: a list of texts takes the type of its values, and
            # refuses a hash that is added
            list<auto> all = ();
            foreach auto arg in (args) {
                push all, arg;
                if (arg.typeCode() == NT_LIST) {
                    foreach auto v in (arg) {
                        push all, v;
                    }
                }
            }
            switch (cmd) {
                case PC_GET_REQUEST_TYPE:
                case PC_GET_RESPONSE_TYPE:
                case PC_GET_EVENT_TYPE:
                case PC_GET_DYNAMIC_OPTIONS:
                    app = args[0];
                    push all, {"conn_opts": args[3]};
                    break;
                case PC_SEARCH_RECORDS:
                    app = args[0];
                    push all, {"conn_opts": args[2]};
                    break;
                case PC_APP_CALL:
                case PC_SETUP_EVENT:
                    app = args[0];
                    break;
            }
            *list<string> logins = TsaiProcessState::Internal.getLogins(all, app);
            if (logins.lsize() > MaxChildLogins / 2) {
                # the logins of the running call are never forgotten
                child_logins_unknown = True;
                return;
            }
            foreach string login in (logins) {
                # a login that is used again is the last one
                remove child_logins{login};
                child_logins{login} = True;
            }
            if (child_logins.size() > MaxChildLogins) {
                # before the first one is removed: no output is logged with only a part of the logins
                ++child_logins_forgotten;
                while (child_logins.size() > MaxChildLogins / 2) {
                    string oldest = child_logins.firstKey();
                    remove child_logins{oldest};
                }
            }
        } catch (hash<ExceptionInfo> ex) {
            # the call is made, but the output of the child is not logged without the check
            child_logins_unknown = True;
        }
    }

    #! Logs the output of the child since the last call without the logins of connections
    /** The child runs with its messages for debugging, and its apps can write anything, such as the error of a request
        with its headers.

        A part of the output is read, and it can end in the middle of a line: such an end is kept until the rest of
        the line is read, so that a login in it is found.

        @param always_output if True, a missing output is logged
        @param target the child process

        @return the logged output
    */
    private:internal *hash<auto> logChildOutput(*bool always_output, *Process target = proc) {
        if (!target) {
            return;
        }
        # nothing follows the output that is read when the child has ended
        bool ended = always_output && !target.running();
        hash<auto> rv;
        if (*string str = getChildOutput("stdout", target, ended)) {
            info("Child output follows:\n%s", str);
            rv."stdout" = str;
        }
        if (*string str = getChildOutput("stderr", target, ended)) {
            error("Child error output follows:\n%s", str);
            rv."stderr" = str;
        }
        if (always_output && !rv) {
            info("child has no output");
        }
        return rv;
    }

    #! Returns the whole lines of the output of the child for the log, without logins
    /** @param name "stdout" or "stderr"
        @param target the child process
        @param ended the child has ended
    */
    private:internal *string getChildOutput(string name, Process target, bool ended) {
        string pfx = sprintf(" > %s: ", name);
        try {
            string str;
            list<string> logins;
            {
                AutoLock al(child_output_m);
                # read with the lock held, without waiting: more than one thread logs the output, and its parts are
                # joined in the order in which they are read
                *binary output = name == "stdout"
                    ? target.readStdoutBinary(MaxChildOutput, 0s)
                    : target.readStderrBinary(MaxChildOutput, 0s);
                string key = sprintf("%d %s", target.id(), name);
                if ((child_output_checked{key} ?? 0) < child_logins_forgotten) {
                    return dropChildOutput(key, output) ? pfx + "<the output could not be checked for logins>"
                        : NOTHING;
                }
                str = getChildLines(key, output, ended);
                if (child_logins_unknown && str.val()) {
                    return pfx + "<the output could not be checked for logins>";
                }
                logins = getSortedLogins();
            }
            str = trim(JavaScriptProgramProxy::getValidLines(str));
            if (!str) {
                return;
            }
            str = JavaScriptProgramProxy::removeCutLogins(TsaiProcessState::Internal.getCleanText(str, logins),
                logins);
            return pfx + replace(str, "\n", "\n" + pfx);
        } catch (hash<ExceptionInfo> ex) {
            # the output is not logged without the check, and the call goes on
            return sprintf("%s<the output could not be checked for logins: %s>", pfx, ex.err);
        }
    }

    #! Drops an output that can have a login that is forgotten; a caller holds \c child_output_m
    /** @param key the child process and the name of the output
        @param output the output that was read

        @return True if there was any output
    */
    private:internal bool dropChildOutput(string key, *binary output) {
        binary data = ((remove child_output{key}) ?? binary()) + (output ?? binary());
        if (data && data[data.size() - 1] != 10) {
            # the rest of the line can have a part of the login
            child_output_skip{key} = True;
        }
        if (output.size() < MaxChildOutput) {
            # all of the output from before is read
            child_output_checked{key} = child_logins_forgotten;
        }
        return data.val();
    }

    #! Sets that a new child has no output with a login that is forgotten: it did not get any of them
    private:internal setNewChildOutput(Process child) {
        AutoLock al(child_output_m);
        foreach string name in ("stdout", "stderr") {
            child_output_checked{sprintf("%d %s", child.id(), name)} = child_logins_forgotten;
        }
    }

    #! Returns the text of the error that the child answered with for the log, without the logins of connections
    /** An app's error can have any text, such as the answer of a service that repeats the login
    */
    private:internal string getChildErrorText(hash<ExceptionInfo> ex) {
        try {
            list<string> logins;
            {
                AutoLock al(child_output_m);
                if (child_logins_unknown) {
                    return sprintf("%s: <the text could not be checked for logins>", ex.err);
                }
                logins = getSortedLogins();
            }
            return TsaiProcessState::Internal.getCleanText(TSAI::getExceptionText(ex), logins, ex.err + ": ");
        } catch (hash<ExceptionInfo> ex1) {
            # the text is not logged without the check; the caller gets the error itself
            return sprintf("%s: <the text could not be checked for logins: %s>", ex.err, ex1.err);
        }
    }

    #! Returns the logins that are removed from logged text, the longest first; a caller holds \c child_output_m
    private:internal list<string> getSortedLogins() {
        return sort_descending((keys child_logins) ?? (), int sub (string l, string r) {
            return l.length() <=> r.length();
        });
    }

    #! Returns the whole lines of the output of the child, and keeps the rest until the next output
    /** The output is read as bytes, as it is cut anywhere, also in a character; a caller holds \c child_output_m

        @param key the child process and the name of the output
        @param output the output that was read
        @param ended the child has ended
    */
    private:internal string getChildLines(string key, *binary output, bool ended) {
        binary data = ((remove child_output{key}) ?? binary()) + (output ?? binary());
        if (ended) {
            # the last line has no end if the child ended while it wrote it
            return (remove child_output_skip{key}) ? "" : data.toString("UTF-8");
        }
        string str = data.toString("UTF-8");
        int pos = brindex(str, "\n") + 1;
        string lines = data.substr(0, pos).toString("UTF-8");
        if (pos && (remove child_output_skip{key})) {
            # the end of a line that was too long
            int start = bindex(lines, "\n") + 1;
            lines = binary(lines).substr(start).toString("UTF-8");
        }
        if (data.size() - pos > MaxChildLine) {
            child_output_skip{key} = True;
            lines += "<a line that is too long is not logged>\n";
        } else if (pos < data.size()) {
            child_output{key} = data.substr(pos);
        }
        return lines;
    }

    #! Returns the text with the lines that can be checked; a line that is not valid text is not logged
    /** The output of a child that was terminated can end in a character
    */
    private:internal static string getValidLines(string str) {
        if (JavaScriptProgramProxy::isValidText(str)) {
            return str;
        }
        return (map JavaScriptProgramProxy::isValidText($1) ? $1
            : "<a line that is not valid text is not logged>", str.split("\n")).join("\n");
    }

    private:internal static bool isValidText(string str) {
        try {
            str.length();
            return True;
        } catch (hash<ExceptionInfo> ex) {
            return False;
        }
    }

    #! Removes the parts of logins that are left where a value or the output was cut
    /** Long values are cut in log messages (LoggerUtil::getArgSummary()) and end with "...", and the output of a child
        that was terminated can end anywhere, or go on with later output: a part of a login there is not found as the
        login.  A short part is only removed where the text was cut.
    */
    private:internal static string removeCutLogins(string str, list<string> logins) {
        string encoding = str.encoding();
        # each byte is a character: the access to one does not depend on its position in the text
        str = force_encoding(str, "ISO-8859-1");
        logins = map force_encoding($1, "ISO-8859-1"), logins;
        str = JavaScriptProgramProxy::removeStarts(str, logins);
        str = JavaScriptProgramProxy::removeShortStarts(str, logins);
        # the end of a login is the start of the login read backwards
        str = reverse(JavaScriptProgramProxy::removeStarts(reverse(str), (map reverse($1), logins), True));
        return force_encoding(str, encoding);
    }

    #! Removes the starts of logins with less than \c MinLoginPart bytes where a value or the text was cut
    private:internal static string removeShortStarts(string str, list<string> logins) {
        hash<string, bool> starts = {};
        foreach string login in (logins) {
            for (int len = MinCutLogin; len < MinLoginPart && len <= login.length(); ++len) {
                starts{login.substr(0, len)} = True;
            }
        }
        list<string> parts = ();
        # the end of the text that is in the parts
        int done = 0;
        int pos = 0;
        while (True) {
            int cut = str.find("...", pos);
            int end = cut < 0 ? str.length() : cut;
            for (int len = MinLoginPart - 1; len >= MinCutLogin; --len) {
                if (end - len >= done && starts{str.substr(end - len, len)}) {
                    push parts, str.substr(done, end - len - done) + "<masked>";
                    done = end;
                    break;
                }
            }
            if (cut < 0) {
                break;
            }
            pos = cut + 1;
        }
        push parts, str.substr(done);
        return parts.join(NoBytes);
    }

    #! Removes each start of a login with at least \c MinLoginPart bytes, as far as the text is that of a login
    /** @param str the text
        @param logins the logins
        @param backwards the text and the logins are read backwards
    */
    private:internal static string removeStarts(string str, list<string> logins, *bool backwards) {
        string mask = backwards ? reverse("<masked>") : "<masked>";
        # logins with the same start are searched once, and the one that goes on longest in the text counts
        hash<string, list<string>> groups = {};
        foreach string login in (logins) {
            if (login.length() >= MinLoginPart) {
                string start = login.substr(0, MinLoginPart);
                if (!groups{start}) {
                    groups{start} = ();
                }
                push groups{start}, login;
            }
        }
        foreach hash<auto> i in (groups.pairIterator()) {
            int pos = str.find(i.key);
            if (pos < 0) {
                continue;
            }
            list<string> group = sort(i.value);
            list<string> parts = ();
            int done = 0;
            while (pos >= 0) {
                int end = pos + JavaScriptProgramProxy::getStartLength(str, pos, group);
                # a character of more than one byte is removed as a whole; its first byte is the last one backwards
                while (end < str.length() && (ord(str, backwards ? end - 1 : end) & 0xc0) == 0x80) {
                    ++end;
                }
                push parts, str.substr(done, pos - done) + mask;
                done = end;
                pos = str.find(i.key, end);
            }
            push parts, str.substr(done);
            str = parts.join(NoBytes);
        }
        return str;
    }

    #! Returns how many bytes of the text from the given position are the start of a login
    /** @param str the text
        @param pos the position in the text
        @param group sorted logins that all have the same first \c MinLoginPart bytes, which are in the text at \a pos
    */
    private:internal static int getStartLength(string str, int pos, list<string> group) {
        int low = 0;
        int high = group.size();
        while (low < high) {
            int mid = (low + high) / 2;
            if (group[mid] <= str.substr(pos, group[mid].length())) {
                low = mid + 1;
            } else {
                high = mid;
            }
        }
        # the login with the longest common start is beside the place of the text in the sorted list
        int rv = MinLoginPart;
        foreach int i in (low - 1, low) {
            if (i < 0 || i >= group.size()) {
                continue;
            }
            string login = group[i];
            int len = MinLoginPart;
            while (len < login.length() && pos + len < str.length() && str[pos + len] === login[len]) {
                ++len;
            }
            rv = max(rv, len);
        }
        return rv;
    }

    private debug(string fmt, ...) {
        fmt = sprintf("JavaScriptProgramProxy%s: ", proc ? (" for PID " + proc.id()) : "") + fmt;
        TSAI::logArgs(LoggerLevel::LevelDebug, fmt, argv);
    }

    private info(string fmt, ...) {
        fmt = sprintf("JavaScriptProgramProxy%s: ", proc ? (" for PID " + proc.id()) : "") + fmt;
        TSAI::logArgs(LoggerLevel::LevelInfo, fmt, argv);
    }

    private error(string fmt, ...) {
        fmt = sprintf("JavaScriptProgramProxy%s: ", proc ? (" for PID " + proc.id()) : "") + fmt;
        TSAI::logArgs(LoggerLevel::LevelError, fmt, argv);
    }

    private fatal(string fmt, ...) {
        fmt = sprintf("JavaScriptProgramProxy%s: ", proc ? (" for PID " + proc.id()) : "") + fmt;
        TSAI::logArgs(LoggerLevel::LevelFatal, fmt, argv);
    }
}
}

namespace Priv {
hashdecl ChildGeneration {
    int id;
    Process proc;
    *Socket sock;
    bool closed;
}

hashdecl EventSourceInfo {
    string app;
    string action;
    string key;
    *hash<auto> options;
    hash<string, TypeScriptActionEventDataProvider> omap;
    #! the number of the registration in the proxy, which tells it from a later one with the same key
    int no;
    #! set when the event source has ended and its observers are told; no other observer is added then
    bool ended = False;
    #! set when the event function runs in the child, or the thread of the setup has given up: from then on a restart
    #! of the child sets up the event source again, and before that only the thread of the setup does
    bool ready = False;
    #! the children whose event connections ended before \a ready was set, by their unique hashes
    *hash<string, Process> lost_children;
}

#! Reads the first message of a connection to the master listener without waiting for it
/** One thread reads these messages for all connections, so a connection whose message is late must not hold up the
    others.  Nothing is read beyond the message, as the child can send more after it
*/
class FirstMessageReader {
    public {
        #! the connection
        Socket sock;
    }

    private:internal {
        #! the size of the size of a message
        const SizeBytes = 8;

        #! what has been read: the size of the message, and then its text
        binary data = binary();

        #! the size of the text, when it has been read
        *int size;

        #! the time by which the message must be complete
        date deadline;

        #! the time that the message has in all
        date limit;
    }

    constructor(Socket sock, date limit) {
        self.sock = sock;
        self.limit = limit;
        deadline = now_us() + limit;
    }

    #! Reads what has arrived
    /** @return the text of the message when it is complete

        @throw SOCKET-CLOSED the connection was closed before the message was complete
        @throw SOCKET-TIMEOUT the message was not complete in time
        @throw CMD-ERROR the size of the message is invalid
    */
    *string read() {
        # one byte at a time: a read that ends after a part of its data closes the socket, and one without a size would
        # take what follows the message
        while (sock.isDataAvailable(0)) {
            data += sock.recvBinary(1, 0);
            if (!exists size && data.size() == SizeBytes) {
                size = get_word_64(data);
                if (size < 1 || size > JavaScriptProgramProxy::MaxFirstMessageSize) {
                    throw "CMD-ERROR", sprintf("the first message of a connection has %d bytes; expecting 1 to %d",
                        size, JavaScriptProgramProxy::MaxFirstMessageSize);
                }
            } else if (exists size && data.size() == SizeBytes + size) {
                return binary_to_string(data.substr(SizeBytes), "UTF-8");
            }
        }
        if (now_us() >= deadline) {
            throw "SOCKET-TIMEOUT", sprintf("the first message of a connection was not complete after %y (%d bytes "
                "arrived)", limit, data.size());
        }
    }

    #! Returns the poll descriptor of the connection
    hash<SocketPollInfo> getPollInfo() {
        return <SocketPollInfo>{
            "events": SOCK_POLLIN,
            "socket": sock,
        };
    }

    #! Closes the connection
    close() {
        try {
            sock.close();
        } catch () {
        }
    }

    #! Returns the time until the first of the messages must be complete, in milliseconds; -1 if there is none
    static int getPollTimeout(list<FirstMessageReader> readers) {
        if (!readers) {
            return -1;
        }
        int ms = (min((map $1.deadline, readers)) - now_us()).durationMilliseconds();
        # rounded up, so that the time has passed when the poll ends
        return ms < 0 ? 0 : ms + 1;
    }

    #! Returns the list with room for another connection
    /** The oldest connection that has sent nothing is closed if the list is full, or the oldest one if all have sent a
        part of their message

        @param readers the connections in the order of their arrival
        @param max the most connections
    */
    static list<FirstMessageReader> makeRoom(list<FirstMessageReader> readers, int max) {
        while (readers.size() >= max) {
            FirstMessageReader oldest = (select readers, !$1.data)[0] ?? readers[0];
            TSAI::error("Proxy connection: %d connections have not sent their first message completely; closing the "
                "oldest one (%d bytes arrived)", readers.size(), oldest.data.size());
            oldest.close();
            readers = select readers, $1 != oldest;
        }
        return readers;
    }
}

#! The control of an event listener thread of a JavaScriptProgramProxy
/** Each listener thread has its own, so that a thread that ends by itself never removes the pipe or the stop flag of
    a listener started after it (module-v8#298)
*/
class EventListenerControl {
    public {
        #! the end of the pipe that the listener thread polls
        ReadOnlyFile read;

        #! the end of the pipe that stop() writes to
        File write;

        #! the poll descriptor of the read end
        hash<SocketPollInfo> info;

        #! set when the listener is told to stop
        bool exit;

        #! the TID of the listener thread
        int tid;

        #! generation ID this listener belongs to
        int gen_id;

        #! child PID this listener belongs to
        int child_pid;

        #! per-listener join counter (decremented by eventListenerThread() on_exit)
        Counter done(1);
    }

    constructor(*int gid, *int pid) {
        gen_id = gid ?? 0;
        child_pid = pid ?? 0;
        hash<PipeInfo> pipe = File::getPipe();
        read = pipe.read;
        write = pipe.write;
        info = <SocketPollInfo>{
            "events": SOCK_POLLIN,
            "socket": read,
        };
    }

    #! Tells the listener thread to stop and wakes it up
    stop() {
        exit = True;
        try {
            # also in a thread that was stopped, or the listener thread would not end; the write does not wait, as
            # the pipe is empty
            defer_thread_cancel(sub () { write.write("."); });
        } catch (hash<ExceptionInfo> ex) {
            # not expected: both ends of the pipe are open while this object exists, and the pipe holds far more
            # than the bytes of the stops
            TSAI::error("Error waking up the event listener thread TID %d: %s", tid, TSAI::getExceptionText(ex));
        }
    }
}

class RetryCounter {
    public {
        #! Maximum number of child restarts for a single command before giving up
        /** Bounds the SOCKET-NOT-OPEN / dead-child restart path so that a command that
            deterministically breaks the command channel (e.g. the lazy-init first-call
            latency on a \c webhook_register) fails after this many restarts instead of
            respawning the child process forever at 100% CPU.
        */
        const MaxRestarts = 3;
    }

    private {
        int restarts;
    }

    #! Returns @ref True if the child may still be restarted for the current command
    bool canRestart() {
        return restarts < MaxRestarts;
    }

    restart() {
        ++restarts;
    }
}
}
