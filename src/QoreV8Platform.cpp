/* -*- mode: c++; indent-tabs-mode: nil -*- */
/** @file QoreV8Platform.cpp the platform of V8 and Node.js in the module */
/*
    QoreV8Platform.cpp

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

#include "QoreV8Platform.h"

#include <cassert>
#include <utility>

// the functions of a task runner that take a task take its location since V8 12.9
#if V8_MAJOR_VERSION == 12 && V8_MINOR_VERSION < 9
#define QORE_V8_TASK_LOCATION(loc)
#else
#define QORE_V8_TASK_LOCATION(loc) , loc
#endif

namespace {
// the release tasks of the page pool that exist, for tests in debug builds (see QoreV8ReleaseTaskKeeper::getState())
std::atomic<int64_t> release_tasks_alive{0};

//! A foreground task that is not run once the program of its isolate has ended
/** The posted task is destroyed with this object, whether it was run or not
*/
class EndMarkTask : public v8::Task {
public:
    EndMarkTask(std::unique_ptr<v8::Task> task, std::shared_ptr<const QoreV8EndMark> mark, bool release_task)
            : task(std::move(task)), mark(std::move(mark)), release_task(release_task) {
        if (release_task) {
            release_tasks_alive.fetch_add(1, std::memory_order_relaxed);
        }
    }

    ~EndMarkTask() override {
        if (release_task) {
            release_tasks_alive.fetch_sub(1, std::memory_order_relaxed);
        }
    }

    void Run() override {
        if (!mark->get()) {
            task->Run();
        }
    }

    //! Returns true if the task has the form of the release task of the page pool
    bool isReleaseTask() const {
        return release_task;
    }

private:
    std::unique_ptr<v8::Task> task;
    std::shared_ptr<const QoreV8EndMark> mark;
    //! true if the task has the form of the release task of the page pool; counted in all versions of V8
    bool release_task;
};

//! The task of a worker thread that runs the kept release task (see QoreV8ReleaseTaskKeeper)
class RunKeptReleaseTask : public v8::Task {
public:
    explicit RunKeptReleaseTask(std::shared_ptr<QoreV8ReleaseTaskKeeper> keeper) : keeper(std::move(keeper)) {
    }

    void Run() override {
        keeper->runKept();
    }

private:
    std::shared_ptr<QoreV8ReleaseTaskKeeper> keeper;
};

// the state of the disposal of an isolate by this thread (see QoreV8DisposeScope)
thread_local v8::Isolate* disposed_isolate = nullptr;
thread_local bool disposed_kept = false;

//! The foreground task runner of an isolate: its tasks check the end mark before they run
class EndMarkTaskRunner : public v8::TaskRunner {
public:
    EndMarkTaskRunner(std::shared_ptr<v8::TaskRunner> runner, std::shared_ptr<const QoreV8EndMark> mark,
            v8::Isolate* isolate, QoreV8Platform& platform)
            : runner(std::move(runner)), mark(std::move(mark)), isolate(isolate), platform(platform) {
    }

    bool IdleTasksEnabled() override {
        return runner->IdleTasksEnabled();
    }

    bool NonNestableTasksEnabled() const override {
        return runner->NonNestableTasksEnabled();
    }

    bool NonNestableDelayedTasksEnabled() const override {
        return runner->NonNestableDelayedTasksEnabled();
    }

protected:
    void PostTaskImpl(std::unique_ptr<v8::Task> task,
            [[maybe_unused]] const v8::SourceLocation& location) override {
        runner->PostTask(wrap(std::move(task)) QORE_V8_TASK_LOCATION(location));
    }

    void PostNonNestableTaskImpl(std::unique_ptr<v8::Task> task,
            [[maybe_unused]] const v8::SourceLocation& location) override {
        runner->PostNonNestableTask(wrap(std::move(task)) QORE_V8_TASK_LOCATION(location));
    }

    void PostDelayedTaskImpl(std::unique_ptr<v8::Task> task, double delay_in_seconds,
            [[maybe_unused]] const v8::SourceLocation& location) override {
        // the release task of the page pool runs in a worker thread (qoretechnologies/qore#10405); it is wrapped
        // too, so that it is not run once the program of its isolate has ended
        std::unique_ptr<v8::Task> wrapped = std::make_unique<EndMarkTask>(std::move(task), mark,
            QoreV8ReleaseTaskKeeper::isReleaseTaskPost(isolate, delay_in_seconds));
        if (platform.getReleaseTaskKeeper().take(wrapped, platform)) {
            return;
        }
        runner->PostDelayedTask(std::move(wrapped), delay_in_seconds QORE_V8_TASK_LOCATION(location));
    }

    void PostNonNestableDelayedTaskImpl(std::unique_ptr<v8::Task> task, double delay_in_seconds,
            [[maybe_unused]] const v8::SourceLocation& location) override {
        runner->PostNonNestableDelayedTask(wrap(std::move(task)),
            delay_in_seconds QORE_V8_TASK_LOCATION(location));
    }

    // Node's platform has no idle tasks (see IdleTasksEnabled()), so there are none to check
    void PostIdleTaskImpl(std::unique_ptr<v8::IdleTask> task,
            [[maybe_unused]] const v8::SourceLocation& location) override {
        runner->PostIdleTask(std::move(task) QORE_V8_TASK_LOCATION(location));
    }

private:
    std::shared_ptr<v8::TaskRunner> runner;
    std::shared_ptr<const QoreV8EndMark> mark;
    //! the isolate of the runner
    v8::Isolate* isolate;
    //! the platform, which lives longer than the isolates and their runners
    QoreV8Platform& platform;

    std::unique_ptr<v8::Task> wrap(std::unique_ptr<v8::Task> task) const {
        return std::make_unique<EndMarkTask>(std::move(task), mark, false);
    }
};
}

QoreV8Platform::QoreV8Platform(std::unique_ptr<node::MultiIsolatePlatform> platform)
        : platform(std::move(platform)) {
    assert(this->platform);
}

std::shared_ptr<QoreV8EndMark> QoreV8Platform::getEndMark(v8::Isolate* isolate) {
    std::lock_guard<std::mutex> guard(marks_lock);
    auto i = marks.find(isolate);
    assert(i != marks.end());
    // a mark that nothing sets, for an isolate that is not registered: its tasks run as on Node's platform
    return i == marks.end() ? std::make_shared<QoreV8EndMark>() : i->second;
}

void QoreV8Platform::addEndMark(v8::Isolate* isolate) {
    auto mark = std::make_shared<QoreV8EndMark>();
    std::lock_guard<std::mutex> guard(marks_lock);
    [[maybe_unused]] bool inserted = marks.emplace(isolate, std::move(mark)).second;
    assert(inserted);
}

std::shared_ptr<v8::TaskRunner> QoreV8Platform::getTaskRunner(v8::Isolate* isolate,
        std::shared_ptr<v8::TaskRunner> runner) {
    if (!runner) {
        return runner;
    }
    return std::make_shared<EndMarkTaskRunner>(std::move(runner), getEndMark(isolate), isolate, *this);
}

QoreV8DisposeScope::QoreV8DisposeScope(v8::Isolate* isolate)
        : outer_isolate(disposed_isolate), outer_kept(disposed_kept) {
    disposed_isolate = isolate;
    disposed_kept = false;
}

QoreV8DisposeScope::~QoreV8DisposeScope() {
    disposed_isolate = outer_isolate;
    disposed_kept = outer_kept;
}

v8::Isolate* QoreV8DisposeScope::getIsolate() {
    return disposed_isolate;
}

bool QoreV8DisposeScope::markKept() {
    if (disposed_kept) {
        return false;
    }
    disposed_kept = true;
    return true;
}

bool QoreV8ReleaseTaskKeeper::isReleaseTaskPost(v8::Isolate* target, double delay) {
    v8::Isolate* disposed = QoreV8DisposeScope::getIsolate();
    return disposed && disposed != target && delay == ReleaseTaskDelay;
}

bool QoreV8ReleaseTaskKeeper::take([[maybe_unused]] std::unique_ptr<v8::Task>& task,
        [[maybe_unused]] QoreV8Platform& platform) {
#ifdef QORE_V8_KEEP_RELEASE_TASK
    // only a post of the exact form is taken: to another isolate, with the delay of the release task, while this
    // thread disposes of an isolate
    if (!static_cast<EndMarkTask*>(task.get())->isReleaseTask()) {
        return false;
    }
    // the sources read post one release task for each disposal; a second one is forwarded
    if (!QoreV8DisposeScope::markKept()) {
        assert(false);
        return false;
    }
    std::unique_ptr<v8::Task> old;
    bool post = false;
    {
        std::lock_guard<std::mutex> guard(lock);
        old = std::move(kept);
        kept = std::move(task);
        ++taken;
        if (old) {
            ++replaced;
        }
        if (!pending) {
            pending = true;
            post = true;
        }
    }
    // the task that is replaced is destroyed after the lock is released: its destructor takes the lock of its task
    // manager; the newer task frees its pages
    old.reset();
    if (post) {
        platform.postDelayedWorkerTask(std::make_unique<RunKeptReleaseTask>(shared_from_this()), ReleaseTaskDelay);
    }
    return true;
#else
    return false;
#endif
}

bool QoreV8ReleaseTaskKeeper::runKept() {
    std::unique_ptr<v8::Task> task;
    {
        std::lock_guard<std::mutex> guard(lock);
        task = std::move(kept);
        // a release task that is taken from now on posts a new task of a worker thread; the newest one is run now,
        // also if its own delay has not ended yet: its pages are freed earlier then
        pending = false;
        if (task) {
            ++run_count;
            ++running;
        }
    }
    if (!task) {
        return false;
    }
    {
        // the run ends when the task is destroyed, also if the task raises an exception
        struct RunEnd {
            QoreV8ReleaseTaskKeeper& keeper;
            std::unique_ptr<v8::Task>& task;
            ~RunEnd() {
                // destroyed outside the lock: its destructor takes the lock of its task manager
                task.reset();
                std::lock_guard<std::mutex> guard(keeper.lock);
                if (!--keeper.running) {
                    keeper.idle.notify_all();
                }
            }
        } run_end{*this, task};
        task->Run();
    }
    return true;
}

void QoreV8ReleaseTaskKeeper::waitIdle() {
    std::unique_lock<std::mutex> guard(lock);
    idle.wait(guard, [this] () { return !running; });
}

void QoreV8ReleaseTaskKeeper::getState(int& kept_count, int& pending_count, int& running_count, int64_t& taken_count,
        int64_t& replaced_count, int64_t& run, int64_t& alive) {
    std::lock_guard<std::mutex> guard(lock);
    // read with the lock held: a task that runKept() runs is in "running" until it has been destroyed
    alive = release_tasks_alive.load(std::memory_order_relaxed);
    running_count = running;
    kept_count = kept ? 1 : 0;
    pending_count = pending ? 1 : 0;
    taken_count = taken;
    replaced_count = replaced;
    run = run_count;
}

void QoreV8Platform::postDelayedWorkerTask(std::unique_ptr<v8::Task> task, double delay_in_seconds) {
    PostDelayedTaskOnWorkerThreadImpl(v8::TaskPriority::kUserVisible, std::move(task), delay_in_seconds,
        v8::SourceLocation::Current());
}

void QoreV8Platform::runInWorkerThread(std::unique_ptr<v8::Task> task) {
    // DrainTasks() of Node.js 24 waits only for the tasks with this priority
    PostTaskOnWorkerThreadImpl(v8::TaskPriority::kUserBlocking, std::move(task), v8::SourceLocation::Current());
}

bool QoreV8Platform::FlushForegroundTasks(v8::Isolate* isolate) {
    return platform->FlushForegroundTasks(isolate);
}

void QoreV8Platform::DrainTasks(v8::Isolate* isolate) {
    platform->DrainTasks(isolate);
}

void QoreV8Platform::RegisterIsolate(v8::Isolate* isolate, struct uv_loop_s* loop) {
    addEndMark(isolate);
    platform->RegisterIsolate(isolate, loop);
}

void QoreV8Platform::RegisterIsolate(v8::Isolate* isolate, node::IsolatePlatformDelegate* delegate) {
    addEndMark(isolate);
    platform->RegisterIsolate(isolate, delegate);
}

void QoreV8Platform::UnregisterIsolate(v8::Isolate* isolate) {
    platform->UnregisterIsolate(isolate);
    // the tasks and the task runners that are left have their own reference to the mark
    std::lock_guard<std::mutex> guard(marks_lock);
    marks.erase(isolate);
}

void QoreV8Platform::AddIsolateFinishedCallback(v8::Isolate* isolate, void (*callback)(void*), void* data) {
    platform->AddIsolateFinishedCallback(isolate, callback, data);
}

v8::PageAllocator* QoreV8Platform::GetPageAllocator() {
    return platform->GetPageAllocator();
}

v8::ThreadIsolatedAllocator* QoreV8Platform::GetThreadIsolatedAllocator() {
    return platform->GetThreadIsolatedAllocator();
}

#if V8_MAJOR_VERSION == 12 && V8_MINOR_VERSION < 9
v8::ZoneBackingAllocator* QoreV8Platform::GetZoneBackingAllocator() {
    return platform->GetZoneBackingAllocator();
}
#endif

void QoreV8Platform::OnCriticalMemoryPressure() {
    platform->OnCriticalMemoryPressure();
}

int QoreV8Platform::NumberOfWorkerThreads() {
    return platform->NumberOfWorkerThreads();
}

#if V8_MAJOR_VERSION < 13
std::shared_ptr<v8::TaskRunner> QoreV8Platform::GetForegroundTaskRunner(v8::Isolate* isolate) {
    return getTaskRunner(isolate, platform->GetForegroundTaskRunner(isolate));
}
#endif

std::shared_ptr<v8::TaskRunner> QoreV8Platform::GetForegroundTaskRunner(v8::Isolate* isolate,
        v8::TaskPriority priority) {
    return getTaskRunner(isolate, platform->GetForegroundTaskRunner(isolate, priority));
}

bool QoreV8Platform::IdleTasksEnabled(v8::Isolate* isolate) {
    return platform->IdleTasksEnabled(isolate);
}

std::unique_ptr<v8::ScopedBlockingCall> QoreV8Platform::CreateBlockingScope(v8::BlockingType blocking_type) {
    return platform->CreateBlockingScope(blocking_type);
}

#if V8_MAJOR_VERSION > 14 || (V8_MAJOR_VERSION == 14 && V8_MINOR_VERSION >= 6)
std::unique_ptr<v8::ScopedBoostablePriority> QoreV8Platform::CreateBoostablePriorityScope() {
    return platform->CreateBoostablePriorityScope();
}
#endif

double QoreV8Platform::MonotonicallyIncreasingTime() {
    return platform->MonotonicallyIncreasingTime();
}

int64_t QoreV8Platform::CurrentClockTimeMilliseconds() {
    return platform->CurrentClockTimeMilliseconds();
}

double QoreV8Platform::CurrentClockTimeMillis() {
    return platform->CurrentClockTimeMillis();
}

double QoreV8Platform::CurrentClockTimeMillisecondsHighResolution() {
    return platform->CurrentClockTimeMillisecondsHighResolution();
}

v8::Platform::StackTracePrinter QoreV8Platform::GetStackTracePrinter() {
    return platform->GetStackTracePrinter();
}

v8::TracingController* QoreV8Platform::GetTracingController() {
    return platform->GetTracingController();
}

void QoreV8Platform::DumpWithoutCrashing() {
    platform->DumpWithoutCrashing();
}

v8::HighAllocationThroughputObserver* QoreV8Platform::GetHighAllocationThroughputObserver() {
    return platform->GetHighAllocationThroughputObserver();
}

std::unique_ptr<v8::JobHandle> QoreV8Platform::CreateJobImpl(v8::TaskPriority priority,
        std::unique_ptr<v8::JobTask> job_task, const v8::SourceLocation& location) {
    return platform->CreateJob(priority, std::move(job_task), location);
}

void QoreV8Platform::PostTaskOnWorkerThreadImpl(v8::TaskPriority priority, std::unique_ptr<v8::Task> task,
        const v8::SourceLocation& location) {
#if V8_MAJOR_VERSION < 13
    switch (priority) {
        case v8::TaskPriority::kBestEffort:
            platform->CallLowPriorityTaskOnWorkerThread(std::move(task), location);
            break;
        case v8::TaskPriority::kUserVisible:
            platform->CallOnWorkerThread(std::move(task), location);
            break;
        case v8::TaskPriority::kUserBlocking:
            platform->CallBlockingTaskOnWorkerThread(std::move(task), location);
            break;
    }
#else
    platform->PostTaskOnWorkerThread(priority, std::move(task), location);
#endif
}

void QoreV8Platform::PostDelayedTaskOnWorkerThreadImpl([[maybe_unused]] v8::TaskPriority priority,
        std::unique_ptr<v8::Task> task, double delay_in_seconds, const v8::SourceLocation& location) {
#if V8_MAJOR_VERSION < 13
    // the only priority that V8 posts delayed tasks with
    assert(priority == v8::TaskPriority::kUserVisible);
    platform->CallDelayedOnWorkerThread(std::move(task), delay_in_seconds, location);
#else
    platform->PostDelayedTaskOnWorkerThread(priority, std::move(task), delay_in_seconds, location);
#endif
}
