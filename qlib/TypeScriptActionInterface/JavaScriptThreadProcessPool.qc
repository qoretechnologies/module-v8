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

        # inactive proxy cache: proxy unique ID -> cache info
        hash<string, hash<ProxyCacheInfo>> imap;

        int max;
        int waiting;
        Condition cond();
    }

    #! Creates the object
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the pool's
        processes run the calls of trusted code
    */
    constructor() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use the TypeScript action process pool");
        JavaScriptProgramProxy::init(m);

        # start 3 processes in parallel
        Queue q();
        background preallocate(q, MinProcesses);
        if (*hash<ExceptionInfo> ex = q.get()) {
            throw ex.err, ex.desc, ex.arg;
        }
    }

    #! Destroys the object
    destructor() {
        if (amap) {
            TSAI::error("Shutting down the process thread pool with active processes: %y; expect further errors",
                keys amap);
        }
        JavaScriptProgramProxy::shutdown();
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
        if (imap) {
            # get proxy key
            pkey = imap.firstKey();
            # remove from inactive map
            info = remove imap{pkey};
            remove info.atime;
            info.tid = tid;
        } else {
            info = getProxyIntern(tid, \pkey);
        }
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

    private:internal releaseIntern(JavaScriptProgramProxy p) {
        string pkey = p.uniqueHash();
        hash<ProxyCacheInfo> info = remove amap{pkey};
        # the proxy of an event source or a search belongs to no thread
        if (exists info.tid) {
            remove tmap{info.tid};
            remove info.tid;
        }
        info.atime = now_us();
        imap{pkey} = info;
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
            # unique proxy key
            string pkey;
            hash<ProxyCacheInfo> info;
            # take a proxy from the idle map, if any
            if (imap) {
                # get proxy key
                pkey = imap.firstKey();
                # remove from inactive map
                info = remove imap{pkey};
                remove info.atime;
            } else {
                info = getProxyIntern(gettid(), \pkey);
                # this proxy is not dedicated to any TID; it's only for bulk searches
                remove info.tid;
                pkey = info.p.uniqueHash();
            }
            # add to active map
            amap{pkey} = info;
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
                info.atime = now_us();
                imap{pkey} = info;
            }
        });
        proxy.releaseSearch(id);
    }

    #! Sets up a proxy as an event data source
    /** Each running event source has a proxy, and so a child process, of its own: event sources of the same action can
        have different connections, options and positions, also when they start with the same ones
        (qoretechnologies/qore#9908)

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code
    */
    JavaScriptProgramProxy setupEventSource(Observable observable, string app, string action, string key,
            *hash<DataContextInfo> options, *TypeScriptEventCheckpointCommit commit) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use the TypeScript action process pool");
        JavaScriptProgramProxy proxy;
        {
            AutoLock al(m);
            # unique proxy key
            string pkey;
            hash<ProxyCacheInfo> info;
            # take a proxy from the idle map, if any
            if (imap) {
                # get proxy key
                pkey = imap.firstKey();
                # remove from inactive map
                info = remove imap{pkey};
                remove info.atime;
            } else {
                info = getProxyIntern(gettid(), \pkey);
                # this proxy is not dedicated to any TID; it's only for events
                remove info.tid;
                pkey = info.p.uniqueHash();
            }
            # add to active map
            amap{pkey} = info;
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

        @throw EVENT-RELEASE-TIMEOUT the event function did not return within \a release_timeout; the child process
        has been terminated
        @throw EVENT-RELEASE-ERROR \a release_timeout is not positive; nothing has been released
        @throw EVENT-ERROR the event or the observer is not registered with \a proxy; nothing has been released
        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code
    */
    releaseEventSource(JavaScriptProgramProxy proxy, Observable observable, string key, *bool in_listener,
            *timeout release_timeout) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("use the TypeScript action process pool");
        # checked before anything is released
        JavaScriptProgramProxy::getReleaseTimeout(release_timeout);
        AutoLock al(m);

        # with the lock held in each case
        on_success releaseIntern(proxy);
        # an event or an observer that the proxy does not have is refused before anything is released: the proxy can run
        # the event source of another provider then.  After any other error the event source is gone, and its child has
        # been ended
        on_error if ($1.err != "EVENT-ERROR") {
            releaseIntern(proxy);
        }
        proxy.releaseEventSourceLocked(observable, key, in_listener, release_timeout);
    }

    private:internal preallocate(Queue q, int num) {
        try {
            int tid = gettid();
            m.lock();
            on_exit m.unlock();
            for (int i = 0; i < num; ++i ){
                string pkey;
                hash<ProxyCacheInfo> info = getProxyIntern(tid, \pkey);
                # an idle proxy belongs to no thread
                remove info.tid;
                imap{pkey} = info;
            }
        } catch (hash<ExceptionInfo> ex) {
            q.push(ex);
        }
        q.push();
    }

    private:internal hash<ProxyCacheInfo> getProxyIntern(int tid, reference<string> pkey) {
        # do not create the proxy object with the lock locked; each thread will need its own object in any case
        m.unlock();
        # also when the thread is cancelled: the caller releases the lock
        # in code of the module: a call reference to builtin code is refused if the caller may not control threads
        on_exit defer_thread_cancel(sub () { m.lock(); });

        hash<ProxyCacheInfo> info = <ProxyCacheInfo>{
            "p": new JavaScriptProgramProxy(),
            "tid": tid,
        };
        pkey = info.p.uniqueHash();
        return info;
    }
}
}

namespace Priv {
hashdecl ProxyCacheInfo {
    #! Assigned TID; NOTHING when inactive
    int tid;

    #! Last access time; NOTHING when active
    date atime;

    #! The proxy object
    JavaScriptProgramProxy p;
}
}