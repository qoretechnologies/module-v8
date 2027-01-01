# -*- mode: qore; indent-tabs-mode: nil -*-
#! Qore TypeScriptActionInterface module definition

/*  JavaScriptThreadProcessPool.qc Copyright 2024 - 2026 Qore Technologies, s.r.o.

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
#! JavaScript thread process pool class
public class JavaScriptThreadProcessPool {
    public {
        #! The number of child processes that the pool starts at once, and that stay when they are unused
        const MinProcesses = 1;
    }

    # the lock is shared by every pool and proxy of the process, and the maps hold the proxies of every caller: not
    # visible to a subclass (qoretechnologies/qore#7185)
    private:internal {
        # atomic lock (shared immutable lock owned by JavaScriptProgramProxy)
        static Mutex m = JavaScriptProgramProxy::getGlobalLock();

        # thread map: TID -> proxy unique ID
        hash<string, string> tmap;

        # active proxy cache: proxy unique ID -> cache info
        hash<string, hash<ProxyCacheInfo>> amap;

        # the inactive proxies, and the thread that ends the child processes of those that stay unused
        IdleProxies idle(m, MinProcesses);

        # the places of the event sources, which can have a limit
        EventSourcePlaces places(m);
    }

    #! Creates the object
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the pool's
        processes run the calls of trusted code
    */
    constructor() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use the TypeScript action process pool");
        JavaScriptProgramProxy::init(m);

        # start the minimum number of processes
        Queue q();
        background preallocate(q, MinProcesses);
        if (*hash<ExceptionInfo> ex = q.get()) {
            throw ex.err, ex.desc, ex.arg;
        }
        # the last step: the destructor, which ends the thread, does not run if the constructor fails
        idle.start();
    }

    #! Destroys the object
    /** The thread that ends unused child processes is waited for first; when it ends a child then, that child has ended
        before the others are ended

        In a child process created with \c fork(), that thread does not exist, and nothing is waited for
    */
    destructor() {
        if (amap) {
            TSAI::error("Shutting down the process thread pool with active processes: %y; expect further errors",
                keys amap);
        }
        # also when the thread of unused child processes cannot be ended
        on_exit JavaScriptProgramProxy::shutdown();
        idle.stop();
    }

    #! Acquires a proxy for an API call
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code
    */
    JavaScriptProgramProxy get(*code setup) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use the TypeScript action process pool");
        int tid = gettid();
        # the unique proxy key
        *string pkey;
        if (pkey = tmap{tid}) {
            return amap{pkey}.p;
        }

        hash<ProxyCacheInfo> info;

        m.lock();
        on_exit m.unlock();
        info = getUnused();
        info.tid = tid;
        pkey = info.p.uniqueHash();
        # add to active map
        amap{pkey} = info;
        tmap{tid} = pkey;
        return info.p;
    }

    #! Releases a proxy for an API call
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code
    */
    release(JavaScriptProgramProxy p) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use the TypeScript action process pool");
        giveBack(p);
    }

    #! Gives a proxy back to the pool, also when the thread is cancelled
    /** The proxy can be used by any thread again: a command that ended without its complete reply has ended the child
    */
    private:internal giveBack(JavaScriptProgramProxy p) {
        defer_thread_cancel(sub () {
            AutoLock al(m);
            releaseIntern(p);
        });
    }

    #! Makes an active proxy an unused one; called with the lock held
    /** @param p the proxy
        @param place gets the place of the event source of the proxy, if given; otherwise the place is given up
    */
    private:internal releaseIntern(JavaScriptProgramProxy p, *EventSourcePlace place) {
        string pkey = p.uniqueHash();
        # each user of a proxy gives it back once: a thread has one proxy at a time, and an event source one observer
        ASSERT(exists amap{pkey});
        hash<ProxyCacheInfo> info = remove amap{pkey};
        # the proxy of an event source or a search belongs to no thread
        if (exists info.tid) {
            remove tmap{info.tid};
            remove info.tid;
        }
        if (remove info.event_source) {
            if (place) {
                place.keep(places);
            } else {
                places.giveUp();
            }
        }
        idle.add(info);
    }

    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code
    */
    *hash<auto> searchRecords(string app, string id, string conn_name, hash<auto> conn_opts, int block_size,
            *hash<DataProviderExpression> where_cond, hash<auto> search_options, *hash<DataContextInfo> options,
            *date call_limit) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use the TypeScript action process pool");
        JavaScriptProgramProxy proxy;
        {
            AutoLock al(m);
            # this proxy is not dedicated to any TID; it's only for bulk searches
            hash<ProxyCacheInfo> info = getUnused();
            # add to active map
            amap{info.p.uniqueHash()} = info;
            proxy = info.p;
        }
        on_error giveBack(proxy);
        *int repeated;
        *hash<auto> rv = proxy.searchRecords(app, id, conn_name, conn_opts, block_size, where_cond, search_options,
            options, call_limit, \repeated);
        if (!rv.firstValue().lsize()) {
            m.lock();
            on_exit m.unlock();
            releaseIntern(remove proxy);
        }
        return {
            "rv": rv,
            "proxy": proxy,
            # the number of records of a short page given again that ended the search (qoretechnologies/qore#10000)
            "repeated": repeated,
        };
    }

    #! Releases a search
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code
    */
    releaseSearch(JavaScriptProgramProxy proxy, string id) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use the TypeScript action process pool");
        # also when the release fails or the thread is cancelled: the search has ended with its child then
        on_exit defer_thread_cancel(sub () {
            AutoLock al(m);
            string pkey = proxy.uniqueHash();
            # a proxy that is not in use has been given back already
            if (*hash<ProxyCacheInfo> info = remove amap{pkey}) {
                idle.add(info);
            }
        });
        proxy.releaseSearch(id);
    }

    #! Sets up a proxy as an event data source
    /** Each running event source has a proxy, and so a child process, of its own: event sources of the same action can
        have different connections, options and positions, also when they start with the same ones
        (qoretechnologies/qore#9908)

        An event source has a place from the start of its setup until its release has returned, also while its child
        process is started again; the number of places can have a limit (see
        @ref TypeScriptActionInterface::TypeScriptActionInterface::setMaxEventSources() "setMaxEventSources()")

        @param observable the provider that gets the events
        @param app the name of the app
        @param action the name of the action
        @param key the key of the event
        @param options the options of the event function
        @param commit the object with which the event listener stores the checkpoints of the provider
        @param place the place that @ref releaseEventSource() kept for this event source, if any

        @return the proxy of the event source, for @ref releaseEventSource()

        @throw EVENT-SOURCE-LIMIT-ERROR as many event sources run as the limit allows; nothing has been registered or
        started.  The argument of the exception is a hash with the keys \c limit and \c running
        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code
    */
    JavaScriptProgramProxy setupEventSource(Observable observable, string app, string action, string key,
            *hash<DataContextInfo> options, *TypeScriptEventCheckpointCommit commit,
            *EventSourcePlace place) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use the TypeScript action process pool");
        JavaScriptProgramProxy proxy;
        {
            AutoLock al(m);
            # taken before the lock is released to create a proxy: no other event source gets the place meanwhile
            if (!place || !place.use(places)) {
                places.take();
            }
            hash<ProxyCacheInfo> info;
            {
                # with the lock held in each case
                on_error places.giveUp();
                info = getUnused();
            }
            # this proxy is not dedicated to any TID; it's only for events
            info.event_source = True;
            # add to active map
            amap{info.p.uniqueHash()} = info;
            proxy = info.p;
        }
        # also when the thread is cancelled
        on_error defer_thread_cancel(sub () {
            AutoLock al(m);
            releaseIntern(proxy);
        });
        proxy.setupEventSource(observable, app, action, key, options, commit);
        return proxy;
    }

    #! Releases a proxy as an event source
    /** The event is released in the child process of the proxy, which waits for the event function to return, at most
        for \a release_timeout; when it has not returned by then, the child process is terminated, and
        \c EVENT-RELEASE-TIMEOUT is raised.  The proxy is returned to the pool in either case; its next command starts a
        new child.  See @ref JavaScriptProgramProxy::releaseEventSourceLocked()

        @param proxy the proxy of the event source
        @param observable the observer to remove
        @param key the key of the event
        @param in_listener True if called by the event listener thread of the proxy
        @param release_timeout the time to wait for the event function to return; if not given, the time that a
        proxy waits for the reply to any command other than a call or a search (90 seconds); see
        @ref JavaScriptProgramProxy::getReleaseTimeout()
        @param place gets the place of the event source if the release succeeds, so that no other event source can take
        it until the caller has started this one again or has given the place up; without it, or when the release fails,
        the place is free when the release returns

        @throw EVENT-RELEASE-TIMEOUT the event function did not return within \a release_timeout; the child process
        has been terminated
        @throw EVENT-RELEASE-ERROR \a release_timeout is not positive; nothing has been released
        @throw EVENT-ERROR the event or the observer is not registered with \a proxy; nothing has been released
        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code
    */
    releaseEventSource(JavaScriptProgramProxy proxy, Observable observable, string key, *bool in_listener,
            *timeout release_timeout, *EventSourcePlace place) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use the TypeScript action process pool");
        # checked before anything is released
        JavaScriptProgramProxy::getReleaseTimeout(release_timeout);
        # also when the thread is cancelled: the caller has given up the proxy, so no other thread could release it
        defer_thread_cancel(sub () { m.lock(); });
        on_exit m.unlock();

        # with the lock held in each case
        on_success releaseIntern(proxy, place);
        # an event or an observer that the proxy does not have is refused before anything is released: the proxy can run
        # the event source of another provider then.  After any other error the event source is gone, and its child has
        # been ended
        on_error if ($1.err != "EVENT-ERROR") {
            releaseIntern(proxy);
        }
        proxy.releaseEventSourceLocked(observable, key, in_listener, release_timeout);
    }

    #! Sets the code that the thread that ends unused child processes calls in debug mode (for tests)
    /** The hook is called without a lock held, with a stage and, unless noted, the PID of the child process:
        - \c "ending": before the child is ended; its proxy is no longer in the pool
        - \c "ended": when the child has ended
        - \c "stopping": without a PID, by the destructor of a pool, which has told the thread to end and waits for it

        @param hook the code to call, or @ref nothing to remove it

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static setTestIdleHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action process pools");
        IdleProxies::test_hook = hook;
    }

    private:internal preallocate(Queue q, int num) {
        try {
            m.lock();
            on_exit m.unlock();
            for (int i = 0; i < num; ++i) {
                idle.add(getNew());
            }
        } catch (hash<ExceptionInfo> ex) {
            q.push(ex);
        }
        q.push();
    }

    #! Returns an unused proxy, which belongs to no thread, or a new one; called with the lock held
    /** The lock is released while a new proxy is created
    */
    private:internal hash<ProxyCacheInfo> getUnused() {
        if (*hash<ProxyCacheInfo> info = idle.take()) {
            return info;
        }
        return getNew();
    }

    #! Returns a new proxy, which belongs to no thread; called with the lock held, which is released meanwhile
    private:internal hash<ProxyCacheInfo> getNew() {
        # do not create the proxy object with the lock locked; each thread will need its own object in any case
        m.unlock();
        # also when the thread is cancelled: the caller releases the lock
        # in code of the module: a call reference to builtin code is refused if the caller may not control threads
        on_exit defer_thread_cancel(sub () { m.lock(); });

        return <ProxyCacheInfo>{
            "p": new JavaScriptProgramProxy(),
        };
    }
}

#! The unused proxies of a pool, and the thread that ends the child processes of those that stay unused
/** A proxy is here only while no call, search or event source uses it, from its return to the pool on.  An event source
    has a proxy also when it gets no events, and while it is set up, restarted or released, so its child is never ended
    by this thread.

    The thread has a reference to this object only, and not to the pool, whose destructor ends it.  It waits until the
    earliest time at which a proxy has been unused for the idle time, without a limit if there is none, and is woken
    when that can change.  The proxy that was used last is given out first, so that the others can reach the idle time.

    The methods are called with the global lock held if nothing else is given
*/
class IdleProxies {
    public {
        #! Test hook called in debug mode; see JavaScriptThreadProcessPool::setTestIdleHook()
        static *code test_hook;
    }

    private:internal {
        #! The objects whose threads run: unique hash -> object
        static hash<string, IdleProxies> all = {};

        #! The global lock
        Mutex m;

        #! Signalled when the time until which the thread waits can have changed
        Condition cond();

        #! The unused proxies in the order of their last use: proxy unique ID -> cache info
        hash<string, hash<ProxyCacheInfo>> proxies = {};

        #! The number of proxies that stay
        int keep;

        #! True when the thread is told to end
        bool stopped = False;

        #! Counts the thread
        Counter running();

        #! The process of the thread
        int pid = getpid();
    }

    #! Creates the object without a thread
    /** @param m the global lock
        @param keep the number of proxies that stay, however long they are unused
    */
    constructor(Mutex m, int keep) {
        self.m = m;
        self.keep = keep;
    }

    #! Starts the thread; called without the lock
    start() {
        AutoLock al(m);
        running.inc();
        on_error running.dec();
        background run();
        all{self.uniqueHash()} = self;
    }

    #! Tells the thread to end and waits for it; called without the lock
    /** The wait has no limit if the thread ends a child process whose event listener thread is still in the code of an
        observer, as for the end of any proxy

        In a child process created with \c fork(), the lock is not acquired, as a thread of the parent could have held
        it when the process was copied, and nothing is waited for
    */
    stop() {
        if (pid != getpid()) {
            remove all{self.uniqueHash()};
            return;
        }
        defer_thread_cancel(sub () {
            {
                AutoLock al(m);
                stopped = True;
                remove all{self.uniqueHash()};
                cond.broadcast();
            }
            @debug {
                if (*code hook = test_hook) {
                    hook("stopping");
                }
            }
            running.waitForZero();
        });
    }

    #! Wakes the threads of all objects of this process, as the idle time has changed; called without the lock
    static wakeAll() {
        foreach hash<auto> i in (all.pairIterator()) {
            i.value.wake();
        }
    }

    #! Wakes the thread, which reads the idle time again; called without the lock
    /** An object of the parent of a process created with \c fork() has no thread, and its lock is not acquired
    */
    private:internal wake() {
        if (pid == getpid()) {
            AutoLock al(m);
            cond.broadcast();
        }
    }

    #! Adds a proxy, which is unused from now on
    add(hash<ProxyCacheInfo> info) {
        info.atime = clock_get_monotonic_us();
        proxies{info.p.uniqueHash()} = info;
        # the thread waits without a limit while there is no more than the number that stays; otherwise it waits for a
        # proxy that has been unused for longer
        if (proxies.size() == keep + 1) {
            cond.signal();
        }
    }

    #! Removes the proxy that was used last and returns it, if there is any
    *hash<ProxyCacheInfo> take() {
        if (!proxies) {
            return;
        }
        string pkey = proxies.lastKey();
        hash<ProxyCacheInfo> info = remove proxies{pkey};
        remove info.atime;
        return info;
    }

    #! The thread; called without the lock
    /** Its cancellation is deferred: the pool tells it when to end
    */
    private:internal run() {
        defer_thread_cancel(\runIntern());
    }

    #! Ends one child process after the other until the thread is told to end
    private:internal runIntern() {
        on_exit running.dec();
        while (*JavaScriptProgramProxy proxy = waitForExpired()) {
            int child_pid;
            try {
                child_pid = proxy.getInfo()."proxy-pid";
            } catch (hash<ExceptionInfo> ex) {
                # only the messages need it
                TSAI::debug("no PID of an unused TypeScript proxy process: %s", TSAI::getExceptionText(ex));
            }
            # an error ends neither the thread nor the end of further child processes
            try {
                @debug {
                    if (*code hook = test_hook) {
                        hook("ending", child_pid);
                    }
                }
                # destroyed here: another reference, such as that of a listener thread, would only delay the end.  The
                # destructor waits for the event listener thread of the proxy, which can still be in the code of an
                # observer that stopped the event source
                delete proxy;
                TSAI::info("Ended the unused TypeScript proxy process PID %d", child_pid);
                @debug {
                    if (*code hook = test_hook) {
                        hook("ended", child_pid);
                    }
                }
            } catch (hash<ExceptionInfo> ex) {
                # a proxy whose destructor runs in another thread is ended there
                if (ex.err != "DOUBLE-DELETE-EXCEPTION" && ex.err != "OBJECT-ALREADY-DELETED") {
                    TSAI::error("Error ending the unused TypeScript proxy process PID %y: %s", child_pid,
                        TSAI::getExceptionText(ex));
                }
            }
        }
    }

    #! Waits for a proxy that has been unused for the idle time, and removes it; called without the lock
    /** @return the proxy, which no other thread can get any more, or @ref nothing when the thread is told to end
    */
    private:internal *JavaScriptProgramProxy waitForExpired() {
        AutoLock al(m);
        while (!stopped) {
            int idle_us = TsaiProcessState::Internal.getChildIdleTimeout().durationMicroseconds();
            if (!idle_us || proxies.size() <= keep) {
                cond.wait(m);
                continue;
            }
            # the first one has been unused for the longest time
            string pkey = proxies.firstKey();
            int wait_us = proxies{pkey}.atime + idle_us - clock_get_monotonic_us();
            if (wait_us <= 0) {
                hash<ProxyCacheInfo> info = remove proxies{pkey};
                # a proxy that JavaScriptProgramProxy::shutdown() has deleted is read as nothing
                if (*JavaScriptProgramProxy proxy = info.p) {
                    return proxy;
                }
                continue;
            }
            # rounded up, as a wait of 0 has no limit
            cond.wait(m, (wait_us + 999) / 1000);
        }
    }
}

#! The places of the event sources of a pool
/** An event source has a place from the start of its setup until its release has returned.  The methods are called with
    the global lock held
*/
class EventSourcePlaces {
    private:internal {
        #! The global lock
        Mutex m;

        #! The number of places that are taken
        int taken = 0;
    }

    constructor(Mutex m) {
        self.m = m;
    }

    #! Returns the global lock
    Mutex getLock() {
        return m;
    }

    #! Takes a place
    /** @throw EVENT-SOURCE-LIMIT-ERROR as many places are taken as the limit allows
    */
    take() {
        int limit = TsaiProcessState::Internal.getMaxEventSources();
        if (limit && taken >= limit) {
            throw "EVENT-SOURCE-LIMIT-ERROR", sprintf("%d event source%s already, and the limit of this process is %d; "
                "stop one of them or raise the limit", taken, taken == 1 ? " runs" : "s run", limit), {
                    "limit": limit,
                    "running": taken,
                };
        }
        ++taken;
    }

    #! Gives a place up
    giveUp() {
        ASSERT(taken > 0);
        --taken;
    }
}

#! Holds the place of an event source between its release and its next start, when its provider starts it again
/** The object belongs to one thread, which gives the place up if it does not start the event source
*/
class EventSourcePlace {
    private:internal {
        #! The places of the pool that released the event source, if the place is held
        *EventSourcePlaces places;
    }

    #! Holds a place that is taken; called with the global lock held
    keep(EventSourcePlaces places) {
        ASSERT(!self.places);
        self.places = places;
    }

    #! Hands the place over to an event source that is started, if it is a place of the same pool
    /** Called with the global lock held

        @return True if the event source has the place now; False if it needs one of its own
    */
    bool use(EventSourcePlaces places) {
        if (self.places != places) {
            return False;
        }
        remove self.places;
        return True;
    }

    #! Gives the place up if it is still held; called without the lock
    giveUp() {
        if (places) {
            # also when the thread is cancelled
            defer_thread_cancel(sub () {
                AutoLock al(places.getLock());
                EventSourcePlaces held = remove places;
                held.giveUp();
            });
        }
    }
}
}

namespace Priv {
hashdecl ProxyCacheInfo {
    #! Assigned TID; NOTHING when inactive, and for the proxy of an event source or a search
    int tid;

    #! Start of the time without use on the monotonic clock, in microseconds; NOTHING when active
    int atime;

    #! True if an event source has the proxy, and so a place; NOTHING otherwise
    bool event_source;

    #! The proxy object
    JavaScriptProgramProxy p;
}
}
