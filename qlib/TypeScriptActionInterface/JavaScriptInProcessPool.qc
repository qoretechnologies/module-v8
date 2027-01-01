# -*- mode: qore; indent-tabs-mode: nil -*-
#! Qore TypeScriptActionInterface module definition

/*  JavaScriptInProcessPool.qc Copyright 2026 Qore Technologies, s.r.o.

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
#! Information about an in-process program instance in the pool
public hashdecl InProcessProgramInfo {
    #! The JavaScript program instance
    JavaScriptProgram pgm;

    #! Map from original acmap keys to this program's closures
    hash<string, code> call_map;

    #! Unique ID for this program
    string id;

    #! Assigned thread ID (NOTHING when idle)
    *int tid;

    #! Last access time (NOTHING when active)
    *date atime;

    #! Event source count
    int ecount = 0;
}

#! The state of a program of an in-process pool; module-internal
hashdecl InProcessProgramState {
    #! True while a thread has the program
    bool in_use = False;

    #! True after a call in the program has reached its time limit
    bool retired = False;
}

#! In-process pool of JavaScriptProgram instances for concurrent access
/** This class manages a pool of identical JavaScriptProgram instances that allows concurrent thread access
    without IPC overhead. Programs are created on demand when all existing programs are busy, up to an
    optional maximum size. When the maximum is reached, threads wait for a program to become available.

    A call that a thread makes while it runs another call of the pool has a program of its own; it does not wait, as the
    first call would not end, and so it can get a program beyond the maximum size, which is not kept.
*/
public class JavaScriptInProcessPool {
    public {
        #! Minimum number of pre-allocated programs
        const MinPrograms = 1;
    }

    # not readable by subclasses: the pool runs the calls of trusted code (qoretechnologies/qore#6749)
    private:internal {
        #! Pool mutex
        Mutex m();

        #! Condition variable for threads waiting when pool is at max size
        Condition cond();

        #! Thread map: TID -> program unique ID
        hash<string, string> tmap;

        #! Active programs: unique ID -> InProcessProgramInfo
        hash<string, hash<InProcessProgramInfo>> amap;

        #! Idle programs: unique ID -> InProcessProgramInfo
        hash<string, hash<InProcessProgramInfo>> imap;

        #! Number of threads waiting for a program to become available
        int waiting = 0;

        #! Called when a thread starts waiting for a program; see @ref setWaitObserver()
        *code<nothing(int)> wait_observer;

        #! Number of programs currently being created (to enforce max_size during concurrent creation)
        int creating = 0;

        #! The JavaScriptProgramPool used to create new programs
        JavaScriptProgramPool pool;

        #! Maximum pool size (NOTHING = unlimited)
        *int max_size;

        #! Shutdown flag
        bool shutdown_flag = False;

        #! The programs of all in-process pools by their unique ID; protected by \c programs_lock
        static hash<string, hash<InProcessProgramState>> programs = {};

        #! Protects \c programs; it can be acquired with the lock of a pool held, not the other way around
        static Mutex programs_lock();

        #! Gives the method to the module's own code
        static bool internal_set = TsaiProcessState::setInternal({
            "retirePoolProgram": \JavaScriptInProcessPool::retireProgram(),
            "poolRunsInThread": \JavaScriptInProcessPool::runsInThread(),
            "poolWake": \JavaScriptInProcessPool::wake(),
        });
    }

    #! Creates the pool with at least MinPrograms pre-allocated
    /** @param pool the JavaScriptProgramPool used to create new programs
        @param max_size optional maximum number of programs in the pool; NOTHING = unlimited

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the programs of
        the pool run the catalogue that trusted
        code loaded
    */
    constructor(JavaScriptProgramPool pool, *int max_size) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action in-process pool");
        self.pool = pool;
        self.max_size = max_size;

        # pre-allocate minimum number of programs
        for (int i = 0; i < MinPrograms; ++i) {
            hash<InProcessProgramInfo> info = createProgramIntern();
            imap{info.id} = info;
        }
        TSAI::info("JavaScriptInProcessPool: created with %d pre-allocated program(s), max_size: %y",
            MinPrograms, max_size);
    }

    #! Shuts down the pool and deletes all programs
    destructor() {
        shutdownIntern();
    }

    #! Signals shutdown and wakes all waiting threads
    /** Can be called while threads are still executing methods on this object.
        After calling shutdown(), any thread blocked in get() will throw POOL-SHUTDOWN,
        and new calls to get() will also throw POOL-SHUTDOWN.

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the pool runs the
        calls of trusted code, and the
        module's in-process server is process-wide
    */
    shutdown() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action in-process pool");
        shutdownIntern();
    }

    #! Signals shutdown and wakes all waiting threads
    private:internal shutdownIntern() {
        *hash<string, hash<InProcessProgramInfo>> idle;
        *hash<string, hash<InProcessProgramInfo>> active;
        # also when the thread is cancelled: the waiting threads would wait for ever
        defer_thread_cancel(sub () {
            AutoLock al(m);
            shutdown_flag = True;
            idle = remove imap;
            active = remove amap;
            remove tmap;
            if (waiting) {
                cond.broadcast();
            }
        });
        if (active) {
            TSAI::error("JavaScriptInProcessPool: shutting down with %d active program(s)", active.size());
        }
        JavaScriptInProcessPool::forget(keys idle);
        JavaScriptInProcessPool::forget(keys active);
        # the programs are deleted here, without the lock
    }

    #! Returns True if the pool can create a program (must be called with mutex locked)
    private:internal bool hasRoom() {
        return !exists max_size || amap.size() + creating < max_size;
    }

    #! Sets a callback that is called each time a thread has to wait for a program
    /** A thread waits in @ref get() when the pool has reached its maximum size and no program is idle.  The
        callback is called in that thread, with the pool's lock held, just before the thread waits, with the number
        of threads that are then waiting, including the calling thread; when any other thread next acquires the
        pool's lock, the calling thread is waiting.  The callback must return quickly and must not call methods of
        the pool; an exception it raises is raised by @ref get(), and the thread does not wait.

        @param observer the callback, or @ref nothing to remove it

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the callback
        runs in the threads of trusted code

        @par Example:
        @code{.py}
# detect when two threads are waiting for a program
Counter waiting(2);
pool.setWaitObserver(sub (int count) { waiting.dec(); });
        @endcode
    */
    setWaitObserver(*code<nothing(int)> observer) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action in-process pool");
        m.lock();
        on_exit m.unlock();

        wait_observer = observer;
    }

    #! Returns a unique hash for the pool (for DataProvider shutdown handler registration)
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the pool runs
        the calls of trusted code
    */
    string uniqueHash() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action in-process pool");
        return TsaiProcessState::Internal.poolUniqueHash(pool) + "-inprocess";
    }

    #! Acquires a program for the calling thread
    /** If the calling thread already has a program assigned, returns it.
        Otherwise, takes an idle program, waits for one to become available (if at max size),
        or creates a new one.

        @return the program info for the calling thread
    */
    hash<InProcessProgramInfo> get() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action in-process pool");
        m.lock();
        on_exit m.unlock();

        # check if this thread already has a program
        if (!shutdown_flag && (*string pkey = tmap{gettid()})) {
            return amap{pkey};
        }
        # not nothing: only a stopped event function gets no program
        return cast<hash<InProcessProgramInfo>>(acquireIntern(False));
    }

    #! Acquires a program for one call
    /** A call that a thread makes while it has a program or runs code of one, for example from the observer of an event
        that an event function raises, gets a program of its own: code of the first one is running, and waits for the
        call.  After the function's first wait, that code runs in another thread than the one that made the call.  As
        the first program is not released before the nested call has ended, such a call never waits for a program: it
        gets a new one if none is idle, also beyond the maximum size; releaseIntern() does not keep it then

        @param stopped for an event function: see acquireIntern()

        @return the program, or nothing if the event function was stopped while the thread waited for a program
    */
    private:internal *hash<InProcessProgramInfo> acquireForCall(*code stopped) {
        m.lock();
        on_exit m.unlock();

        return acquireIntern(hasProgram(), stopped);
    }

    #! Returns True if the thread has a program or runs code of one (must be called with mutex locked)
    private:internal bool hasProgram() {
        if (tmap{gettid()}) {
            return True;
        }
        foreach hash<InProcessProgramInfo> info in (amap.iterator()) {
            if (info.pgm.isRunningInThread()) {
                return True;
            }
        }
        return False;
    }

    #! Returns True if the thread has a program of the pool or runs code of one, for the module's own code
    private:internal static bool runsInThread(JavaScriptInProcessPool pool) {
        AutoLock al(pool.m);
        return pool.hasProgram();
    }

    #! Takes a program for the calling thread (must be called with mutex locked)
    /** @param nested True if the thread has a program already, which stays the one that get() returns
        @param stopped called with this pool before each wait, and after it; if it returns True, the thread takes no
        program.  The stop wakes the waiting threads with wake(), which needs the lock that is held here from this
        check to the wait: it cannot come in between

        @return the program, or nothing if \a stopped has returned True
    */
    private:internal *hash<InProcessProgramInfo> acquireIntern(bool nested, *code stopped) {
        if (shutdown_flag) {
            throw "POOL-SHUTDOWN", "In-process pool is shutting down";
        }

        if (!nested && !imap && !hasRoom()) {
            # at max size (including in-flight creations); wait until a program is released, or until there is room
            # for a new one because a creation failed
            ++waiting;
            on_exit --waiting;
            # a thread that is cancelled just after it was woken passes the wake-up on
            on_error cond.signal();
            # the start of an event function does not wait for a place, which its caller can hold: it returns now.  Told
            # with the lock held that decides that there is none; the provider's lock, which this takes, is never held
            # when that of a pool is acquired
            TsaiProcessState::Internal.endEventStart();
            if (wait_observer) {
                wait_observer(waiting);
            }
            bool ended = False;
            while (!shutdown_flag && !(ended = stopped && stopped(self)) && !imap && !hasRoom()) {
                cond.wait(m);
            }
            if (shutdown_flag) {
                throw "POOL-SHUTDOWN", "In-process pool shut down while waiting for program";
            }
            if (ended) {
                # a place that has become free, and for which this thread may have been woken, is for another one
                cond.signal();
                return;
            }
        }

        hash<InProcessProgramInfo> info;
        string pkey;

        if (imap) {
            # take from idle map
            pkey = imap.firstKey();
            info = remove imap{pkey};
            remove info.atime;
        } else {
            # create a new program (release mutex during creation)
            # track in-flight creations so max_size is enforced across concurrent creators
            ++creating;
            try {
                {
                    m.unlock();
                    # also when the thread is cancelled: the code below needs the lock
                    on_exit defer_thread_cancel(sub () { m.lock(); });
                    info = createProgramIntern();
                }
            } catch () {
                # on_exit m.lock() has already re-acquired the mutex
                --creating;
                # wake a waiter so it can retry creation now that creating has dropped
                if (waiting) {
                    cond.signal();
                }
                rethrow;
            }
            --creating;
            # mutex is re-acquired here
            if (shutdown_flag) {
                throw "POOL-SHUTDOWN", "In-process pool shut down during program creation";
            }
            pkey = info.id;
        }

        if (!nested) {
            info.tid = gettid();
            tmap{info.tid} = pkey;
        }
        amap{pkey} = info;
        JavaScriptInProcessPool::setInUse(info, True);
        return info;
    }

    #! Wakes all threads that wait for a program of the pool; for the module's own code
    /** Each looks again if it can go on: only the thread of an event function that was stopped ends its wait, and the
        others wait on.  The caller must not hold the lock of a provider: a waiting thread acquires it with the lock of
        the pool held
    */
    private:internal static wake(JavaScriptInProcessPool pool) {
        AutoLock al(pool.m);
        if (pool.waiting) {
            pool.cond.broadcast();
        }
    }

    #! Releases a program back to the idle pool
    /** Must be called after get() when the caller is done with the program.
        Safe to call after shutdown() — the call is a no-op if the program is no longer in the active map.

        @param info the program info returned by get()
    */
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the pool runs
        the calls of trusted code, and a program released by another caller would be given to others while in use
    */
    release(hash<InProcessProgramInfo> info) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action in-process pool");
        # also when the thread is cancelled: a program that is not given back is lost to all other threads
        defer_thread_cancel(sub () {
            AutoLock al(m);
            releaseIntern(info);
        });
    }

    #! Releases a program back to the idle pool (must be called with mutex locked)
    private:internal releaseIntern(hash<InProcessProgramInfo> info) {
        string pkey = info.id;
        if (!amap{pkey}) {
            return;
        }
        remove amap{pkey};
        if (info.tid) {
            remove tmap{info.tid};
        }
        remove info.tid;
        # also ends a program that was taken out of use, if it is not kept
        JavaScriptInProcessPool::setInUse(info, False);
        # the program of a nested call can be beyond the maximum size
        if (exists max_size && (amap.size() + imap.size() + creating >= max_size)) {
            JavaScriptInProcessPool::forget((pkey,));
            return;
        }
        info.atime = now_us();
        imap{pkey} = info;

        if (waiting) {
            cond.signal();
        }
    }

    #! Core dispatch method: acquires a program, executes the call, and releases
    /** @param api the async call info (from the global acmap)
        @param args optional arguments to pass to the call

        @return the result of the call
    */
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the pool runs
        the calls of trusted code in the full runtime
    */
    auto execCall(hash<AsyncCallInfo> api, *softlist<auto> args) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use a TypeScript action in-process pool");
        *hash<InProcessProgramInfo> acquired = acquireForCall(api.unlimited ? _ts_event_stopped : NOTHING);
        if (!acquired) {
            # an event function that was stopped before it was called
            return;
        }
        hash<InProcessProgramInfo> info = acquired;
        # also in a thread that was cancelled: the program would stay in use
        on_exit defer_thread_cancel(\release(), info);

        # a program that was terminated, also after the result of its last call was known, refuses every call
        if (info.pgm.isTerminated()) {
            info = replaceProgram(info);
        }

        # look up the equivalent closure for this pooled program
        *code pooled_call = info.call_map{api.key};
        if (!pooled_call) {
            # an app that the master catalogue loads on demand is loaded into this program at its first call here
            pooled_call = loadApp(\info, api);
        }
        if (!pooled_call) {
            throw "POOL-CALL-ERROR", sprintf("No pooled closure for key %y in program %y; known keys: %y",
                api.key, info.id, keys info.call_map);
        }

        # build a modified AsyncCallInfo with the pooled closure
        hash<AsyncCallInfo> pooled_api = api;
        pooled_api.async_call = pooled_call;

        return TsaiProcessState::Internal.execAsyncValueDirect(TypeScriptActionInterfacePriv::getLogger(),
            pooled_api, args);
    }

    #! Loads the app of a call into the program of the calling thread, if the master catalogue loads it on demand
    /** The calls of the app are kept with the program, so that the app is loaded once in each program.  If the load
        fails, the program keeps the calls that it had, and the next call of the app tries again.

        @param info the program info returned by get(); its call map gets the calls of the app
        @param api the call

        @return the call in the program, or @ref nothing if the app is not loaded on demand or has no such call
    */
    private:internal *code loadApp(reference<hash<InProcessProgramInfo>> info, hash<AsyncCallInfo> api) {
        *hash<string, code> calls = TypeScriptActionInterfacePriv::loadAppIntoPoolProgram(pool, info.pgm, api.app);
        if (!calls) {
            return;
        }
        info.call_map += calls;
        {
            # the program is the calling thread's until it is released: a call that this thread makes meanwhile gets
            # it from the active map
            AutoLock al(m);
            if (amap{info.id}) {
                amap{info.id}.call_map = info.call_map;
            }
        }
        return info.call_map{api.key};
    }

    #! Replaces the terminated program of the calling thread with a new one
    /** The new program takes the place of the terminated one, so that the size of the pool stays the same.  If it
        cannot be created, the terminated program stays in its place, and the next call that gets it replaces it.

        @param info the program info returned by get()

        @return the info of the new program, which is assigned to the calling thread
    */
    private:internal hash<InProcessProgramInfo> replaceProgram(hash<InProcessProgramInfo> info) {
        TSAI::info("JavaScriptInProcessPool: replacing a program that was terminated");
        hash<InProcessProgramInfo> new_info = createProgramIntern();
        if (info.tid) {
            new_info.tid = info.tid;
        }

        m.lock();
        on_exit m.unlock();

        if (shutdown_flag) {
            throw "POOL-SHUTDOWN", "In-process pool shut down during program creation";
        }
        remove amap{info.id};
        amap{new_info.id} = new_info;
        if (new_info.tid) {
            tmap{new_info.tid} = new_info.id;
        }
        JavaScriptInProcessPool::forget((info.id,));
        JavaScriptInProcessPool::setInUse(new_info, True);
        return new_info;
    }

    #! Sets if a thread has the program; one that was taken out of use meanwhile is terminated when it is released
    /** Also in a cancelled thread: the program would be lost to all other threads otherwise
    */
    private:internal static setInUse(hash<InProcessProgramInfo> info, bool in_use) {
        defer_thread_cancel(sub () {
            AutoLock al(programs_lock);
            # a program is known from its first use until its pool replaces it or is shut down
            if (!programs{info.id}) {
                programs{info.id} = <InProcessProgramState>{};
            }
            programs{info.id}.in_use = in_use;
            if (!in_use && programs{info.id}.retired) {
                info.pgm.terminate();
            }
        });
    }

    #! Removes the state of programs that no pool has any more
    private:internal static forget(*softlist<string> ids) {
        defer_thread_cancel(sub () {
            AutoLock al(programs_lock);
            map remove programs{$1}, ids;
        });
    }

    #! Takes a program of a pool out of use after a call in it has reached its time limit
    /** The program is terminated, so that no code that the call left in it goes on, at once or, if a thread has it,
        when that thread releases it; the next call that gets it replaces it (see execCall()).  A search whose records
        come from the program ends with an error

        @param pgm the program of the call

        @return @ref False if the program is not that of a pool
    */
    private:internal static bool retireProgram(JavaScriptProgram pgm) {
        string id = pgm.uniqueHash();
        # also in a cancelled thread: the program would be used again otherwise
        return defer_thread_cancel(bool sub () {
            AutoLock al(programs_lock);
            if (!programs{id}) {
                return False;
            }
            programs{id}.retired = True;
            if (!programs{id}.in_use) {
                pgm.terminate();
            }
            return True;
        });
    }

    #! Creates a new program with closures captured via clone mode
    private:internal hash<InProcessProgramInfo> createProgramIntern() {
        TSAI::info("JavaScriptInProcessPool: creating new program");
        date start = now_us();

        # Set clone mode to capture closures
        PoolCloneModeHelper clone_helper();
        JavaScriptProgram new_pgm = pool.createProgramForPool();
        *hash<string, code> closures = PoolCloneModeHelper::getClosures();

        TSAI::info("JavaScriptInProcessPool: created new program in %y with %d closure(s)",
            now_us() - start, closures.size());

        string id = new_pgm.uniqueHash();
        return <InProcessProgramInfo>{
            "pgm": new_pgm,
            "call_map": closures ?? {},
            "id": id,
        };
    }
}
}
