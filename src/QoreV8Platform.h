/* -*- mode: c++; indent-tabs-mode: nil -*- */
/** @file QoreV8Platform.h the platform of V8 and Node.js in the module */
/*
    QoreV8Platform.h

    Qore Programming Language

    Copyright 2026 Qore Technologies, s.r.o.

    This library is free software; you can redistribute it and/or
    modify it under the terms of the GNU Lesser General Public
    License as published by the Free Software Foundation; either
    version 2.1 of the License, or (at your option) any later version.

    This library is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
    Lesser General Public License for more details.

    You should have received a copy of the GNU Lesser General Public
    License along with this library; if not, write to the Free Software
    Foundation, Inc., 51 Franklin St, Fifth Floor, Boston, MA  02110-1301  USA
*/

#ifndef _QORE_V8_PLATFORM_H
#define _QORE_V8_PLATFORM_H

#include "v8-module.h"

#include <v8-platform.h>
#include <v8-version.h>

#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <map>
#include <memory>
#include <mutex>

//! The end mark of a program, shared by the program and the tasks of its isolate
/** The mark is set once and never cleared: a program that has ended is not used again, and it has an isolate of its own
*/
class QoreV8EndMark {
public:
    //! Marks the program as ended; can be called from any thread
    DLLLOCAL void set() {
        ended.store(true, std::memory_order_release);
    }

    //! Returns true if the program has ended
    DLLLOCAL bool get() const {
        return ended.load(std::memory_order_acquire);
    }

private:
    std::atomic<bool> ended{false};
};

// The versions of V8 whose sources were read for the release task of the page pool (qoretechnologies/qore#10405):
// V8 13.6 of Node.js 24 (deps/v8/src/heap/page-pool.cc, PagePool::ReleaseOnTearDown()).  With any other version the
// task is forwarded to Node's platform as any other task, and test/js-release-task.qtest fails
#if V8_MAJOR_VERSION == 13 && V8_MINOR_VERSION == 6
#define QORE_V8_KEEP_RELEASE_TASK 1
#endif

class QoreV8Platform;

//! Marks the disposal of an isolate by the module in this thread (qoretechnologies/qore#10405)
/** While an isolate is disposed, V8 moves the pages that it keeps for later use into the pool of its isolate group and
    posts the task that frees them, with a delay of 8 seconds, to the foreground task runner of another isolate of the
    group.  That isolate's task runs only when its program's event loop turns, which an idle program never does: each
    ended program left a task behind.  See QoreV8ReleaseTaskKeeper.

    The scopes can be nested; each one keeps the state of the one around it and restores it when it ends.

    An isolate that Node.js disposes of itself (that of a thread of \c worker_threads) is disposed of without a scope:
    \c node::MultiIsolatePlatform::DisposeIsolate() is not virtual, and \c UnregisterIsolate() comes after the
    teardown of the heap; its release task is forwarded as before
*/
class QoreV8DisposeScope {
public:
    DLLLOCAL explicit QoreV8DisposeScope(v8::Isolate* isolate);
    DLLLOCAL ~QoreV8DisposeScope();

    QoreV8DisposeScope(const QoreV8DisposeScope&) = delete;
    QoreV8DisposeScope& operator=(const QoreV8DisposeScope&) = delete;

    //! Returns the isolate that this thread disposes of, if any
    DLLLOCAL static v8::Isolate* getIsolate();

    //! Notes that the release task of the current disposal was kept; returns false if one was kept already
    DLLLOCAL static bool markKept();

private:
    v8::Isolate* outer_isolate;
    bool outer_kept;
};

//! Keeps the release task of the page pool of V8's isolate group and runs it in a worker thread
/** A delayed foreground task that is posted to the runner of another isolate while the module disposes of an isolate
    in this thread (see QoreV8DisposeScope), with the delay of the release task, is the release task: in the sources of
    the versions of V8 that are read (see \c QORE_V8_KEEP_RELEASE_TASK) it is the only delayed foreground task that is
    posted to another isolate.  Any other task is forwarded to Node's platform.

    Only the newest task is kept: it frees the pages of all earlier ones.  One delayed task of a worker thread runs it
    when its delay has ended; another one is posted only after it.  The release task needs no isolate scope and runs no
    JavaScript; it is a cancelable task of its target isolate, which cancels it when that isolate is disposed, so that
    it does nothing then and can be destroyed in any thread.

    A task that is replaced is destroyed after the lock is released: its destructor takes the lock of its isolate's
    task manager.  Nothing is run or waited for while a task is taken, as V8 holds the locks of the page pool and of
    the isolate group then
*/
class QoreV8ReleaseTaskKeeper : public std::enable_shared_from_this<QoreV8ReleaseTaskKeeper> {
public:
    //! The delay of the release task in the sources that are read
    static constexpr double ReleaseTaskDelay = 8.0;

    //! Returns true if a delayed foreground task that is posted now has the form of the release task
    /** @param target the isolate of the runner that the task is posted to
        @param delay the delay of the task
    */
    DLLLOCAL static bool isReleaseTaskPost(v8::Isolate* target, double delay);

    //! Takes a task if it is the release task
    /** @param task the wrapped task (see isReleaseTaskPost()); it is moved from only if the task is taken
        @param platform posts the task of the worker thread

        @return true if the task was taken, false if the caller must forward it
    */
    DLLLOCAL bool take(std::unique_ptr<v8::Task>& task, QoreV8Platform& platform);

    //! Runs the kept task, if any; called by the task of the worker thread, and by tests in debug builds
    /** A task whose target program has ended does nothing when it is run (see EndMarkTask); it is counted as run all
        the same: \c run counts the tasks that were taken out to be run, not the pages that were freed

        @return true if a task was run
    */
    DLLLOCAL bool runKept();

    //! Waits until no task is being run by runKept(), for tests in debug builds
    /** The wait ends when the run that is in progress, in a worker thread, has run and destroyed its task
    */
    DLLLOCAL void waitIdle();

    //! The state, for tests in debug builds
    /** \c alive is the number of tasks of the form of the release task that exist, kept or not, in any version of V8;
        it is read with the lock held, so a task that runKept() runs is in \c running until it is destroyed
    */
    DLLLOCAL void getState(int& kept, int& pending, int& running, int64_t& taken, int64_t& replaced, int64_t& run,
            int64_t& alive);

private:
    //! protects the other members; a leaf lock: nothing is run or destroyed while it is held
    std::mutex lock;
    //! the newest release task
    std::unique_ptr<v8::Task> kept;
    //! true while a task of a worker thread is posted to run the kept task
    bool pending = false;
    //! the number of tasks that runKept() is running or destroying (0 or 1, except in tests)
    int running = 0;
    //! signalled when \c running becomes 0
    std::condition_variable idle;
    //! the numbers of tasks that were taken, replaced by a newer one, and run
    int64_t taken = 0;
    int64_t replaced = 0;
    int64_t run_count = 0;
};

//! The platform of V8 and Node.js in the module: Node's own platform, whose foreground tasks end with their program
/** V8 posts the work that must be done on the thread of an isolate as foreground tasks, ex: the steps of an async
    WebAssembly compilation.  The event loop and \c DrainTasks() take them from the queue and run them.

    The tasks belong to the program of the isolate, but not to a call of the program.

    Each foreground task checks the mark of its isolate directly before it runs: once the mark is set, the task is
    taken from the queue without being run.  New tasks are accepted at any time.  A task is destroyed where Node's
    platform destroys it, whether it was run or not; the wrapper adds only a reference to the mark to it, so that its
    own part can be destroyed in any thread, with and without the isolate's lock.

    Everything else is forwarded to Node's platform.  All virtual functions of the base classes are overridden, also
    those that have a default implementation, as V8 would get the default instead of the function of Node's platform.
    The isolates of Node's worker threads are registered here too; no mark is ever set for them.
*/
class QoreV8Platform : public node::MultiIsolatePlatform {
public:
    DLLLOCAL explicit QoreV8Platform(std::unique_ptr<node::MultiIsolatePlatform> platform);

    //! Returns the end mark of a registered isolate; for any other isolate a new mark that is never set
    DLLLOCAL std::shared_ptr<QoreV8EndMark> getEndMark(v8::Isolate* isolate);

    //! Runs a task in a worker thread of the platform; DrainTasks() waits for it
    DLLLOCAL void runInWorkerThread(std::unique_ptr<v8::Task> task);

    //! Returns the keeper of the release task of the page pool (qoretechnologies/qore#10405)
    DLLLOCAL QoreV8ReleaseTaskKeeper& getReleaseTaskKeeper() {
        return *keeper;
    }

    //! Posts a delayed task to a worker thread
    DLLLOCAL void postDelayedWorkerTask(std::unique_ptr<v8::Task> task, double delay_in_seconds);

    // functions of node::MultiIsolatePlatform
    DLLLOCAL bool FlushForegroundTasks(v8::Isolate* isolate) override;
    DLLLOCAL void DrainTasks(v8::Isolate* isolate) override;
    DLLLOCAL void RegisterIsolate(v8::Isolate* isolate, struct uv_loop_s* loop) override;
    DLLLOCAL void RegisterIsolate(v8::Isolate* isolate, node::IsolatePlatformDelegate* delegate) override;
    DLLLOCAL void UnregisterIsolate(v8::Isolate* isolate) override;
    DLLLOCAL void AddIsolateFinishedCallback(v8::Isolate* isolate, void (*callback)(void*), void* data) override;

    // functions of v8::Platform
    DLLLOCAL v8::PageAllocator* GetPageAllocator() override;
    DLLLOCAL v8::ThreadIsolatedAllocator* GetThreadIsolatedAllocator() override;
#if V8_MAJOR_VERSION == 12 && V8_MINOR_VERSION < 9
    DLLLOCAL v8::ZoneBackingAllocator* GetZoneBackingAllocator() override;
#endif
    DLLLOCAL void OnCriticalMemoryPressure() override;
    DLLLOCAL int NumberOfWorkerThreads() override;
#if V8_MAJOR_VERSION < 13
    DLLLOCAL std::shared_ptr<v8::TaskRunner> GetForegroundTaskRunner(v8::Isolate* isolate) override;
#endif
    DLLLOCAL std::shared_ptr<v8::TaskRunner> GetForegroundTaskRunner(v8::Isolate* isolate,
            v8::TaskPriority priority) override;
    DLLLOCAL bool IdleTasksEnabled(v8::Isolate* isolate) override;
    DLLLOCAL std::unique_ptr<v8::ScopedBlockingCall> CreateBlockingScope(v8::BlockingType blocking_type) override;
#if V8_MAJOR_VERSION > 14 || (V8_MAJOR_VERSION == 14 && V8_MINOR_VERSION >= 6)
    DLLLOCAL std::unique_ptr<v8::ScopedBoostablePriority> CreateBoostablePriorityScope() override;
#endif
    DLLLOCAL double MonotonicallyIncreasingTime() override;
    DLLLOCAL int64_t CurrentClockTimeMilliseconds() override;
    DLLLOCAL double CurrentClockTimeMillis() override;
    DLLLOCAL double CurrentClockTimeMillisecondsHighResolution() override;
    DLLLOCAL StackTracePrinter GetStackTracePrinter() override;
    DLLLOCAL v8::TracingController* GetTracingController() override;
    DLLLOCAL void DumpWithoutCrashing() override;
    DLLLOCAL v8::HighAllocationThroughputObserver* GetHighAllocationThroughputObserver() override;

protected:
    DLLLOCAL std::unique_ptr<v8::JobHandle> CreateJobImpl(v8::TaskPriority priority,
            std::unique_ptr<v8::JobTask> job_task, const v8::SourceLocation& location) override;
    DLLLOCAL void PostTaskOnWorkerThreadImpl(v8::TaskPriority priority, std::unique_ptr<v8::Task> task,
            const v8::SourceLocation& location) override;
    DLLLOCAL void PostDelayedTaskOnWorkerThreadImpl(v8::TaskPriority priority, std::unique_ptr<v8::Task> task,
            double delay_in_seconds, const v8::SourceLocation& location) override;

private:
    //! Node's own platform
    std::unique_ptr<node::MultiIsolatePlatform> platform;
    //! protects \c marks; a leaf lock
    std::mutex marks_lock;
    //! the end marks of the registered isolates
    std::map<v8::Isolate*, std::shared_ptr<QoreV8EndMark>> marks;
    //! keeps the release task of the page pool; the runners and the task of the worker thread share it
    std::shared_ptr<QoreV8ReleaseTaskKeeper> keeper = std::make_shared<QoreV8ReleaseTaskKeeper>();

    //! Adds the end mark of an isolate that is about to be registered
    DLLLOCAL void addEndMark(v8::Isolate* isolate);

    //! Returns the task runner that checks the end mark of the isolate
    DLLLOCAL std::shared_ptr<v8::TaskRunner> getTaskRunner(v8::Isolate* isolate,
            std::shared_ptr<v8::TaskRunner> runner);
};

#endif
