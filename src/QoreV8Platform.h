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

    //! Adds the end mark of an isolate that is about to be registered
    DLLLOCAL void addEndMark(v8::Isolate* isolate);

    //! Returns the task runner that checks the end mark of the isolate
    DLLLOCAL std::shared_ptr<v8::TaskRunner> getTaskRunner(v8::Isolate* isolate,
            std::shared_ptr<v8::TaskRunner> runner);
};

#endif
