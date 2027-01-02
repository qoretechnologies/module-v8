/* -*- mode: c++; indent-tabs-mode: nil -*- */
/** @file QoreV8Program.cpp defines the QoreV8Program class */
/*
    QoreV8Program.qpp

    Qore Programming Language

    Copyright 2024 - 2026 Qore Technologies, s.r.o.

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

#include "QC_JavaScriptObject.h"
#include "QC_JavaScriptPromise.h"
#include "QC_JavaScriptEntryLimit.h"
#include "QoreV8Program.h"
#include "QoreV8StackLocationHelper.h"
#include "QoreV8NamespaceWrapper.h"
#include "QoreV8ClassWrapper.h"
#include "QoreV8Environment.h"
#include "QoreV8Stdio.h"
#include "restricted-bootstrap.js.h"

// with default visibility; see v8-module.h
#pragma GCC visibility push(default)
#include <qore/QoreSandboxManager.h>
#pragma GCC visibility pop

#include <uv.h>
#include <poll.h>
#include <v8-cppgc.h>
#include <cppgc/heap-statistics.h>
#ifdef DEBUG
#include <cppgc/allocation.h>
#include <cppgc/garbage-collected.h>
#include <cppgc/persistent.h>
#include <cppgc/visitor.h>
#endif

#include <algorithm>
#include <iterator>
#include <set>
#include <vector>
#include <string>
#include <memory>
#include <climits>
#include <cmath>

QoreThreadLock QoreV8Program::global_lock;
QoreV8Program::pset_t QoreV8Program::pset;
QoreString QoreV8Program::scont("\\n");

#if 0
static void qore_promise_hook(v8::PromiseHookType type, v8::Local<v8::Promise> promise,
            v8::Local<v8::Value> parent_promise) {
    switch(type) {
        case v8::PromiseHookType::kAfter:
            printd(0, "qore_promise_hook() after p: %p pp: %p\n", promise, parent_promise);
            break;
    }
}
#endif

//! the arguments of the environment of a program; their type selects the CreateEnvironment() function below
struct QoreV8EnvironmentArgs {
    const std::vector<std::string>& args;
    const std::vector<std::string>& exec_args;
    node::EnvironmentFlags::Flags flags;
};

//! Creates the environment of a program with the stack limit of the current thread
/** Called by node::CommonEnvironmentSetup::Create() (found by the type of the last argument) with the isolate's lock
    held, after it has created the isolate and the context and before Node runs its bootstrap code, the first
    JavaScript code in the isolate.  V8 derives the limit of a thread that takes the lock from the start of the
    thread's stack and a fixed size (V8's --stack-size), which fits neither a thread that has used more of its stack
    nor a stack at a low address; no code may run with that limit.
*/
static node::Environment* CreateEnvironment(node::IsolateData* isolate_data, v8::Local<v8::Context> context,
        const QoreV8EnvironmentArgs& env_args) {
    QoreV8Program::setStackLimit(context->GetIsolate());
    return node::CreateEnvironment(isolate_data, context, env_args.args, env_args.exec_args, env_args.flags);
}

#ifdef DEBUG
namespace {
//! an object in V8's heap for C++ objects, whose destructor tells when it is finalized; see qore_v8_dbg_cleanup_probe()
class QoreV8CleanupProbe : public cppgc::GarbageCollected<QoreV8CleanupProbe> {
public:
    ~QoreV8CleanupProbe();

    void Trace(cppgc::Visitor*) const {
    }
};

//! the state of the only probe of the process; used with the lock of its isolate, except for the atomic members
struct QoreV8CleanupProbeState {
    cppgc::WeakPersistent<QoreV8CleanupProbe> weak;
    //! keeps the probe until Node.js cleans up the environment
    cppgc::Persistent<QoreV8CleanupProbe> strong;
    //! the isolate until finish_garbage_collection() has run for it
    std::atomic<v8::Isolate*> isolate{nullptr};
    std::atomic<bool> finalized{false};
    //! the probe was not finalized before finish_garbage_collection() ended
    std::atomic<bool> late{false};
    //! no garbage collection has found that the probe is unused when Node.js cleaned up the environment
    std::atomic<bool> missed{false};
    //! Node.js has called the exit functions of the environment, and so forgotten them
    std::atomic<bool> exit_called{false};
};

//! never freed: V8 can finalize the probe at any time
QoreV8CleanupProbeState& probe_state = *new QoreV8CleanupProbeState;

QoreV8CleanupProbe::~QoreV8CleanupProbe() {
    probe_state.late = !probe_state.isolate.load();
    probe_state.finalized = true;
}

//! Allocates until a garbage collection has found that the probe is not used any more
/** Called when Node.js cleans up the environment, with the isolate's lock held; no JavaScript code can run then
*/
void collect_probe(void* arg) {
    v8::Isolate* isolate = static_cast<v8::Isolate*>(arg);
    probe_state.strong.Clear();
    std::vector<v8::Local<v8::Value>> elements(40000, v8::Local<v8::Value>(v8::Null(isolate)));
    // some arrays are kept for a while: V8 releases those that are unused at once without a full collection
    std::vector<v8::Global<v8::Value>> ring(40);
    // the limit is a guard only
    for (int i = 0; probe_state.weak && i < 20000; ++i) {
        v8::HandleScope handle_scope(isolate);
        ring[i % ring.size()].Reset(isolate, v8::Array::New(isolate, elements.data(), elements.size()));
    }
    probe_state.missed = (bool)probe_state.weak;
}
}

void qore_v8_dbg_cleanup_probe(v8::Isolate* isolate, bool in_cleanup) {
    assert(v8::Locker::IsLocked(isolate));
    assert(!probe_state.isolate.load());
    probe_state.finalized = false;
    probe_state.late = false;
    probe_state.missed = false;
    probe_state.exit_called = false;
    probe_state.isolate = isolate;
    QoreV8CleanupProbe* probe
        = cppgc::MakeGarbageCollected<QoreV8CleanupProbe>(isolate->GetCppHeap()->GetAllocationHandle());
    probe_state.weak = probe;
    if (in_cleanup) {
        probe_state.strong = probe;
        node::AddEnvironmentCleanupHook(isolate, collect_probe, isolate);
        node::AtExit(node::GetCurrentEnvironment(isolate->GetCurrentContext()), [](void*) {
            probe_state.exit_called = true;
        }, nullptr);
    }
}

const char* qore_v8_dbg_cleanup_probe_state() {
    if (probe_state.missed) {
        return "not found";
    }
    if (probe_state.finalized) {
        return probe_state.late ? "finalized late" : "finalized";
    }
    if (v8::Isolate* isolate = probe_state.isolate) {
        v8::Locker locker(isolate);
        if (!probe_state.weak) {
            return "unused";
        }
        return probe_state.exit_called ? "used, exit functions called" : "used";
    }
    return "not finalized";
}
#endif

//! Finishes a garbage collection of V8 that is still in progress, while the environment still exists
/** An exit function of the environment (node::AtExit()), called with the isolate's lock held.  It is registered
    directly before the environment is freed, as Node.js can call exit functions earlier.  Only destructors of C++
    objects are run, no JavaScript code.

    V8 has no function of its own for this.  That CppHeap::CollectStatistics() with the detailed level finishes the
    collection first is what V8 does, not a promise of its header: check it with each new version of Node.js
    (js-program-end.qtest does in a Debug build).
*/
static void finish_garbage_collection(void* arg) {
    v8::Isolate* isolate = static_cast<v8::Isolate*>(arg);
    assert(v8::Locker::IsLocked(isolate));
    if (v8::CppHeap* heap = isolate->GetCppHeap()) {
        heap->CollectStatistics(cppgc::HeapStatistics::DetailLevel::kDetailed);
    }
#ifdef DEBUG
    if (probe_state.isolate == isolate) {
        probe_state.isolate = nullptr;
    }
#endif
}

QoreV8Program::QoreV8Program() : save_ref_callback(nullptr) {
    //printd(5, "QoreV8Program::QoreV8Program() this: %p\n", this);
    if (qore_v8_forked_child()) {
        // no environment can be created in a child process created with fork(); the platform's threads do not
        // exist in it; initProgram() raises the exception
        valid = false;
        return;
    }
    if (qore_v8_check_stack(nullptr, QORE_V8_CREATE_STACK_MARGIN)) {
        // no environment is created with too little stack for Node's bootstrap code; initProgram() raises the
        // exception
        valid = false;
        return;
    }
    // Setup up a libuv event loop, v8::Isolate, and Node.js Environment.
    // setup common environment
    std::vector<std::string> errors;
    {
        // Node.js reads the environment while it creates the environment and runs its own bootstrap code, which
        // runs no code of the program
        QoreEnvironmentReadLock env_lock;
        setup = qore_v8_setup_t(node::CommonEnvironmentSetup::Create(platform.get(), &errors,
            QoreV8EnvironmentArgs{init_result->args(), init_result->exec_args(),
                node::EnvironmentFlags::kNoCreateInspector}).release());
    }
    if (!setup) {
        for (const std::string& err : errors) {
            fprintf(stderr, "v8 module init error: %s: %s\n", init_result->args()[0].c_str(), err.c_str());
        }
        valid = false;  // Mark as invalid so initProgram() will fail gracefully
        return;
    }

    isolate = setup->isolate();
    end_mark = platform->getEndMark(isolate);
#if 0
    isolate->SetPromiseHook(qore_promise_hook);
#endif

    isolate->AddNearHeapLimitCallback(heapLimitCallback, this);
    isolate->SetFatalErrorHandler(fatalErrorCallback);
    isolate->SetOOMErrorHandler(oomErrorCallback);
    isolate->SetAbortOnUncaughtExceptionCallback(shouldAbortOnUncaughtException);
    //isolate->SetMicrotasksPolicy(v8::MicrotasksPolicy::kAuto);
    assert(isolate);
    env = setup->env();
    assert(env);

    auto handle = std::make_unique<uv_async_t>();
    if (uv_async_init(setup->event_loop(), handle.get(), [](uv_async_t*) {})) {
        valid = false;
        return;
    }
    uv_unref(reinterpret_cast<uv_handle_t*>(handle.get()));
    loop_wakeup = handle.release();
}

QoreV8Program::QoreV8Program(const QoreString& source_code, const QoreString& source_label, ExceptionSink* xsink)
        : QoreV8Program() {
    assert(source_code.getEncoding() == QCS_UTF8);
    assert(source_label.getEncoding() == QCS_UTF8);

    source = source_code;
    label = source_label;

    initProgram(xsink);
}

QoreV8Program::QoreV8Program(const QoreString& source_code, const QoreString& source_label,
        const QoreHashNode& opts, ExceptionSink* xsink) : QoreV8Program() {
    assert(source_code.getEncoding() == QCS_UTF8);
    assert(source_label.getEncoding() == QCS_UTF8);

    source = source_code;
    label = source_label;
    transpile_ts = opts.getKeyValue("typescript").getAsBool();
    restricted = opts.getKeyValue("restricted").getAsBool();
    if (restricted) {
        conversion_limit.store(QORE_V8_DEFAULT_CONVERSION_LIMIT);
        if (transpile_ts) {
            xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "a restricted program cannot transpile TypeScript");
            valid = false;
            return;
        }
        QoreValue roots = opts.getKeyValue("roots");
        if (roots.getType() != NT_LIST || !roots.get<const QoreListNode>()->size()) {
            xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "a restricted program needs the directories whose "
                "files it may load in the option \"roots\" (a list of strings)");
            valid = false;
            return;
        }
        ConstListIterator li(roots.get<const QoreListNode>());
        while (li.next()) {
            QoreValue v = li.getValue();
            if (QoreStringDataHelper(v).empty()) {
                xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "the option \"roots\" must be a list of "
                    "directory names");
                valid = false;
                return;
            }
            QoreStringValueHelper root(v, QCS_UTF8, xsink);
            if (*xsink) {
                valid = false;
                return;
            }
            restricted_roots.push_back(root->c_str());
        }
        // the code of the host that the program calls
        for (auto [name, code] : {std::pair("bridge", &restricted_bridge),
                std::pair("body_account", &restricted_body_account)}) {
            QoreValue v = opts.getKeyValue(name);
            if (v.isNothing()) {
                continue;
            }
            if (v.getType() != NT_FUNCREF && v.getType() != NT_RUNTIME_CLOSURE) {
                xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "the option \"%s\" must be a call reference or a "
                    "closure", name);
                valid = false;
                return;
            }
            *code = v.get<const ResolvedCallReferenceNode>()->refRefSelf();
        }
        for (auto [name, size] : {std::pair("max_request_size", &restricted_max_request_size),
                std::pair("max_body_size", &restricted_max_body_size)}) {
            QoreValue v = opts.getKeyValue(name);
            if (v.isNothing()) {
                continue;
            }
            if (v.getType() != NT_INT || v.getAsBigInt() <= 0) {
                xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "the option \"%s\" must be an integer greater than 0",
                    name);
                valid = false;
                return;
            }
            *size = v.getAsBigInt();
        }
    }

    initProgram(xsink);
}

//! Requests the interrupt that ends the code of a stopped program again, from a worker thread of the platform
class QoreV8StopTask : public v8::Task {
public:
    DLLLOCAL QoreV8StopTask(v8::Isolate* isolate, v8::InterruptCallback callback, QoreV8Program* pgm)
            : isolate(isolate), callback(callback), pgm(pgm) {
    }

    DLLLOCAL void Run() override {
        isolate->RequestInterrupt(callback, pgm);
    }

private:
    v8::Isolate* isolate;
    v8::InterruptCallback callback;
    QoreV8Program* pgm;
};

void QoreV8Program::terminateAgain(v8::Isolate* isolate, void* data) {
    // called by V8 in the thread of the isolate while code of the stopped program runs: a program stays stopped, so
    // the termination is requested as long as its code runs.  V8 handles a requested termination before its other
    // interrupts
    // V8 is not used in a child process created with fork(), and the platform does not exist there
    if (qore_v8_forked_child()) {
        return;
    }
    QoreV8Program* pgm = static_cast<QoreV8Program*>(data);
    assert(pgm->terminated.load());
    if (pgm->tasks_drained) {
        // no code of the program runs any more, and nothing waits for a new task
        return;
    }
    isolate->TerminateExecution();
    // the next one is requested in another thread, as V8 runs all interrupts that are requested in this call before the
    // code goes on.  The program and its isolate exist while its code runs, and drainPlatformTasks() waits for the task
    platform->runInWorkerThread(std::make_unique<QoreV8StopTask>(isolate, terminateAgain, pgm));
}

void QoreV8Program::terminate() {
    // the code that runs in the program ends with a termination exception; the program is not used again
    // the flag is checked by every entry into the program (QoreV8ProgramHelper); valid is not changed here, as it is
    // guarded by the program's lock, which the thread that runs the code can hold
    bool first = !terminated.exchange(true);
    // set before the termination is requested: it ends the task that runs, and no other task is started after it
    if (end_mark) {
        end_mark->set();
    }
    // the threads that wait for the gate leave with the error of a terminated program (qoretechnologies/qore#10082);
    // a forked child has no other thread
    if (!qore_v8_forked_child()) {
        AutoLocker al(gate_m);
        for (GateWaiter* w = gate_head; w; w = w->next) {
            w->cond.signal();
        }
    }
    // a forked child does not stop the environment it abandons, and takes no lock that another thread of the parent
    // could have held when the process was copied
    if (!qore_v8_forked_child()) {
        std::lock_guard<std::mutex> guard(env_lock);
        if (env) {
            // the environment is stopped, not only the isolate: node::Stop() first marks the environment as
            // stopping, then terminates the isolate.  Code terminated inside a callback of the event loop (a timer,
            // an I/O callback) leaves before its callback's async context is popped; the callback scope of an
            // environment that is not stopping then finds the async-context stack corrupted and exits the process
            // (qoretechnologies/qore#7284), while one of a stopping environment closes without the check.
            // node::Stop() may be called from any thread
            if (loop_wakeup) {
                uv_async_send(loop_wakeup);
            }
            node::Stop(env);
            // the isolate exists while the environment does; the interrupt requests itself again while code runs, so
            // that one is enough for a program that is terminated more than once
            if (first) {
                isolate->RequestInterrupt(terminateAgain, this);
            }
            return;
        }
    }
    if (isolate) {
        isolate->TerminateExecution();
    }
}

//! Checks the heap of the program against a cap, on a thread that holds the program's isolate
/** The heap in use counts garbage that was not collected yet: a program whose collector lags behind (a slow machine,
    valgrind) would be over its cap with live data far below it; the cap applies to the live data, so a heap over the
    cap is collected and checked again.  A program over its cap is terminated.
*/
static bool qore_v8_check_heap(v8::Isolate* isolate, QoreV8Program* pgm, int64 cap) {
    pgm->countHeapCheck();
    v8::HeapStatistics hs;
    isolate->GetHeapStatistics(&hs);
    if (static_cast<int64>(hs.used_heap_size()) <= cap) {
        return false;
    }
    isolate->LowMemoryNotification();
    isolate->GetHeapStatistics(&hs);
    if (static_cast<int64>(hs.used_heap_size()) <= cap) {
        return false;
    }
    pgm->setOverHeap(static_cast<int64>(hs.used_heap_size()));
    pgm->terminate();
    return true;
}

//! Makes the pending heap check of the program, in an interrupt on the thread that runs its code
static void qore_v8_heap_check(v8::Isolate* isolate, void* data) {
    // no lock is taken and V8 is not used in a child created with fork() (see qore_v8_forked_child())
    if (qore_v8_forked_child()) {
        return;
    }
    QoreV8Program* pgm = static_cast<QoreV8Program*>(data);
    pgm->countHeapCheckInterrupt();
    pgm->runPendingHeapCheck();
}

#ifdef DEBUG
namespace {
std::mutex heap_check_hook_lock;
//! the code that a heap check calls after it read the cap; see qore_v8_dbg_set_heap_check_hook()
/** atomic so that a child created with fork() can release it without the lock, which another thread of the parent
    could have held when the process was copied
*/
std::atomic<ResolvedCallReferenceNode*> heap_check_hook{nullptr};

std::mutex entry_hook_lock;
//! the code that a thread calls before it takes the isolate lock; see qore_v8_dbg_set_entry_hook()
std::atomic<ResolvedCallReferenceNode*> entry_hook{nullptr};

std::mutex gate_wait_hook_lock;
//! the code that a thread calls when it starts to wait for the gate of a program; see qore_v8_dbg_set_gate_wait_hook()
std::atomic<ResolvedCallReferenceNode*> gate_wait_hook{nullptr};

//! Calls the hook of qore_v8_dbg_set_heap_check_hook(), if any, with the cap of the check
void qore_v8_dbg_heap_check(int64 cap) {
    ExceptionSink xsink;
    {
        ReferenceHolder<ResolvedCallReferenceNode> hook(&xsink);
        {
            std::lock_guard<std::mutex> l(heap_check_hook_lock);
            ResolvedCallReferenceNode* h = heap_check_hook.load();
            if (!h) {
                return;
            }
            hook = h->refRefSelf();
        }
        ReferenceHolder<QoreListNode> args(new QoreListNode(autoTypeInfo), &xsink);
        args->push(cap, &xsink);
        ValueHolder rv(hook->execValue(*args, &xsink), &xsink);
    }
    if (xsink) {
        printd(0, "qore_v8_dbg_heap_check(): the hook raised %s\n", xsink.getExceptionErr().getTypeName());
        xsink.clear();
    }
}
}

void qore_v8_dbg_set_heap_check_hook(const ResolvedCallReferenceNode* hook, ExceptionSink* xsink) {
    ResolvedCallReferenceNode* new_hook = hook ? hook->refRefSelf() : nullptr;
    ReferenceHolder<ResolvedCallReferenceNode> old(xsink);
    if (qore_v8_forked_child()) {
        // the only thread of the child is the caller; a thread of the parent that was calling the hook held its own
        // reference
        old = heap_check_hook.exchange(new_hook);
        return;
    }
    std::lock_guard<std::mutex> l(heap_check_hook_lock);
    old = heap_check_hook.exchange(new_hook);
}

void qore_v8_dbg_set_entry_hook(const ResolvedCallReferenceNode* hook, ExceptionSink* xsink) {
    ResolvedCallReferenceNode* new_hook = hook ? hook->refRefSelf() : nullptr;
    ReferenceHolder<ResolvedCallReferenceNode> old(xsink);
    if (qore_v8_forked_child()) {
        old = entry_hook.exchange(new_hook);
        return;
    }
    std::lock_guard<std::mutex> l(entry_hook_lock);
    old = entry_hook.exchange(new_hook);
}

void qore_v8_dbg_entry() {
    ExceptionSink xsink;
    {
        ReferenceHolder<ResolvedCallReferenceNode> hook(&xsink);
        {
            std::lock_guard<std::mutex> l(entry_hook_lock);
            ResolvedCallReferenceNode* h = entry_hook.load();
            if (!h) {
                return;
            }
            hook = h->refRefSelf();
        }
        ValueHolder rv(hook->execValue(nullptr, &xsink), &xsink);
    }
    if (xsink) {
        printd(0, "qore_v8_dbg_entry(): the hook raised %s\n", xsink.getExceptionErr().getTypeName());
        xsink.clear();
    }
}

void qore_v8_dbg_set_gate_wait_hook(const ResolvedCallReferenceNode* hook, ExceptionSink* xsink) {
    ResolvedCallReferenceNode* new_hook = hook ? hook->refRefSelf() : nullptr;
    ReferenceHolder<ResolvedCallReferenceNode> old(xsink);
    if (qore_v8_forked_child()) {
        old = gate_wait_hook.exchange(new_hook);
        return;
    }
    std::lock_guard<std::mutex> l(gate_wait_hook_lock);
    old = gate_wait_hook.exchange(new_hook);
}

void qore_v8_dbg_gate_wait() {
    ExceptionSink xsink;
    {
        ReferenceHolder<ResolvedCallReferenceNode> hook(&xsink);
        {
            std::lock_guard<std::mutex> l(gate_wait_hook_lock);
            ResolvedCallReferenceNode* h = gate_wait_hook.load();
            if (!h) {
                return;
            }
            hook = h->refRefSelf();
        }
        ValueHolder rv(hook->execValue(nullptr, &xsink), &xsink);
    }
    if (xsink) {
        printd(0, "qore_v8_dbg_gate_wait(): the hook raised %s\n", xsink.getExceptionErr().getTypeName());
        xsink.clear();
    }
}
#endif

void QoreV8Program::runPendingHeapCheck() {
    // A request is pending until a check has answered it, and requests made meanwhile are merged into it
    // (qoretechnologies/qore#9288): V8 runs every queued interrupt, also those queued while it runs them, before the
    // code goes on, and a check collects the whole heap; with one interrupt per request, requests made faster than a
    // check (a loaded machine, a large heap) kept the thread in the checks.  The cap is read when the check starts; no
    // code of the program runs during a check, so a request made meanwhile with the same cap has the same answer, and
    // one with another cap is answered by checking again before this returns.  A terminated program is not checked.
    if (!heap_check_pending.load()) {
        return;
    }
    bool checked = false;
    int64 checked_cap = 0;
    while (true) {
        uint64_t seq = heap_check_seq.load();
        int64 cap = heap_check_cap.load();
        if ((!checked || cap != checked_cap) && !terminated.load()) {
#ifdef DEBUG
            qore_v8_dbg_heap_check(cap);
            // the hook (Qore code) can call fork(): a child that returns from it does not use V8
            if (qore_v8_forked_child()) {
                return;
            }
#endif
            qore_v8_check_heap(isolate, this, cap);
            checked = true;
            checked_cap = cap;
        }
        heap_check_pending.store(false);
        if (heap_check_seq.load() == seq) {
            break;
        }
        // a request made since the cap was read is answered here, unless it found no request pending and so is
        // answered by its own interrupt or by the next thread that takes the lock
        if (heap_check_pending.exchange(true)) {
            break;
        }
    }
}

bool QoreV8Program::checkHeap(ExceptionSink* xsink, int64 cap) {
    QoreV8ProgramHelper v8h(xsink, this);
    if (*xsink) {
        return false;
    }
    return qore_v8_check_heap(isolate, this, cap);
}

void QoreV8Program::requestHeapCheck(int64 cap) {
    if (!isolate || cap <= 0 || qore_v8_forked_child()) {
        return;
    }
    heap_check_cap.store(cap);
    ++heap_check_seq;
    // one request at a time: a request made while one is pending is merged into it.  A request made while no thread
    // holds the isolate lock is made by the next thread that takes it: an interrupt requested then would be lost when a
    // thread takes the lock (V8 keeps the interrupt flag in the state of the thread that holds it) while its callback
    // stayed queued.  enterHeapCheckScope() records the holder before it reads pending, and this sets pending before it
    // reads the holder: either this request queues an interrupt for a thread that holds the lock, or that thread makes
    // the check when it enters
    if (heap_check_pending.exchange(true)) {
        return;
    }
    // One interrupt is armed at a time (qoretechnologies/qore#9288): the thread that holds the lock runs it when its
    // code reaches an interrupt point, or before it releases the lock (leaveHeapCheckScope()), so the callbacks that
    // are queued and have not run stay bounded however often a thread that only pumps the event loop takes the lock
    std::lock_guard<std::mutex> l(heap_check_sched_lock);
    if (!heap_check_depth || heap_check_armed || heap_check_closing || heap_check_recovering) {
        return;
    }
    heap_check_armed = true;
    ++heap_check_enqueued;
    isolate->RequestInterrupt(qore_v8_heap_check, this);
}

int64 qore_v8_value_size(const QoreValue v) {
    switch (v.getType()) {
        case NT_STRING:
            // the size is the same however the value holds the string
            return QORE_V8_STRING_SIZE + static_cast<int64>(QoreStringDataHelper(v).size());
        case NT_BINARY:
            return QORE_V8_SCALAR_SIZE + static_cast<int64>(v.get<const BinaryNode>()->size());
        case NT_DATE:
        case NT_NUMBER:
            return QORE_V8_SCALAR_SIZE;
        case NT_LIST:
        case NT_HASH:
            return QORE_V8_CONTAINER_SIZE;
    }
    // held in its container
    return 0;
}

int64 qore_v8_data_size(const QoreValue v, ExceptionSink* xsink) {
    switch (v.getType()) {
        case NT_NOTHING:
        case NT_NULL:
        case NT_BOOLEAN:
        case NT_INT:
        case NT_FLOAT:
        case NT_STRING:
        case NT_BINARY:
        case NT_DATE:
        case NT_NUMBER:
            return qore_v8_value_size(v);
        case NT_LIST: {
            QoreV8ValueDepthHelper depth_helper(xsink);
            if (!depth_helper) {
                return 0;
            }
            const QoreListNode* l = v.get<const QoreListNode>();
            int64 rv = qore_v8_value_size(v) + static_cast<int64>(l->size()) * QORE_V8_ELEMENT_SIZE;
            for (size_t i = 0, e = l->size(); i < e && !*xsink; ++i) {
                rv += qore_v8_data_size(l->retrieveEntry(i), xsink);
            }
            return rv;
        }
        case NT_HASH: {
            QoreV8ValueDepthHelper depth_helper(xsink);
            if (!depth_helper) {
                return 0;
            }
            int64 rv = qore_v8_value_size(v);
            ConstHashIterator hi(v.get<const QoreHashNode>());
            while (hi.next() && !*xsink) {
                rv += QORE_V8_KEY_SIZE + static_cast<int64>(strlen(hi.getKey())) + qore_v8_data_size(hi.get(), xsink);
            }
            return rv;
        }
    }
    return QORE_V8_OBJECT_SIZE;
}

QoreValue QoreV8Program::toData(QoreV8ProgramHelper& v8h, const QoreValue v, bool plain) {
    ExceptionSink* xsink = v8h.getExceptionSink();
    ConversionHelper ch(*this);
    switch (v.getType()) {
        case NT_OBJECT: {
            const QoreObject* o = v.get<const QoreObject>();
            ReferenceHolder<QoreV8Object> obj(o->validInstanceOf(CID_JAVASCRIPTOBJECT)
                ? static_cast<QoreV8Object*>(o->getReferencedPrivateData(CID_JAVASCRIPTOBJECT, xsink))
                : nullptr, xsink);
            if (*xsink) {
                return QoreValue();
            }
            if (obj && obj->getProgram() == this) {
                return obj->toData(v8h, plain);
            }
            if (plain) {
                return QoreValue();
            }
            break;
        }
        case NT_FUNCREF:
        case NT_RUNTIME_CLOSURE:
            if (plain) {
                return QoreValue();
            }
            break;
        case NT_LIST: {
            QoreV8ValueDepthHelper depth_helper(xsink);
            const QoreListNode* l = v.get<const QoreListNode>();
            if (!depth_helper || !chargeConversion(xsink,
                QORE_V8_CONTAINER_SIZE + static_cast<int64>(l->size()) * QORE_V8_ELEMENT_SIZE)) {
                return QoreValue();
            }
            ReferenceHolder<QoreListNode> rv(new QoreListNode(autoTypeInfo), xsink);
            for (size_t i = 0, e = l->size(); i < e; ++i) {
                if (raiseTerminated(xsink)) {
                    return QoreValue();
                }
                ValueHolder val(toData(v8h, l->retrieveEntry(i), plain), xsink);
                if (*xsink) {
                    return QoreValue();
                }
                rv->push(val.release(), xsink);
            }
            return rv.release();
        }
        case NT_HASH: {
            QoreV8ValueDepthHelper depth_helper(xsink);
            if (!depth_helper || !chargeConversion(xsink, QORE_V8_CONTAINER_SIZE)) {
                return QoreValue();
            }
            ReferenceHolder<QoreHashNode> rv(new QoreHashNode(autoTypeInfo), xsink);
            ConstHashIterator hi(v.get<const QoreHashNode>());
            while (hi.next()) {
                if (!chargeConversion(xsink, QORE_V8_KEY_SIZE + static_cast<int64>(strlen(hi.getKey())))) {
                    return QoreValue();
                }
                ValueHolder val(toData(v8h, hi.get(), plain), xsink);
                if (*xsink) {
                    return QoreValue();
                }
                rv->setKeyValue(hi.getKey(), val.release(), xsink);
            }
            return rv.release();
        }
    }
    return v.refSelf();
}

int QoreV8Program::setConversionLimit(ExceptionSink* xsink, int64 limit) {
    if (!restricted) {
        xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "only a restricted program has a conversion limit");
        return -1;
    }
    if (limit <= 0) {
        xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "the conversion limit must be greater than 0; got " QLLD,
            limit);
        return -1;
    }
    conversion_limit.store(limit);
    return 0;
}

bool QoreV8Program::raiseConversionLimit(ExceptionSink* xsink) {
    // the program is over its memory limit.  If its code called the conversion, that code can still run until V8 takes
    // the termination, for example in a handler of the exception; the program is not used again
    setOverHeap(conversion_size);
    terminate();
    if (!*xsink) {
        xsink->raiseException("JAVASCRIPT-VALUE-ERROR", "the converted data exceeds the program's limit of " QLLD
            " bytes", conversion_limit.load());
    }
    return false;
}

bool QoreV8Program::checkConversionString(ExceptionSink* xsink, v8::Local<v8::String> str, int64 overhead,
        int copies) {
    // the length in UTF-8 needs the string in one piece, which V8 makes for it
    return !conversion_limit
        || (checkConversion(xsink, overhead + copies * static_cast<int64>(str->Length()))
            && checkConversion(xsink, overhead + copies * qore_v8_utf8_length(isolate, str)));
}

bool QoreV8Program::checkConversionObject(ExceptionSink* xsink, v8::Local<v8::Object>& obj, NameCount& count) {
    // no code of the program has to run in the listing, so that V8 alone would not end it
    if (raiseTerminated(xsink)) {
        return false;
    }
#ifdef DEBUG
    // nothing here runs code of the program: no trap of a Proxy, and no getter
    v8::Isolate::DisallowJavascriptExecutionScope no_js(isolate,
        v8::Isolate::DisallowJavascriptExecutionScope::CRASH_ON_FAILURE);
#endif
    v8::Local<v8::Value> val = obj;
    while (true) {
        if (++count.objects > QORE_V8_MAX_NAME_OBJECTS) {
            // too many objects count as data over the limit, whatever its size
            conversion_size = qore_v8_add_size(conversion_size, qore_v8_add_size(conversion_limit, 1));
            return raiseConversionLimit(xsink);
        }
        if (!val->IsProxy()) {
            break;
        }
        count.proxy = true;
        val = val.As<v8::Proxy>()->GetTarget();
        if (!val->IsObject()) {
            // a revoked Proxy: V8 raises the exception when its names are listed
            obj.Clear();
            return true;
        }
    }
    // an array, a typed array and a String object have a name for each element, which V8 makes when it lists them; the
    // elements of all objects are added up, as each object is listed
    if (val->IsArray()) {
        count.elements += val.As<v8::Array>()->Length();
    } else if (val->IsTypedArray()) {
        count.elements += static_cast<int64>(val.As<v8::TypedArray>()->Length());
    } else if (val->IsStringObject()) {
        count.elements += val.As<v8::StringObject>()->ValueOf()->Length();
    }
    if (!checkConversion(xsink, count.elements * QORE_V8_KEY_SIZE)) {
        return false;
    }
    obj = val.As<v8::Object>();
    return true;
}

//! Sets the prototype of an object as the next one; there is none after the last object
static void set_next_object(v8::Isolate* isolate, v8::Global<v8::Object>& next, v8::Local<v8::Object> obj) {
    next.Reset();
    if (!obj.IsEmpty()) {
        v8::Local<v8::Value> proto = qore_v8_get_prototype(obj);
        if (proto->IsObject()) {
            next.Reset(isolate, proto.As<v8::Object>());
        }
    }
}

v8::MaybeLocal<v8::Array> QoreV8Program::getConversionNames(ExceptionSink* xsink, v8::Local<v8::Context> context,
        v8::Local<v8::Object> obj) {
    if (!conversion_limit) {
        return obj->GetPropertyNames(context);
    }
    v8::EscapableHandleScope handle_scope(isolate);
    // the next object, held here so that each object has a handle scope of its own
    v8::Global<v8::Object> next(isolate, obj);
    NameCount count;
    while (!next.IsEmpty()) {
        v8::HandleScope object_scope(isolate);
        v8::Local<v8::Object> o = next.Get(isolate);
        if (!checkConversionObject(xsink, o, count)) {
            return v8::MaybeLocal<v8::Array>();
        }
        set_next_object(isolate, next, o);
    }
    if (!count.proxy) {
        v8::Local<v8::Array> props;
        if (!obj->GetPropertyNames(context).ToLocal(&props)) {
            return v8::MaybeLocal<v8::Array>();
        }
        return handle_scope.Escape(props);
    }

    v8::Local<v8::Set> names = v8::Set::New(isolate);
    // the names of the objects before, also those that are not enumerable; an index is a number here
    v8::Local<v8::Set> seen = v8::Set::New(isolate);
    v8::Local<v8::String> enumerable = v8::String::NewFromUtf8Literal(isolate, "enumerable");
    next.Reset(isolate, obj);
    count = NameCount();
    while (!next.IsEmpty()) {
        v8::HandleScope object_scope(isolate);
        v8::Local<v8::Object> current = next.Get(isolate);
        v8::Local<v8::Object> o = current;
        // checked again, as code of the program can have run since
        if (!checkConversionObject(xsink, o, count)) {
            return v8::MaybeLocal<v8::Array>();
        }
        v8::Local<v8::Array> props;
        if (!current->GetPropertyNames(context, v8::KeyCollectionMode::kOwnOnly, v8::SKIP_SYMBOLS,
            v8::IndexFilter::kIncludeIndices).ToLocal(&props)) {
            return v8::MaybeLocal<v8::Array>();
        }
        for (uint32_t i = 0, e = props->Length(); i < e; ++i) {
            if (raiseTerminated(xsink)) {
                return v8::MaybeLocal<v8::Array>();
            }
            v8::HandleScope name_scope(isolate);
            v8::Local<v8::Value> name;
            if (!props->Get(context, i).ToLocal(&name)) {
                return v8::MaybeLocal<v8::Array>();
            }
            v8::Local<v8::Value> id = name;
            // the names of a Proxy are strings, also those of its elements
            v8::Local<v8::Uint32> index;
            if (name->IsString() && name->ToArrayIndex(context).ToLocal(&index)) {
                id = index;
            }
            bool found;
            if (!seen->Has(context, id).To(&found)) {
                return v8::MaybeLocal<v8::Array>();
            }
            if (found) {
                continue;
            }
            if (seen->Add(context, id).IsEmpty()) {
                return v8::MaybeLocal<v8::Array>();
            }
            bool listed;
            if (current->IsProxy()) {
                // undefined if the Proxy says that it does not have the property
                v8::Local<v8::String> str;
                v8::Local<v8::Value> desc;
                v8::Local<v8::Value> flag;
                if (!name->ToString(context).ToLocal(&str)
                    || !current->GetOwnPropertyDescriptor(context, str).ToLocal(&desc)
                    || (desc->IsObject() && !desc.As<v8::Object>()->Get(context, enumerable).ToLocal(&flag))) {
                    return v8::MaybeLocal<v8::Array>();
                }
                listed = !flag.IsEmpty() && flag->IsTrue();
            } else {
                v8::PropertyAttribute attributes;
                if (!current->GetPropertyAttributes(context, name).To(&attributes)) {
                    return v8::MaybeLocal<v8::Array>();
                }
                listed = !(attributes & v8::DontEnum);
            }
            if (!listed) {
                continue;
            }
            if (names->Add(context, name).IsEmpty()) {
                return v8::MaybeLocal<v8::Array>();
            }
            if (!checkConversion(xsink, static_cast<int64>(names->Size()) * QORE_V8_KEY_SIZE)) {
                return v8::MaybeLocal<v8::Array>();
            }
        }
        // read after the names, as V8 does: code of the program can have changed it while they were listed
        set_next_object(isolate, next, o);
    }
    return handle_scope.Escape(names->AsArray());
}

QoreStringNode* QoreV8Program::getQoreString(ExceptionSink* xsink, v8::Local<v8::String> val, int64 overhead) {
    // checked before the string is written out and copied
    if (conversion_limit
        && (!checkConversionString(xsink, val, overhead)
            || !chargeConversion(xsink, overhead + qore_v8_utf8_length(isolate, val)))) {
        return nullptr;
    }
    v8::String::Utf8Value str(isolate, val);
    return new QoreStringNode(*str, QCS_UTF8);
}

void QoreV8Program::raiseHeapCheckFailedError(ExceptionSink* xsink) {
    xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "the heap checks of the program cannot be run: the interrupts "
        "that run them did not run twice in a row (a function that does nothing could not be called), so the program "
        "was terminated");
}

bool QoreV8Program::enterHeapCheckScope() {
    // a child created with fork() takes no lock that another thread of the parent could have held, and does not
    // access V8 (see qore_v8_forked_child())
    if (qore_v8_forked_child()) {
        return true;
    }
    int64 target = 0;
    {
        std::lock_guard<std::mutex> l(heap_check_sched_lock);
        // a thread that waited for the lock while a recovery failed runs no code
        if (heap_check_failed.load()) {
            ++heap_check_depth;
            return false;
        }
        if (!heap_check_depth++ && heap_check_stranded) {
            // A hold of the lock ended without running the callback of its interrupt (a failed drain): the callback
            // is queued with no flag to run it (qoretechnologies/qore#9288).  An interrupt armed now (the reserved
            // slot), before any code of the program runs, runs it with every other queued callback; requests made
            // meanwhile arm nothing, and their check is made below
            assert(!heap_check_armed);
            heap_check_recovering = true;
            heap_check_armed = true;
            target = ++heap_check_enqueued;
            isolate->RequestInterrupt(qore_v8_heap_check, this);
        }
    }
    if (target) {
        drainHeapCheckInterrupt();
        // a hook that forked during the drain: the child returns with no lock taken
        if (qore_v8_forked_child()) {
            return true;
        }
        bool failed;
        {
            std::lock_guard<std::mutex> l(heap_check_sched_lock);
            heap_check_recovering = false;
            // every queued callback ran: the stranded ones and the recovery's
            failed = heap_check_invoked < target;
            if (!failed) {
                heap_check_stranded = 0;
            } else {
                heap_check_failed.store(true);
            }
        }
        if (failed) {
            printd(1, "QoreV8Program::enterHeapCheckScope() %p: the recovery of a failed heap check drain failed; "
                "terminating the program\n", this);
            terminate();
            return false;
        }
    }
    runPendingHeapCheck();
    return true;
}

void QoreV8Program::leaveHeapCheckScope() {
    // a scope left in a child created with fork() (by the thread that called fork() from code that the program
    // ran) takes no lock and runs no code
    if (qore_v8_forked_child()) {
        return;
    }
    bool drain = false;
    {
        std::lock_guard<std::mutex> l(heap_check_sched_lock);
        assert(heap_check_depth > 0);
        if (heap_check_depth == 1) {
            // from now on a request arms no interrupt in this hold of the lock
            heap_check_closing = true;
            drain = heap_check_armed;
        }
    }
    // the interrupt armed in this hold of the lock is run before the lock is released, or its callback would stay
    // queued with no flag to run it (qoretechnologies/qore#9288)
    bool attempted = false;
    if (drain) {
        attempted = drainHeapCheckInterrupt();
        // a hook that forked during the drain: the child returns with no lock taken
        if (qore_v8_forked_child()) {
            return;
        }
    }
    std::lock_guard<std::mutex> l(heap_check_sched_lock);
    if (!--heap_check_depth) {
        // a drain that was made but did not run the callback leaves it queued: the next entry recovers it; the
        // callback of a skipped drain (a terminated program, which takes no further entries) is not counted
        if (heap_check_armed && attempted) {
            assert(!heap_check_stranded);
            heap_check_stranded = 1;
        }
        heap_check_armed = false;
        heap_check_closing = false;
    }
}

bool QoreV8Program::drainHeapCheckInterrupt() {
    if (terminated.load() || isolate->IsExecutionTerminating() || ctx.IsEmpty()) {
        return false;
    }
#ifdef DEBUG
    {
        std::lock_guard<std::mutex> l(heap_check_sched_lock);
        if (heap_check_fail_drains > 0) {
            --heap_check_fail_drains;
            return true;
        }
    }
#endif
    v8::HandleScope handle_scope(isolate);
    v8::Local<v8::Context> context = ctx.Get(isolate);
    v8::Context::Scope context_scope(context);
    v8::TryCatch try_catch(isolate);
    if (heap_check_drain.IsEmpty()) {
        v8::Local<v8::Script> script;
        v8::Local<v8::Value> fn;
        if (!v8::Script::Compile(context, v8::String::NewFromUtf8Literal(isolate, "(function () {})"))
                .ToLocal(&script)) {
            return true;
        }
        // running the script reaches an interrupt point too, where the callback (and a debug hook that forks) can run
        bool ran = script->Run(context).ToLocal(&fn);
        if (qore_v8_forked_child()) {
            return true;
        }
        if (!ran || !fn->IsFunction()) {
            return true;
        }
        heap_check_drain.Reset(isolate, fn.As<v8::Function>());
    }
    // the call reaches the interrupt point at the entry of the function
    v8::MaybeLocal<v8::Value> rv = heap_check_drain.Get(isolate)->Call(context, v8::Undefined(isolate), 0, nullptr);
    (void)rv;
    return true;
}

void QoreV8Program::countHeapCheckInterrupt() {
    std::lock_guard<std::mutex> l(heap_check_sched_lock);
    ++heap_check_invoked;
    // the interrupt flag is consumed: a request made from now on arms another interrupt; one made before this is
    // pending, and runPendingHeapCheck() makes its check after this returns
    heap_check_armed = false;
}

int QoreV8Program::seal(ExceptionSink* xsink) {
    if (!restricted) {
        xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "only a restricted program can be sealed");
        return -1;
    }
    if (!isolate) {
        xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "The JavaScript program was not properly initialized");
        return -1;
    }
    QoreV8ProgramHelper v8h(xsink, this);
    if (*xsink) {
        return -1;
    }
    v8::Local<v8::Context> context = v8h.getContext();
    v8::TryCatch tryCatch(isolate);
    v8::Local<v8::Value> control;
    v8::Local<v8::Symbol> key = v8::Symbol::For(isolate,
        v8::String::NewFromUtf8Literal(isolate, "qore.restricted.control"));
    v8::Local<v8::Value> seal_fn;
    if (!context->Global()->Get(context, key).ToLocal(&control) || !control->IsObject()
        || !control.As<v8::Object>()->Get(context, v8::String::NewFromUtf8Literal(isolate, "seal")).ToLocal(&seal_fn)
        || !seal_fn->IsFunction()
        || seal_fn.As<v8::Function>()->Call(context, control, 0, nullptr).IsEmpty()) {
        if (!checkException(xsink, tryCatch)) {
            xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "the restricted program cannot be sealed");
        }
        return -1;
    }
    return 0;
}

QoreV8Program::QoreV8Program(const QoreString& source_code, const QoreString& source_label,
        bool transpile_ts, ExceptionSink* xsink) : QoreV8Program() {
    assert(source_code.getEncoding() == QCS_UTF8);
    assert(source_label.getEncoding() == QCS_UTF8);

    source = source_code;
    label = source_label;
    this->transpile_ts = transpile_ts;

    initProgram(xsink);
}

QoreV8Program::QoreV8Program(ExceptionSink* xsink, const QoreV8Program& old, QoreObject* self) : QoreV8Program() {
    source = old.source;
    label = old.label;
    transpile_ts = old.transpile_ts;
    // a copy of a restricted program is restricted as well (qoretechnologies/qore#6845)
    restricted = old.restricted;
    conversion_limit.store(old.conversion_limit.load());
    restricted_roots = old.restricted_roots;
    restricted_max_request_size = old.restricted_max_request_size;
    restricted_max_body_size = old.restricted_max_body_size;
    // no lock is acquired in a child process created with fork(): a thread that does not exist in the child could
    // have held it when the process was copied; initProgram() raises the exception
    if (!qore_v8_forked_child()) {
        std::lock_guard<std::mutex> guard(old.values_m);
        restricted_bridge = old.restricted_bridge ? old.restricted_bridge->refRefSelf() : nullptr;
        restricted_body_account = old.restricted_body_account ? old.restricted_body_account->refRefSelf() : nullptr;
    }

    if (!initProgram(xsink)) {
        setObject(self);
    }
}

QoreV8Program::QoreV8Program(const QoreV8Program& old, QoreProgram* qpgm) : QoreV8Program() {
    // no lock is acquired in a child process created with fork() (see above); copy() raises the exception
    if (qore_v8_forked_child()) {
        return;
    }
    QoreObject* old_self;
    {
        std::lock_guard<std::mutex> guard(old.values_m);
        old_self = old.self;
        if (old_self) {
            old_self->tRef();
        }
    }
    std::lock_guard<std::mutex> guard(values_m);
    self = old_self;
}

QoreV8Program::~QoreV8Program() {
    //printd(5, "QoreV8Program::~QoreV8Program() this: %p\n", this);
    assert(!weakRefs.reference_count());

    if (qore_v8_forked_child()) {
        // nothing is destroyed in a child process created with fork(), and the global lock is not acquired: a
        // thread that does not exist in the child could have held it when the process was copied; the program set
        // is not used in the child
        self = nullptr;
        abandonInForkedChild();
        return;
    }
    if (self) {
        self->tDeref();
        self = nullptr;
    }

    AutoLocker al(global_lock);
    pset_t::iterator i = pset.find(this);
    if (i != pset.end()) {
        pset.erase(i);
    }
}

class ScopedIsolate {
public:
    DLLLOCAL ScopedIsolate() : isolate(v8::Isolate::Allocate()) {
    }

    DLLLOCAL ~ScopedIsolate() {
        isolate->Dispose();
    }

    DLLLOCAL v8::Isolate* operator*() {
        return isolate;
    }

    DLLLOCAL v8::Isolate* operator->() {
        return isolate;
    }

private:
    v8::Isolate* isolate;
};

#if 0
BinaryNode* QoreV8Program::createSnapshot(ExceptionSink* xsink, const QoreString& source_code,
        const QoreString& source_label) {

    ScopedIsolate isolate;
    v8::Isolate::CreateParams params;
    std::unique_ptr<v8::ArrayBuffer::Allocator> array_buffer_allocator(
        v8::ArrayBuffer::Allocator::NewDefaultAllocator());
    v8::Isolate::CreateParams create_params;
    params.array_buffer_allocator = array_buffer_allocator.get();
    v8::SnapshotCreator creator(*isolate, params);

    QoreString source = source_code;
    QoreString label = source_label;

    //creator.SetDefaultContext(setup->context());
    v8::StartupData data = creator.CreateBlob(v8::SnapshotCreator::FunctionCodeHandling::kKeep);
    SimpleRefHolder<BinaryNode> rv(new BinaryNode);
    rv->append(data.data, data.raw_size);
    return rv.release();
}
#endif

static void js_oom(v8::Isolate* isolate, void* data) {
    size_t current_heap_limit = reinterpret_cast<size_t>(data);
    ExceptionSink xsink;
    xsink.raiseException("JAVASCRIPT-OUT-OF-MEMORY", "JavaScript heap limit (%zu) exceeded", current_heap_limit);
    QoreV8Program::raiseV8Exception(xsink, isolate);
}

size_t QoreV8Program::heapLimitCallback(void* ptr, size_t current_heap_limit, size_t initial_heap_limit) {
    QoreV8Program* pgm = reinterpret_cast<QoreV8Program*>(ptr);
    pgm->heap_limit = true;
    // throw an OOM exception ASAP in the program
    pgm->isolate->RequestInterrupt(js_oom, reinterpret_cast<void*>(current_heap_limit));
    return current_heap_limit + 1024 * 1024 * 50;
}

void QoreV8Program::fatalErrorCallback(const char* location, const char* message) {
    printd(0, "V8 fatal error at %s: %s\n", location ? location : "<unknown>", message ? message : "<unknown>");
    v8::Isolate* isolate = v8::Isolate::GetCurrent();
    if (!isolate) {
        printd(0, "V8 fatal error: no current isolate; cannot mark program invalid\n");
        return;
    }
    AutoLocker al(global_lock);
    for (auto& pgm : pset) {
        if (pgm->isolate == isolate) {
            AutoLocker al2(pgm->m);
            pgm->fatal_error = true;
            pgm->valid = false;
            return;
        }
    }
    printd(0, "V8 fatal error: no matching program found for isolate %p\n", isolate);
}

void QoreV8Program::oomErrorCallback(const char* location, const v8::OOMDetails& details) {
    printd(0, "V8 OOM error at %s: %s\n", location ? location : "<unknown>",
        details.detail ? details.detail : "<unknown>");
    v8::Isolate* isolate = v8::Isolate::GetCurrent();
    if (!isolate) {
        printd(0, "V8 OOM error: no current isolate; cannot mark program invalid\n");
        return;
    }
    AutoLocker al(global_lock);
    for (auto& pgm : pset) {
        if (pgm->isolate == isolate) {
            AutoLocker al2(pgm->m);
            pgm->fatal_error = true;
            pgm->heap_limit = true;
            pgm->valid = false;
            return;
        }
    }
    printd(0, "V8 OOM error: no matching program found for isolate %p\n", isolate);
}

bool QoreV8Program::shouldAbortOnUncaughtException(v8::Isolate* isolate) {
    return false;
}

//! Name of the registered symbol of the global property that passes a program's source and label to its bootstrap code
#define QORE_V8_BOOTSTRAP_KEY "qore.v8.bootstrap"

//! Bootstrap code that replaces process.env with a proxy that reads and changes the environment under Qore's lock
/** Every operation is performed by a function of the environment bridge (see qore_v8_create_env_bridge()): reads on
    Node's original process.env object with the lock held, changes as Node's object makes them.  The proxy keeps the
    behavior of Node's object: a symbol property is undefined, a name that is not a variable is looked up in the
    prototype chain (Object.prototype), names and values are converted to strings (a symbol raises TypeError),
    delete always returns true, and util.inspect() shows the variables.  Names and values are converted before the
    bridge is called, so that no JavaScript code runs while the lock is held.

    It is a proxy rather than an object with interceptors, as Node's own process.env is, because V8's serializer
    refuses a proxy at once ("#<Object> could not be cloned."), while it passes an object with interceptors to the
    serializer's delegate as a host object, and Node's v8.serialize() reports a host object that it cannot serialize
    with util.inspect() of it, which put every variable of the environment in the error message.  The program
    remembers the proxy (envCreated()), so that a JavaScript exception that contains it is converted without it (see
    QoreV8Program::isRedactedEnv()).
*/
#define QORE_V8_PROCESS_ENV_BOOTSTRAP \
    "{\n" \
    "  const store = process.env;\n" \
    "  const bridge = _qoreBoot.env;\n" \
    "  const target = {};\n" \
    "  Object.defineProperty(target, Symbol.for('nodejs.util.inspect.custom'), {\n" \
    "    configurable: true,\n" \
    "    value(depth, options, inspect) {\n" \
    "      const vars = {};\n" \
    "      for (const name of bridge.keys(store)) {\n" \
    "        const value = bridge.get(store, name);\n" \
    "        if (value !== undefined) { vars[name] = value; }\n" \
    "      }\n" \
    "      return inspect(vars, options);\n" \
    "    },\n" \
    "  });\n" \
    "  const env = new Proxy(target, {\n" \
    "      get(target, name, receiver) {\n" \
    "        if (typeof name === 'symbol') { return undefined; }\n" \
    "        const value = bridge.get(store, name);\n" \
    "        return value !== undefined ? value : Reflect.get(target, name, receiver);\n" \
    "      },\n" \
    "      set(target, name, value) { bridge.set(store, `${name}`, `${value}`); return true; },\n" \
    "      has(target, name) {\n" \
    "        return (typeof name === 'string' && bridge.has(store, name)) || Reflect.has(target, name);\n" \
    "      },\n" \
    "      deleteProperty(target, name) {\n" \
    "        if (typeof name === 'string') { bridge.delete(store, name); } else { Reflect.deleteProperty(target, name); }\n" \
    "        return true;\n" \
    "      },\n" \
    "      ownKeys(target) { return [...new Set(bridge.keys(store))]; },\n" \
    "      getOwnPropertyDescriptor(target, name) {\n" \
    "        if (typeof name === 'string') {\n" \
    "          const desc = bridge.descriptor(store, name);\n" \
    "          if (desc !== undefined) { return desc; }\n" \
    "        }\n" \
    "        return Reflect.getOwnPropertyDescriptor(target, name);\n" \
    "      },\n" \
    "      defineProperty(target, name, desc) { bridge.define(store, name, desc); return true; },\n" \
    "  });\n" \
    "  Object.defineProperty(process, 'env', { configurable: true, enumerable: true, writable: true, value: env });\n" \
    "  _qoreBoot.envCreated(env);\n" \
    "}\n"

//! Bootstrap code that gives process.stdin, process.stdout and process.stderr streams that never change a terminal,
//! a pipe or a socket, or the signal handling of the process
/** For a pipe or a stream socket, Node.js creates process.stdin, process.stdout and process.stderr as net.Socket
    streams, and libuv puts the descriptor in non-blocking mode (O_NONBLOCK) when it opens it.  The flag belongs to the
    open file description, which is shared with Qore's own I/O and with every other process that has the pipe, so
    their writes to a full pipe and their reads of an empty one failed with EAGAIN; and data that libuv had not
    written yet when a program was destroyed was lost.  For a terminal, Node's process.stdout and process.stderr
    (tty.WriteStream) install a SIGWINCH handler to follow the window size, while Qore owns the signal handling of
    the process: it blocks signals and handles them in its signal thread.

    For such a descriptor (see qore_v8_create_stdio_bridge()), the streams are created here on first use:
    - process.stdout and process.stderr are Writables whose writes are synchronous and complete: they wait while the
      pipe is full, as Qore's own writes to it do
    - process.stdin is a Readable whose reads wait in the calling thread until there is input, as Qore's own reads of
      stdin do; the wait is cancellable.  Its highWaterMark is 0, so that it reads only what its consumer asks for:
      a consumer that pauses after a chunk is not left waiting for input that it did not ask for
    and all of them leave the descriptor as it is.  For a terminal, the streams have the members that code commonly
    reads: isTTY (true), the columns and rows of process.stdout and process.stderr, read when the stream is created,
    and the methods of tty.WriteStream that do not need its handle (getWindowSize(), getColorDepth(), hasColors() and
    the cursor functions); the size does not follow a resize ("resize" is never emitted), and process.stdin has
    isRaw (false) but no setRawMode(), as raw mode would change the terminal for every process that uses it.  Node's
    own streams are kept for a file and any other descriptor.  As with Node's streams, ending or destroying a stream
    never closes the descriptor, which belongs to the process.
*/
#define QORE_V8_PROCESS_STDIO_BOOTSTRAP \
    "{\n" \
    "  const bridge = _qoreBoot.stdio;\n" \
    "  const { Readable, Writable } = require('stream');\n" \
    "  const ttyProto = require('tty').WriteStream.prototype;\n" \
    "  const createWritable = (fd) => {\n" \
    "    const stream = new Writable({\n" \
    "      write(chunk, encoding, callback) {\n" \
    "        try { bridge.write(fd, chunk); } catch (err) { callback(err); return; }\n" \
    "        callback();\n" \
    "      },\n" \
    "      writev(chunks, callback) {\n" \
    "        try { for (const c of chunks) { bridge.write(fd, c.chunk); } } catch (err) { callback(err); return; }\n" \
    "        callback();\n" \
    "      },\n" \
    "    });\n" \
    "    stream._isStdio = true;\n" \
    "    stream.destroySoon = stream.destroy;\n" \
    "    return stream;\n" \
    "  };\n" \
    "  const createReadable = (fd) => {\n" \
    "    const stream = new Readable({\n" \
    "      highWaterMark: 0,\n" \
    "      read(size) {\n" \
    "        let data;\n" \
    "        try { data = bridge.read(fd, size > 0 && size < 65536 ? size : 65536); } catch (err) {\n" \
    "          this.destroy(err);\n" \
    "          return;\n" \
    "        }\n" \
    "        this.push(data === null ? null : Buffer.from(data.buffer, data.byteOffset, data.byteLength));\n" \
    "      },\n" \
    "    });\n" \
    "    return stream;\n" \
    "  };\n" \
    "  for (const [name, fd, create] of [['stdin', 0, createReadable], ['stdout', 1, createWritable],\n" \
    "      ['stderr', 2, createWritable]]) {\n" \
    "    const desc = Object.getOwnPropertyDescriptor(process, name);\n" \
    "    if (desc === undefined || !desc.configurable || typeof desc.get !== 'function') { continue; }\n" \
    "    const nodeGet = desc.get;\n" \
    "    let stream;\n" \
    "    Object.defineProperty(process, name, {\n" \
    "      configurable: true,\n" \
    "      enumerable: desc.enumerable,\n" \
    "      get() {\n" \
    "        if (stream !== undefined) { return stream; }\n" \
    "        const kind = bridge.kind(fd);\n" \
    "        if (kind === undefined) {\n" \
    "          stream = nodeGet.call(process);\n" \
    "          return stream;\n" \
    "        }\n" \
    "        stream = create(fd);\n" \
    "        stream.fd = fd;\n" \
    "        stream._type = kind;\n" \
    "        if (kind === 'tty') {\n" \
    "          stream.isTTY = true;\n" \
    "          if (fd) {\n" \
    "            const size = bridge.windowSize(fd);\n" \
    "            if (size !== undefined) { stream.columns = size[0]; stream.rows = size[1]; }\n" \
    "            for (const m of ['getWindowSize', 'getColorDepth', 'hasColors', 'cursorTo', 'moveCursor',\n" \
    "                'clearLine', 'clearScreenDown']) {\n" \
    "              stream[m] = ttyProto[m];\n" \
    "            }\n" \
    "          } else {\n" \
    "            stream.isRaw = false;\n" \
    "          }\n" \
    "        }\n" \
    "        return stream;\n" \
    "      },\n" \
    "    });\n" \
    "  }\n" \
    "}\n"

//! Returns a JavaScript string for the given UTF-8 string, or an empty handle if it is too long or cannot be created
static v8::MaybeLocal<v8::String> qore_v8_utf8_string(v8::Isolate* isolate, const QoreString& str) {
    assert(str.getEncoding() == QCS_UTF8);
    if (str.size() > static_cast<size_t>(v8::String::kMaxLength)) {
        return v8::MaybeLocal<v8::String>();
    }
    return v8::String::NewFromUtf8(isolate, str.c_str(), v8::NewStringType::kNormal, static_cast<int>(str.size()));
}

//! envCreated(env): passes the program's new process.env object to the program (the data of the function)
//! Records an exception thrown and not caught in a callback of the program's event loop (qoretechnologies/qore#7332)
/** Called by the program's \c uncaughtException listener (see the bootstrap code): without a listener, Node.js ends the
    host process for such an exception
*/
static void qore_v8_uncaught_exception(const v8::FunctionCallbackInfo<v8::Value>& info) {
    if (info.Length() < 1 || !info.Data()->IsExternal()) {
        return;
    }
    static_cast<QoreV8Program*>(info.Data().As<v8::External>()->Value())->setUncaughtError(info[0]);
}

void QoreV8Program::setUncaughtError(v8::Local<v8::Value> err) {
    // the first one is kept: it is the cause of what follows
    if (uncaught_error.IsEmpty()) {
        uncaught_error.Reset(isolate, err);
    }
}

int QoreV8Program::raiseUncaughtError(ExceptionSink* xsink) {
    if (uncaught_error.IsEmpty()) {
        return 0;
    }
    v8::Local<v8::Value> err = uncaught_error.Get(isolate);
    uncaught_error.Reset();
    if (xsink) {
        // the exception is raised again under a TryCatch so that it is converted as any JavaScript exception is
        v8::TryCatch tryCatch(isolate);
        isolate->ThrowException(err);
        if (!checkException(xsink, tryCatch)) {
            xsink->raiseException("JAVASCRIPT-EXCEPTION", "an exception was thrown and not caught in a callback of "
                "the program's event loop");
        }
    }
    return -1;
}

//! rejection([promise[, reason]]): records a rejection that nothing handled, or with no reason, that it was handled
//! later; with no argument, the first turn of the event loop after the seal has ended
static void qore_v8_rejection(const v8::FunctionCallbackInfo<v8::Value>& info) {
    if (!info.Data()->IsExternal()) {
        return;
    }
    QoreV8Program* pgm = static_cast<QoreV8Program*>(info.Data().As<v8::External>()->Value());
    if (!info.Length()) {
        pgm->endRejectionStart();
    } else if (info[0]->IsPromise()) {
        pgm->recordRejection(info[0].As<v8::Promise>(), info.Length() > 1 ? info[1] : v8::Local<v8::Value>());
    }
}

//! Returns the name of the built-in class of an error; no other name, as the name of a class can be any text
static const char* qore_v8_error_class(v8::Isolate* isolate, v8::Local<v8::Value> val) {
    static const char* const names[] = {"Error", "TypeError", "RangeError", "SyntaxError", "ReferenceError",
        "EvalError", "URIError", "AggregateError"};
    if (val->IsObject() && !val->IsProxy()) {
        // reads no property that has a getter
        v8::Local<v8::String> name = val.As<v8::Object>()->GetConstructorName();
        if (name->Length() < 20) {
            v8::String::Utf8Value str(isolate, name);
            for (const char* i : names) {
                if (*str && !strcmp(*str, i)) {
                    return i;
                }
            }
        }
    }
    return val->IsNativeError() ? "Error" : "other";
}

//! Sets the text of the reason of a rejection: its first characters, as one line; returns false if it is not complete
static bool qore_v8_rejection_text(v8::Isolate* isolate, v8::Local<v8::Context> context, v8::Local<v8::Value> val,
        std::string& text) {
    // a longer text is not read: V8 copies the whole of a text that is made of parts before it gives any of it
    constexpr int max_read = 1024 * 1024;
    v8::Local<v8::String> str;
    // made without running code of the program: no getter, no toString() and no trap of a Proxy
    if (!val->ToDetailString(context).ToLocal(&str) || str->Length() > max_read) {
        text = "(no text)";
        return false;
    }
    if (!str->Length()) {
        text = "(no text)";
        return true;
    }
    uint16_t buf[QoreV8Program::MaxRejectionText + 1];
    const bool all = str->Length() <= static_cast<int>(QoreV8Program::MaxRejectionText);
    unsigned len = all ? static_cast<unsigned>(str->Length()) : QoreV8Program::MaxRejectionText + 1;
#if V8_MAJOR_VERSION > 13 || (V8_MAJOR_VERSION == 13 && V8_MINOR_VERSION >= 6)
    str->WriteV2(isolate, 0, len, buf);
#else
    len = static_cast<unsigned>(str->Write(isolate, buf, 0, static_cast<int>(len),
        v8::String::NO_NULL_TERMINATION));
#endif
    // the character after the last one is read only to see a pair that would be cut
    unsigned end = all ? len : QoreV8Program::MaxRejectionText;
    if (!all && (buf[end - 1] & 0xfc00) == 0xd800 && (buf[end] & 0xfc00) == 0xdc00) {
        --end;
    }
    text.reserve(end);
    for (unsigned i = 0; i < end; ++i) {
        uint32_t c = buf[i];
        if ((c & 0xf800) == 0xd800) {
            if (c < 0xdc00 && i + 1 < end && (buf[i + 1] & 0xfc00) == 0xdc00) {
                c = 0x10000 + ((c - 0xd800) << 10) + (buf[++i] - 0xdc00);
            } else {
                c = 0xfffd;
            }
        } else if (c < 0x20 || (c >= 0x7f && c < 0xa0) || c == 0x2028 || c == 0x2029) {
            // no character that ends a line or controls a terminal
            c = ' ';
        }
        if (c < 0x80) {
            text += static_cast<char>(c);
        } else if (c < 0x800) {
            text += static_cast<char>(0xc0 | (c >> 6));
            text += static_cast<char>(0x80 | (c & 0x3f));
        } else if (c < 0x10000) {
            text += static_cast<char>(0xe0 | (c >> 12));
            text += static_cast<char>(0x80 | ((c >> 6) & 0x3f));
            text += static_cast<char>(0x80 | (c & 0x3f));
        } else {
            text += static_cast<char>(0xf0 | (c >> 18));
            text += static_cast<char>(0x80 | ((c >> 12) & 0x3f));
            text += static_cast<char>(0x80 | ((c >> 6) & 0x3f));
            text += static_cast<char>(0x80 | (c & 0x3f));
        }
    }
    return all;
}

void QoreV8Program::recordRejection(v8::Local<v8::Promise> promise, v8::Local<v8::Value> reason) noexcept {
    if (reason.IsEmpty()) {
        for (RejectionPromise& i : rejection_promises) {
            if (i.id && i.promise == promise) {
                std::lock_guard<std::mutex> guard(rejections_m);
                for (unsigned j = 0; j < rejections_kept; ++j) {
                    if (rejections[j].id == i.id) {
                        rejections[j].handled_later = true;
                        break;
                    }
                }
                i.promise.Reset();
                i.id = 0;
                break;
            }
        }
        return;
    }

    // no program lock is needed: the isolate lock is held
    const bool at_start = rejections_start;
    ++rejection_count;
    if (at_start) {
        ++rejection_start_count;
    }
    // only this thread adds a rejection, as it holds the isolate lock
    {
        std::lock_guard<std::mutex> guard(rejections_m);
        if (rejections_kept == MaxRejections) {
            return;
        }
    }
    try {
        v8::HandleScope handle_scope(isolate);
        v8::TryCatch tryCatch(isolate);
        Rejection r;
        r.error_class = qore_v8_error_class(isolate, reason);
        r.truncated = !qore_v8_rejection_text(isolate, isolate->GetCurrentContext(), reason, r.text);
        r.at_start = at_start;
        int us;
        r.us = q_epoch_us(us) * 1000000 + us;
        r.id = ++last_rejection_id;

        std::lock_guard<std::mutex> guard(rejections_m);
        // the promises of rejections that were taken are not needed any more, so one place at least is free
        RejectionPromise* place = nullptr;
        for (RejectionPromise& i : rejection_promises) {
            bool kept = false;
            for (unsigned j = 0; i.id && j < rejections_kept; ++j) {
                if (rejections[j].id == i.id) {
                    kept = true;
                    break;
                }
            }
            if (!kept) {
                place = &i;
                break;
            }
        }
        assert(place);
        place->promise.Reset(isolate, promise);
        place->promise.SetWeak();
        place->id = r.id;
        rejections[rejections_kept++] = std::move(r);
    } catch (const std::exception&) {
        // no memory for the text: the rejection is counted
    }
}

static int qore_v8_check_restricted(ExceptionSink* xsink, bool restricted) {
    if (!restricted) {
        xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "only a restricted program records the promise rejections "
            "that nothing handles; any other program reports them on standard error");
        return -1;
    }
    return 0;
}

QoreListNode* QoreV8Program::takeUnhandledRejections(ExceptionSink* xsink) {
    // another thread of the parent could have held the lock of the records when the child was created
    if (qore_v8_forked_child()) {
        xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "the promise rejections of a JavaScript program cannot be "
            "read in a child process created with fork()");
        return nullptr;
    }
    if (qore_v8_check_restricted(xsink, restricted)) {
        return nullptr;
    }
    Rejection taken[MaxRejections];
    unsigned size;
    {
        std::lock_guard<std::mutex> guard(rejections_m);
        size = rejections_kept;
        std::move(rejections, rejections + size, taken);
        rejections_kept = 0;
    }
    ReferenceHolder<QoreListNode> rv(new QoreListNode(hashdeclJavaScriptRejectionInfo->getTypeInfo()), xsink);
    for (unsigned i = 0; i < size; ++i) {
        const Rejection& r = taken[i];
        ReferenceHolder<QoreHashNode> h(new QoreHashNode(hashdeclJavaScriptRejectionInfo, xsink), xsink);
        h->setKeyValue("error_class", new QoreStringNode(r.error_class, QCS_UTF8), xsink);
        h->setKeyValue("text", new QoreStringNode(r.text, QCS_UTF8), xsink);
        h->setKeyValue("truncated", r.truncated, xsink);
        h->setKeyValue("handled_later", r.handled_later, xsink);
        h->setKeyValue("at_start", r.at_start, xsink);
        h->setKeyValue("time", DateTimeNode::makeAbsolute(currentTZ(), r.us / 1000000,
            static_cast<int>(r.us % 1000000)), xsink);
        rv->push(h.release(), xsink);
    }
    return *xsink ? nullptr : rv.release();
}

int64 QoreV8Program::getUnhandledRejectionCount(ExceptionSink* xsink, bool at_start) const {
    if (qore_v8_check_restricted(xsink, restricted)) {
        return 0;
    }
    return at_start ? rejection_start_count : rejection_count;
}

static void qore_v8_env_created(const v8::FunctionCallbackInfo<v8::Value>& info) {
    if (info.Length() < 1 || !info[0]->IsObject() || !info.Data()->IsExternal()) {
        return;
    }
    static_cast<QoreV8Program*>(info.Data().As<v8::External>()->Value())->setEnvObject(info[0].As<v8::Object>());
}

//! Gives the bootstrap data of a program that is not restricted the bridges to the host's environment and stdio
/** The environment bridge ("env") and envCreated(), and the stdio bridge ("stdio").  A restricted program gets none
    of them: its process.env is an empty frozen object that restricted-bootstrap.js makes, it has no stdio of the
    process, and no code of it may reach the functions that read and change the host's environment or read and write
    the process's descriptors, whether or not the bootstrap data is still reachable
*/
static int qore_v8_set_host_bootstrap_data(v8::Isolate* isolate, v8::Local<v8::Context> context,
        v8::Local<v8::Object> data, QoreV8Program* pgm) {
    // the functions with which the bootstrap code makes process.env use Qore's environment lock, and the function
    // with which it passes the new process.env object to the program
    v8::Local<v8::Object> env_bridge;
    v8::Local<v8::Function> env_created;
    // the functions with which the bootstrap code reads process.stdin and writes process.stdout and process.stderr
    // for a terminal, a pipe or a socket
    v8::Local<v8::Object> stdio_bridge;
    if (!qore_v8_create_env_bridge(isolate, context).ToLocal(&env_bridge)
        || !v8::Function::New(context, qore_v8_env_created, v8::External::New(isolate, pgm)).ToLocal(&env_created)
        || !qore_v8_create_stdio_bridge(isolate, context).ToLocal(&stdio_bridge)
        || !data->CreateDataProperty(context, v8::String::NewFromUtf8Literal(isolate, "env"),
            env_bridge).FromMaybe(false)
        || !data->CreateDataProperty(context, v8::String::NewFromUtf8Literal(isolate, "envCreated"),
            env_created).FromMaybe(false)
        || !data->CreateDataProperty(context, v8::String::NewFromUtf8Literal(isolate, "stdio"),
            stdio_bridge).FromMaybe(false)) {
        return -1;
    }
    return 0;
}

int QoreV8Program::setBootstrapData(ExceptionSink* xsink, const v8::TryCatch& tryCatch) {
    v8::Local<v8::Context> context = setup->context();

    v8::Local<v8::String> source_str;
    if (!qore_v8_utf8_string(isolate, source).ToLocal(&source_str)) {
        if (!checkException(xsink, tryCatch)) {
            xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "the JavaScript source of " QLLD " bytes is too long; "
                "the maximum is %d bytes", static_cast<int64>(source.size()), v8::String::kMaxLength);
        }
        return -1;
    }
    v8::Local<v8::String> label_str;
    if (!qore_v8_utf8_string(isolate, label).ToLocal(&label_str)) {
        if (!checkException(xsink, tryCatch)) {
            xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "the JavaScript source label of " QLLD " bytes is too "
                "long; the maximum is %d bytes", static_cast<int64>(label.size()), v8::String::kMaxLength);
        }
        return -1;
    }

    // before any code of the program runs, which can replace the global
    v8::Local<v8::Value> process_val;
    if (!context->Global()->Get(context, v8::String::NewFromUtf8Literal(isolate, "process")).ToLocal(&process_val)
            || !process_val->IsObject()) {
        if (!checkException(xsink, tryCatch)) {
            xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "cannot get the process object of the JavaScript "
                "program");
        }
        return -1;
    }
    node_process.Reset(isolate, process_val.As<v8::Object>());

    v8::Local<v8::Object> data = v8::Object::New(isolate);
    v8::Local<v8::Symbol> key = v8::Symbol::For(isolate,
        v8::String::NewFromUtf8Literal(isolate, QORE_V8_BOOTSTRAP_KEY));
    // the function with which the program's uncaughtException listener records an uncaught exception
    v8::Local<v8::Function> uncaught;
    if (!v8::Function::New(context, qore_v8_uncaught_exception, v8::External::New(isolate, this)).ToLocal(&uncaught)
        || !data->CreateDataProperty(context, v8::String::NewFromUtf8Literal(isolate, "source"),
            source_str).FromMaybe(false)
        || !data->CreateDataProperty(context, v8::String::NewFromUtf8Literal(isolate, "filename"),
            label_str).FromMaybe(false)
        || !data->CreateDataProperty(context, v8::String::NewFromUtf8Literal(isolate, "uncaught"),
            uncaught).FromMaybe(false)
        // a restricted program gets its own data, and never the bridges to the host's environment and stdio
        || (restricted ? setRestrictedBootstrapData(xsink, context, data)
            : qore_v8_set_host_bootstrap_data(isolate, context, data, this))
        || !context->Global()->DefineOwnProperty(context, key, data, v8::DontEnum).FromMaybe(false)) {
        if (!*xsink && !checkException(xsink, tryCatch)) {
            xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "cannot pass the source to the JavaScript program");
        }
        return -1;
    }
    return 0;
}

//! Refuses a dynamic import() in a restricted program: it would load any module of the runtime (qore#6845)
static v8::MaybeLocal<v8::Promise> qore_v8_restricted_import(v8::Local<v8::Context> context,
        v8::Local<v8::Data> host_defined_options, v8::Local<v8::Value> resource_name, v8::Local<v8::String> specifier,
        v8::Local<v8::FixedArray> import_attributes) {
    v8::Isolate* isolate = v8::Isolate::GetCurrent();
    v8::Local<v8::Promise::Resolver> resolver;
    if (!v8::Promise::Resolver::New(context).ToLocal(&resolver)) {
        return v8::MaybeLocal<v8::Promise>();
    }
    v8::Local<v8::Value> err = v8::Exception::Error(v8::String::NewFromUtf8Literal(isolate,
        "QORE_TENANT_DENIED_BUILTIN: import() is not available in a restricted program"));
    if (resolver->Reject(context, err).IsNothing()) {
        return v8::MaybeLocal<v8::Promise>();
    }
    return resolver->GetPromise();
}

#if V8_MAJOR_VERSION > 13 || (V8_MAJOR_VERSION == 13 && V8_MINOR_VERSION >= 1)
//! Restricted programs refuse imports as before
static v8::MaybeLocal<v8::Promise> qore_v8_restricted_import_phase(v8::Local<v8::Context> context,
        v8::Local<v8::Data> host_defined_options, v8::Local<v8::Value> resource_name, v8::Local<v8::String> specifier,
        [[maybe_unused]] v8::ModuleImportPhase phase, v8::Local<v8::FixedArray> import_attributes) {
    return qore_v8_restricted_import(context, host_defined_options, resource_name, specifier, import_attributes);
}
#endif

//! Restricted programs refuse imports as before; see cmake/CheckV8ImportCallbacks.cmake
static void qore_v8_refuse_imports(v8::Isolate* isolate) {
    isolate->SetHostImportModuleDynamicallyCallback(qore_v8_restricted_import);
#if V8_MAJOR_VERSION > 13 || (V8_MAJOR_VERSION == 13 && V8_MINOR_VERSION >= 1)
    isolate->SetHostImportModuleWithPhaseDynamicallyCallback(qore_v8_restricted_import_phase);
#endif
}

//! Returns a copy of the bytes of the body of a request, or nullptr with an exception
/** The size is read once, and checked before the only copy is made.  The buffer of the bytes can be detached, shorter
    than when the program gave it, or shared: only what is there when it is copied counts, and the host uses the copy
*/
static BinaryNode* qore_v8_copy_body(ExceptionSink* xsink, v8::Local<v8::Uint8Array> bytes, int64 max_size) {
    size_t size = bytes->ByteLength();
    if (size > static_cast<uint64_t>(max_size)) {
        xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "the body of the request is larger than the limit of " QLLD
            " bytes", max_size);
        return nullptr;
    }
    SimpleRefHolder<BinaryNode> body(new BinaryNode);
    if (!size) {
        return body.release();
    }
    if (body->preallocate(size)) {
        xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "there is no memory for the body of the request");
        return nullptr;
    }
    size_t copied = bytes->CopyContents(const_cast<void*>(body->getPtr()), size);
    assert(copied <= size);
    if (copied < size) {
        body->setSize(copied);
    }
    return body.release();
}

//! bridge(json, body), bodyAccount(json): calls the host's code with a JSON string and returns its JSON string
/** The template argument tells which: the bridge for network requests, or the account of the request bodies

    Only a string and a copy of bytes cross: the host gets no JavaScript object, and the program gets no Qore value; a
    Qore exception is raised in JavaScript as the string "ERR: desc" (see QoreV8Program::raiseV8Exception())
*/
template <bool ACCOUNT>
static void qore_v8_restricted_bridge(const v8::FunctionCallbackInfo<v8::Value>& info) {
    v8::Isolate* isolate = info.GetIsolate();
    ExceptionSink xsink;
    QoreV8Program* pgm = info.Data()->IsExternal()
        ? static_cast<QoreV8Program*>(info.Data().As<v8::External>()->Value()) : nullptr;
    const ResolvedCallReferenceNode* bridge = !pgm ? nullptr
        : ACCOUNT ? pgm->getRestrictedBodyAccount() : pgm->getRestrictedBridge();
    if (!bridge) {
        xsink.raiseException("JAVASCRIPT-PROGRAM-ERROR", ACCOUNT
            ? "the restricted program has no account of its request bodies"
            : "the restricted program has no network bridge");
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }
    const char* name = ACCOUNT ? "account of the request bodies" : "network bridge";
    QoreV8CallbackTermination termination(isolate, pgm);
    // the body of a request comes as bytes only if the host asked for it
    int64 max_body_size = ACCOUNT ? 0 : pgm->getRestrictedMaxBodySize();
    bool has_body = max_body_size && info.Length() == 2;
    if ((info.Length() != 1 && !has_body) || !info[0]->IsString() || (has_body && !info[1]->IsUint8Array())) {
        xsink.raiseException("JAVASCRIPT-PROGRAM-ERROR", "the %s takes one string%s", name,
            max_body_size ? ", and the bytes of a body" : "");
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }
    // the length of a string is known without its bytes, and its UTF-8 string is never shorter
    int64 max_size = pgm->getRestrictedMaxRequestSize();
    if (max_size && info[0].As<v8::String>()->Length() > max_size) {
        xsink.raiseException("JAVASCRIPT-PROGRAM-ERROR", "the request is larger than the limit of " QLLD " bytes",
            max_size);
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }
    {
        // the request is checked before it is written out and copied, as the data that the program returns
        QoreV8Program::ConversionHelper ch(*pgm);
        if (!pgm->checkConversionString(&xsink, info[0].As<v8::String>(), QORE_V8_STRING_SIZE)) {
            QoreV8Program::raiseV8Exception(xsink, isolate);
            return;
        }
    }
    v8::String::Utf8Value json(isolate, info[0]);
    if (!*json) {
        xsink.raiseException("JAVASCRIPT-PROGRAM-ERROR", "the argument of the %s cannot be read", name);
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }
    ReferenceHolder<QoreListNode> args(new QoreListNode(autoTypeInfo), &xsink);
    args->push(new QoreStringNode(*json, json.length(), QCS_UTF8), &xsink);
    if (has_body) {
        BinaryNode* body = qore_v8_copy_body(&xsink, info[1].As<v8::Uint8Array>(), max_body_size);
        if (!body) {
            QoreV8Program::raiseV8Exception(xsink, isolate);
            return;
        }
        args->push(body, &xsink);
    }
    ValueHolder rv(bridge->execValue(*args, &xsink), &xsink);
    if (xsink) {
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }
    if (rv->getType() != NT_STRING) {
        xsink.raiseException("JAVASCRIPT-PROGRAM-ERROR", "the %s must return a string", name);
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }
    QoreStringValueHelper str(*rv, QCS_UTF8, &xsink);
    if (xsink) {
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }
    v8::Local<v8::String> out;
    if (!v8::String::NewFromUtf8(isolate, str->c_str(), v8::NewStringType::kNormal, static_cast<int>(str->size()))
            .ToLocal(&out)) {
        return;
    }
    info.GetReturnValue().Set(out);
}

//! lockImports(): installs the refusal of dynamic import() (the bootstrap's first statement, after Node's own setup)
static void qore_v8_restricted_lock_imports(const v8::FunctionCallbackInfo<v8::Value>& info) {
    qore_v8_refuse_imports(info.GetIsolate());
}

int QoreV8Program::setRestrictedBootstrapData(ExceptionSink* xsink, v8::Local<v8::Context> context,
        v8::Local<v8::Object> data) {
    v8::Local<v8::Function> lock_imports;
    if (!v8::Function::New(context, qore_v8_restricted_lock_imports).ToLocal(&lock_imports)
        || !data->CreateDataProperty(context, v8::String::NewFromUtf8Literal(isolate, "lockImports"), lock_imports)
            .FromMaybe(false)) {
        return -1;
    }
    // the function with which the program's listeners record the rejections that nothing handles
    v8::Local<v8::Function> rejection;
    if (!v8::Function::New(context, qore_v8_rejection, v8::External::New(isolate, this)).ToLocal(&rejection)
        || !data->CreateDataProperty(context, v8::String::NewFromUtf8Literal(isolate, "rejection"), rejection)
            .FromMaybe(false)) {
        return -1;
    }
    // the directories whose files the program may load
    v8::Local<v8::Array> roots = v8::Array::New(isolate, static_cast<int>(restricted_roots.size()));
    for (size_t i = 0; i < restricted_roots.size(); ++i) {
        v8::Local<v8::String> root;
        if (!v8::String::NewFromUtf8(isolate, restricted_roots[i].c_str()).ToLocal(&root)
            || !roots->Set(context, static_cast<uint32_t>(i), root).FromMaybe(false)) {
            return -1;
        }
    }
    if (!data->CreateDataProperty(context, v8::String::NewFromUtf8Literal(isolate, "roots"), roots)
            .FromMaybe(false)) {
        return -1;
    }
    // the host bridge of network requests and the account of their bodies: functions that call the Qore code that the
    // module gave, which the program holds for its lifetime
    auto add_function = [&](const char* name, v8::FunctionCallback callback) {
        v8::Local<v8::Function> f;
        v8::Local<v8::String> key;
        return v8::Function::New(context, callback, v8::External::New(isolate, this)).ToLocal(&f)
            && v8::String::NewFromUtf8(isolate, name).ToLocal(&key)
            && data->CreateDataProperty(context, key, f).FromMaybe(false);
    };
    if ((restricted_bridge && !add_function("bridge", qore_v8_restricted_bridge<false>))
        || (restricted_body_account && !add_function("bodyAccount", qore_v8_restricted_bridge<true>))) {
        return -1;
    }
    // whether the bridge takes the body of a request as bytes
    if (!data->CreateDataProperty(context, v8::String::NewFromUtf8Literal(isolate, "bodyBytes"),
            v8::Boolean::New(isolate, restricted_max_body_size > 0)).FromMaybe(false)) {
        return -1;
    }
    return 0;
}

//! Returns true if the calling code is refused the runtime: its scripts have file, process and network access that no
//! sandbox sees (Fixes qoretechnologies/qore#6845)
/** As every method of the classes of the module (\c UNCONTROLLED_API), a program is refused to code that a sandbox
    governs unless the sandbox allows uncontrolled APIs (\c SandboxManager::setUncontrolledApiPolicy()); this check
    also covers a program that the module's own code creates for its caller
*/
static bool qore_v8_refuses_caller() {
#ifdef _QORE_HAS_SANDBOX_UNCONTROLLED_API_POLICY
    return !qore_sandbox_allows_uncontrolled_apis(QoreSandboxManagerHelper::Policy);
#else
    QoreSandboxManagerHelper governing(QoreSandboxManagerHelper::Policy);
    return static_cast<bool>(governing);
#endif
}

int QoreV8Program::initProgram(ExceptionSink* xsink) {
    if (qore_v8_refuses_caller()) {
        xsink->raiseException("INVALID-FUNCTION-ACCESS", "the sandbox that governs the calling code does not allow "
            "uncontrolled APIs, which a JavaScript program is: its code has file, process and network access that no "
            "sandbox controls (see SandboxManager::setUncontrolledApiPolicy())");
        return -1;
    }
    if (qore_v8_forked_child()) {
        xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "a JavaScript program cannot be created in a child process "
            "created with fork(): the V8 and Node.js threads of the parent process do not exist in the child");
        return -1;
    }
    // the constructor created no environment with less stack left; the program's own code runs here
    if (qore_v8_check_stack(xsink, QORE_V8_CREATE_STACK_MARGIN)) {
        return -1;
    }
    if (!valid || !isolate) {
        xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "Could not initialize JavaScript program");
        return -1;
    }

    // the thread that runs the program's code counts in opcount while it holds the isolate lock, so that a wrapper
    // that another thread destroys meanwhile defers the reset of its handle (qoretechnologies/qore#7963); opcount
    // is decremented after the isolate lock is released
    {
        AutoLocker al(m);
        waitForResetsLocked();
        ++opcount;
    }
    class InitOpcountHelper {
    public:
        //! set when the thread owns the program's gate
        bool gate = false;

        InitOpcountHelper(QoreV8Program* pgm, ExceptionSink* xsink) : pgm(pgm), xsink(xsink) {
        }
        ~InitOpcountHelper() {
            // after the isolate lock, as in QoreV8ProgramHelper
            if (gate) {
                pgm->leaveGate();
            }
            pgm->decrementOpcount(xsink);
        }
    private:
        QoreV8Program* pgm;
        ExceptionSink* xsink;
    } init_opcount_helper(this, xsink);

    // the thread that runs the program's first code owns its gate, as every thread that runs code of the program
    // (qoretechnologies/qore#10082): a thread that the code gives a function to waits at the gate, not for the isolate
    // lock, and this thread's entries from callbacks are nested ones; no other thread knows the program, so the gate
    // is free
    if (enterGate(xsink)) {
        return -1;
    }
    init_opcount_helper.gate = true;

    {
        // no other thread knows the program before its code runs, so that it cannot have ended when the lock is taken
        // (see checkUsable())
        v8::Locker locker(isolate);
        // the handles of the objects destroyed by other threads while this thread runs the program's code; declared
        // after the isolate lock, so that it runs before the lock is released
        class InitPendingResetHelper {
        public:
            InitPendingResetHelper(QoreV8Program* pgm) : pgm(pgm) {
            }
            ~InitPendingResetHelper() {
                pgm->resetPendingHandles();
            }
        private:
            QoreV8Program* pgm;
        } init_pending_reset_helper(this);

        v8::Isolate::Scope isolate_scope(isolate);
        setStackLimit();
        v8::HandleScope handle_scope(isolate);
        // a heap check requested while the program is created is made when its code runs; a new program has no
        // failed drain to recover from, so the scope's result needs no check here
        QoreV8HeapCheckScope heap_check_scope(this);
        assert(heap_check_scope);
        // The v8::Context needs to be entered when node::CreateEnvironment() and
        // node::LoadEnvironment() are being called.
        v8::Context::Scope context_scope(setup->context());
        v8::TryCatch tryCatch(isolate);

        // Set ctx and global early so checkException() can use them if LoadEnvironment fails
        ctx.Reset(isolate, setup->context());
        global.Reset(isolate, setup->context()->Global());

        // Pass the source and its label to the bootstrap code below in this program's own context.  They must never
        // be passed in the process environment: it is shared by all programs, so a program constructed in another
        // thread at the same time would run this program's source, and on musl (whose setenv() is not thread-safe
        // and frees the value it replaces) concurrent updates corrupt the heap
        if (setBootstrapData(xsink, tryCatch)) {
            valid = false;
            ctx.Reset();
            heap_check_drain.Reset();
            global.Reset();
            env_object.Reset();
            return -1;
        }

        // Intercept Node.js exit() to mark the program invalid instead of terminating the Qore process
        node::SetProcessExitHandler(env, [this](node::Environment* env, int exit_code) {
            printd(5, "Node.js requested process exit with code %d; marking program invalid\n", exit_code);
            AutoLocker al(m);
            valid = false;
        });

        // Inject the 'qore' global object for accessing Qore namespaces, classes, functions, and constants
        // This must happen before LoadEnvironment() which executes the user's code
        // a restricted program gets no access to Qore's namespaces (qoretechnologies/qore#6845)
        if (!restricted) {
            v8::Local<v8::Context> context = setup->context();
            const QoreNamespace* rootNS = qpgm->getRootNS();
            if (rootNS) {
                v8::Local<v8::Object> qoreGlobal = QoreV8NamespaceWrapper::create(
                    isolate, context, this, *rootNS);
                v8::MaybeLocal<v8::String> key = v8::String::NewFromUtf8(isolate, "qore");
                if (!key.IsEmpty()) {
                    global.Get(isolate)->Set(context, key.ToLocalChecked(), qoreGlobal).Check();
                }
            }
        }

        // Set up the Node.js instance for execution, and run code inside of it.
        // There is also a variant that takes a callback and provides it with
        // the `require` and `process` objects, so that it can manually compile
        // and run scripts as needed.
        // The `require` function inside this script does *not* access the file
        // system, and can only load built-in Node.js modules.
        // `module.createRequire()` is being used to create one that is able to
        // load files from the disk, and uses the standard CommonJS file loader
        // instead of the internal-only `require` function.

        // the bootstrap data is removed from the global object before any other code is run
        // a restricted program's bootstrap is strict from its first line: restricted-bootstrap.js declares itself
        // strict, but its directive follows this prefix, so it was never a directive (qoretechnologies/qore#7332)
        QoreStringMaker envstr("%sconst _qoreBootKey = Symbol.for('" QORE_V8_BOOTSTRAP_KEY "');\n"
            "const _qoreBoot = globalThis[_qoreBootKey];\n"
            "delete globalThis[_qoreBootKey];\n", restricted ? "'use strict';\n" : "");
        // an exception thrown and not caught in a callback of the event loop (a timer, an I/O callback) would end the
        // host process: without a listener, Node.js exits.  It is recorded, and raised to the Qore code that runs the
        // event loop, unless the program handles it with its own listener (qoretechnologies/qore#7332).  The listener
        // is installed on the real process object before any code of the program runs, as a restricted program gets
        // a minimal process instead.  It runs no code of the program: it neither converts nor inspects the thrown
        // value (which could run the program's code and throw, and a throw in the listener ends the process), it is
        // strict, so that no stack trace of the program's code reveals the process object as its receiver, and a
        // failure in it is ignored.  A trusted program's exception is reported by a warning with a fixed text; a
        // restricted program's output is dropped, so it reports none
        envstr.concat(
            "(function () {\n"
            "  'use strict';\n"
            "  const _qoreProcess = process;\n"
            "  const _qoreUncaught = _qoreBoot.uncaught;\n"
            "  const _qoreWarn = ");
        envstr.concat(restricted ? "false" : "true");
        envstr.concat(";\n"
            "  _qoreProcess.on('uncaughtException', function (err) {\n"
            "    'use strict';\n"
            "    try {\n"
            "      if (_qoreProcess.listenerCount('uncaughtException') === 1) {\n"
            "        _qoreUncaught(err);\n"
            "        if (_qoreWarn) {\n"
            "          _qoreProcess.emitWarning('an exception was thrown and not caught in a callback of the event "
                "loop; it is raised to the code that runs the loop');\n"
            "        }\n"
            "      }\n"
            "    } catch (e) {\n"
            "    }\n"
            "  });\n"
            "})();\n");
        if (restricted) {
            // the program is built by restricted-bootstrap.js: it gets neither the host's environment nor its stdio
            envstr.concat(QORE_V8_RESTRICTED_BOOTSTRAP);
        } else {
            envstr.concat(
                QORE_V8_PROCESS_ENV_BOOTSTRAP
                QORE_V8_PROCESS_STDIO_BOOTSTRAP
                "const publicRequire = require('module').createRequire("
                "process.cwd() + '/');\nglobalThis.require = publicRequire;\n");
            if (transpile_ts) {
                v8::Local<v8::String> compiler_name, compiler_json;
                if (!v8::String::NewFromUtf8(isolate, QORE_TYPESCRIPT_MODULE).ToLocal(&compiler_name)
                        || !v8::JSON::Stringify(setup->context(), compiler_name).ToLocal(&compiler_json)) {
                    if (!checkException(xsink, tryCatch)) {
                        xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "Cannot encode the TypeScript compiler path");
                    }
                    valid = false;
                    ctx.Reset();
                    heap_check_drain.Reset();
                    global.Reset();
                    env_object.Reset();
                    return -1;
                }
                v8::String::Utf8Value compiler_source(isolate, compiler_json);
                if (!*compiler_source) {
                    xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "Cannot convert the TypeScript compiler path");
                    valid = false;
                    ctx.Reset();
                    heap_check_drain.Reset();
                    global.Reset();
                    env_object.Reset();
                    return -1;
                }
                envstr.concat("const _tsModule = ");
                envstr.concat(*compiler_source);
                envstr.concat(";\n");
                envstr.concat(
                    "const _tsStrip = require('module').stripTypeScriptTypes;\n"
                    "let _tsSource;\n"
                    "if (typeof _tsStrip === 'function' && process.features.typescript !== false) {\n"
                    "  _tsSource = _tsStrip(_qoreBoot.source, { mode: 'transform' });\n"
                    "} else {\n"
                    // Debian/Ubuntu build Node without Amaro. Use their separately packaged compiler;
                    // preserve script/module semantics and report syntax errors before executing any code.
                    "  let _ts;\n"
                    "  try { _ts = publicRequire(_tsModule); } catch (err) {\n"
                    "    if (err.code !== 'MODULE_NOT_FOUND' || "
                        "!err.message.startsWith(\"Cannot find module '\" + _tsModule + \"'\")) throw err;\n"
                    "    throw new Error('QORE_TYPESCRIPT_UNAVAILABLE: install the typescript package "
                        "or use Node.js with built-in TypeScript support');\n"
                    "  }\n"
                    "  const result = _ts.transpileModule(_qoreBoot.source, {\n"
                    // The source label belongs to the VM stack trace; it must not select TypeScript's
                    // JSON, declaration-file, or JavaScript parser modes based on a filename suffix.
                    "    fileName: 'qore-typescript-input.ts', reportDiagnostics: true,\n"
                    "    compilerOptions: { target: _ts.ScriptTarget.ESNext, module: _ts.ModuleKind.ESNext }\n"
                    "  });\n"
                    "  const errors = (result.diagnostics || [])"
                    ".filter(d => d.category === _ts.DiagnosticCategory.Error);\n"
                    "  if (errors.length) {\n"
                    "    throw new SyntaxError(errors.map(d => _ts.flattenDiagnosticMessageText(d.messageText, '\\n'))"
                        ".join('\\n'));\n"
                    "  }\n"
                    "  _tsSource = result.outputText;\n"
                    "}\n"
                    "publicRequire('node:vm').runInThisContext(_tsSource, {\n"
                    "  'filename': _qoreBoot.filename\n"
                    "});"
                );
            } else {
                envstr.concat(
                    "publicRequire('node:vm').runInThisContext(_qoreBoot.source, {\n"
                    "  'filename': _qoreBoot.filename\n"
                    "});"
                );
            }
        }
        v8::MaybeLocal<v8::Value> loadenv_ret = node::LoadEnvironment(env, envstr.c_str());
        if (restricted) {
            // also after the load, should Node have installed its callback again
            qore_v8_refuse_imports(isolate);
        }
        if (loadenv_ret.IsEmpty()) {
            // Call checkException() while valid is still true so we can properly convert the exception
            if (!checkException(xsink, tryCatch)) {
                xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "Unknown error initializing program");
            }
            // Now mark as invalid after exception handling is complete
            valid = false;
            // Reset ctx and global since init failed
            ctx.Reset();
            heap_check_drain.Reset();
            global.Reset();
            env_object.Reset();
            return -1;
        }

        // Check if process.exit() was called during LoadEnvironment(), which would have marked
        // the program invalid via SetProcessExitHandler
        if (!valid) {
            if (!checkException(xsink, tryCatch)) {
                xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR",
                    "JavaScript program called process.exit() during initialization");
            }
            ctx.Reset();
            heap_check_drain.Reset();
            global.Reset();
            env_object.Reset();
            return -1;
        }

    }

    AutoLocker al(global_lock);
    pset.insert(this);

    return 0;
}

std::atomic<bool> QoreV8Program::shutting_down(false);

thread_local int QoreV8ValueDepthHelper::depth = 0;

void QoreV8Program::freeEnvironmentForShutdown() {
    qore_v8_setup_t s;
    {
        AutoLocker al(m);
        s = std::move(setup);
    }
}

bool QoreV8Program::shutdown() {
    shutting_down.store(true);
    // NOTE: a snapshot of the program set is taken under the global lock rather than iterating the set
    // directly; other threads insert entries in init() and erase them in the destructor, and iterating the
    // set while another thread modifies it invalidates the iterator.  The global lock cannot be held across
    // deleteIntern(), because the program destructor acquires the global lock with the program lock held
    // a reference is taken to each program, so that a thread that destroys it or releases it meanwhile cannot free
    // it while it is used here; a program whose count is already 0 is being freed (its destructor waits for the
    // global lock to remove it from the set), and it is left out
    std::vector<QoreV8Program*> progs;
    {
        AutoLocker al(global_lock);
        progs.reserve(pset.size());
        for (QoreV8Program* i : pset) {
            if (i->weakRefs.optRef()) {
                progs.push_back(i);
            }
        }
    }

    bool rv = true;
    ExceptionSink xsink;
    for (QoreV8Program* i : progs) {
        // the reference is released after the call, also if it throws
        class WeakDerefHelper {
        public:
            WeakDerefHelper(QoreV8Program* pgm) : pgm(pgm) {
            }

            ~WeakDerefHelper() {
                pgm->weakDeref();
            }

        private:
            QoreV8Program* pgm;
        } weak_deref_helper(i);
        if (!i->deleteIntern(&xsink, true)) {
            // JavaScript code is still being executed in this program in another thread; deleteIntern() has
            // flagged the program for destruction when the operation in progress completes.  The node
            // environment must not be torn down here, as it is still in use
            rv = false;
        }
    }
    return rv;
}

void QoreV8Program::drainPlatformTasks() {
    assert(isolate);
    assert(end_mark && end_mark->get());
    // NOTE: the node::CommonEnvironmentSetup destructor unregisters the isolate from the platform before disposing
    // of the isolate, and only Isolate::Dispose() cancels and joins the isolate's concurrent tasks (ex: an async
    // WebAssembly compilation started with WebAssembly.compile()).  A concurrent task that completes in between
    // posts a foreground task to the per-isolate task runner, which unregistering the isolate is concurrently
    // tearing down; the unsynchronized access to its async handle crashes the process in uv_async_send().  Node
    // no longer drains the platform when the environment is freed (nodejs/node#51290), so all concurrent tasks
    // are waited for here while the isolate is still registered.  The foreground tasks are taken from the queue
    // without being run, as the program's end mark is set (see QoreV8Platform).  The mark holds for all tasks that
    // are posted later, too.
    // JavaScript execution is disallowed, as the environment has been stopped; no context is entered, so
    // the tasks are taken outside of a node callback scope, which would otherwise drain the tick queue
    v8::Locker locker(isolate);
    tasks_drained = true;
    v8::Isolate::Scope isolate_scope(isolate);
    setStackLimit();
    v8::Isolate::DisallowJavascriptExecutionScope disallow_js(isolate,
        v8::Isolate::DisallowJavascriptExecutionScope::THROW_ON_FAILURE);
    v8::HandleScope handle_scope(isolate);
    platform->DrainTasks(isolate);
}

void QoreV8Program::deleteInForkedChild(ExceptionSink* xsink) {
    assert(qore_v8_forked_child());
    // the child runs only the thread that called fork(); no lock is acquired, since another thread of the parent
    // could have held it when the process was copied
    if (opcount) {
        // JavaScript code was being executed when the process was copied: by a thread that does not exist in the
        // child, or by the thread that called fork() from Qore code called by JavaScript, which destroys the program
        // when the call returns
        to_destroy = true;
        return;
    }
    valid = false;
    to_destroy = false;
    self = nullptr;
    if (save_ref_callback) {
        save_ref_callback.release()->deref(xsink);
    }
    for (ResolvedCallReferenceNode** code : {&restricted_bridge, &restricted_body_account}) {
        if (*code) {
            (*code)->deref(xsink);
            *code = nullptr;
        }
    }
    // the Qore objects referenced by JavaScript are released; the persistent handles of the references are not
    // accessed, so the references themselves are never freed
    for (auto* ref : objectRefs) {
        if (ref->qobj) {
            QoreObject* qobj = ref->qobj;
            ref->qobj = nullptr;
            qobj->tDeref();
        }
    }
    objectRefs.clear();
    nsDataRefs.clear();
    // the persistent handles of the functions are not accessed, so their data are never freed
    ownedFunctionDataRefs.clear();
    abandonInForkedChild();
}

void QoreV8Program::abandonInForkedChild() {
    assert(qore_v8_forked_child());
    // the environment, its event loop and the isolate are never freed in the child
    node::CommonEnvironmentSetup* abandoned = setup.release();
    (void)abandoned;
    // no lock is acquired (as for the program's lock above): another thread of the parent could have held the
    // environment's lock in terminate() when the process was copied
    env = nullptr;
    forgetHandle(ctx);
    forgetHandle(global);
    forgetHandle(env_object);
    forgetHandle(uncaught_error);
    forgetHandle(node_process);
    for (RejectionPromise& i : rejection_promises) {
        forgetHandle(i.promise);
    }
    forgetHandle(heap_check_drain);
    for (auto& i : classTemplateCache) {
        forgetHandle(i.second);
    }
    for (v8::Global<v8::Value>& h : pending_resets) {
        forgetHandle(h);
    }
}

bool QoreV8Program::deleteIntern(ExceptionSink* xsink, bool wait_done) {
    printd(5, "QoreV8Program::deleteIntern() this: %p\n", this);
    if (qore_v8_forked_child()) {
        deleteInForkedChild(xsink);
        return true;
    }

    // the destroying thread's own reference to the program, released last: a thread that finds the destruction
    // claimed returns at once and can release the program's last reference (see weakDeref())
    class WeakRefHolder {
    public:
        ~WeakRefHolder() {
            if (pgm) {
                pgm->weakDeref();
            }
        }

        QoreV8Program* pgm = nullptr;
    } weak_holder;

    // the Qore values that the program releases, which can run Qore code: they are released after the destruction
    // is marked as done (declared before the helper that marks it, so that they are destroyed after it), so that no
    // thread that waits for the destruction (shutdown()) depends on Qore code
    ReferenceHolder<ResolvedCallReferenceNode> save_ref(xsink);
    ReferenceHolder<ResolvedCallReferenceNode> bridge(xsink);
    ReferenceHolder<ResolvedCallReferenceNode> body_account(xsink);
    class QoreObjectsHolder {
    public:
        ~QoreObjectsHolder() {
            for (QoreObject* qobj : qobjs) {
                qobj->tDeref();
            }
            if (self) {
                self->tDeref();
            }
        }

        std::vector<QoreObject*> qobjs;
        // the program's own object
        QoreObject* self = nullptr;
    } qobjs_holder;

    // the environment of a program destroyed before, freed after the program's lock while the module shuts down
    qore_v8_setup_t done_setup;
    {
        AutoLocker al(m);
        {
            // values_m is a leaf lock: it is not held while this thread waits for the destruction below
            std::lock_guard<std::mutex> guard(values_m);
            qobjs_holder.self = self;
            self = nullptr;
            if (opcount) {
                to_destroy = true;
                // The last operation can be blocked in a promise wait. The handle lives until opcount is zero.
                if (loop_wakeup) {
                    uv_async_send(loop_wakeup);
                }
            }
        }
        if (opcount) {
            return false;
        }
        // exactly one thread destroys the program's V8 resources: the destruction can be started at the same time by
        // the last thread that leaves the isolate (a deferred destruction; see decrementOpcount()) and by the release
        // of the program's last reference (destructor() and deref() each call this function)
        if (destroy_state == DestroyState::DESTROYING) {
            // a thread that releases a reference needs nothing from the destruction, and it returns at once, as it can
            // hold what the destroying thread needs; only shutdown() waits, as it frees the environment after the
            // destruction (its caller holds a reference to the program); the destroying thread itself never waits for
            // its own destruction
            if (!wait_done || destroy_tid == q_gettid()) {
                return true;
            }
            while (destroy_state == DestroyState::DESTROYING) {
                destroy_done.wait(m);
            }
            // the destroying thread can have missed the shutdown, so the environment is freed below if it is left
        }
        if (destroy_state == DestroyState::DONE) {
            // a program destroyed before the module shuts down keeps its environment until then
            // (freed after the program's lock is released)
            if (shutting_down.load() && setup) {
                done_setup = std::move(setup);
            }
            return true;
        }
        destroy_state = DestroyState::DESTROYING;
        destroy_tid = q_gettid();
        weakRef();
        weak_holder.pgm = this;
        std::lock_guard<std::mutex> guard(values_m);
        if (valid) {
            valid = false;
            if (to_destroy) {
                to_destroy = false;
            }
        }
        // the callbacks are taken out under the locks and released after the destruction
        save_ref = save_ref_callback.release();
        bridge = restricted_bridge;
        restricted_bridge = nullptr;
        body_account = restricted_body_account;
        restricted_body_account = nullptr;
    }

    {
        // the destruction is marked as done however this block is left, and the threads that wait for it are woken
        class DestroyDoneHelper {
        public:
            DestroyDoneHelper(QoreV8Program* pgm) : pgm(pgm) {
            }

            ~DestroyDoneHelper() {
                AutoLocker al(pgm->m);
                pgm->destroy_state = DestroyState::DONE;
                pgm->destroy_tid = 0;
                pgm->destroy_done.broadcast();
            }

        private:
            QoreV8Program* pgm;
        } destroy_done_helper(this);

        // no foreground task of the program is run from here on (see drainPlatformTasks())
        if (end_mark) {
            end_mark->set();
        }

        // the environment is taken under its lock, so that terminate() in another thread never stops one being freed
        node::Environment* stop_env;
        {
            std::lock_guard<std::mutex> guard(env_lock);
            if (loop_wakeup) {
                uv_close(reinterpret_cast<uv_handle_t*>(loop_wakeup), [](uv_handle_t* h) {
                    delete reinterpret_cast<uv_async_t*>(h);
                });
                loop_wakeup = nullptr;
            }
            stop_env = env;
            env = nullptr;
        }
        if (stop_env) {
            node::Stop(stop_env);
        }

        {
            // the handles are reset with the isolate lock held, as V8 requires of an isolate that more than one
            // thread uses; no thread runs code of the isolate (opcount is 0 and the program is no longer valid),
            // and no thread that releases a reference waits for this one (see above)
            std::optional<v8::Locker> locker;
            std::optional<v8::Isolate::Scope> isolate_scope;
            if (isolate) {
                locker.emplace(isolate);
                isolate_scope.emplace(isolate);
                // V8 keeps the part of the stack that it takes for a thread's frames with the isolate: the last thread
                // that ran code can have had a smaller stack than this one
                setStackLimit();
            }
            if (stop_env) {
                drainPlatformTasks();
            }
            deleteHandles(qobjs_holder.qobjs);
        }

        // the environment is freed before the destruction is marked as done, so that shutdown() never frees it while
        // this thread destroys the program
        if (shutting_down.load()) {
            freeEnvironmentForShutdown();
        }
    }
    return true;
}

void QoreV8Program::deleteHandles(std::vector<QoreObject*>& qobjs) {
    // Clean up tracked object references (deref QoreObjects wrapped by JS)
    std::set<QoreV8ObjectRef*> refs_to_clean;
    {
        std::lock_guard<std::mutex> guard(values_m);
        refs_to_clean.swap(objectRefs);
    }
    for (auto* ref : refs_to_clean) {
        if (ref->qobj) {
            qobjs.push_back(ref->qobj);
            ref->qobj = nullptr;
        }
        ref->persistent.Reset();
        delete ref;
    }

    // release the data of the JavaScript functions made from Qore code for the functions
    releaseOwnedFunctionData();

    // reset the handles of the objects destroyed while another thread ran code of the isolate
    // (qoretechnologies/qore#7963); none are added once the program is no longer valid
    {
        std::list<v8::Global<v8::Value>> l;
        {
            AutoLocker al(m);
            l.swap(pending_resets);
        }
        for (v8::Global<v8::Value>& h : l) {
            h.Reset();
        }
    }

    // Clean up tracked namespace data (persistent handles + cache entries)
    for (auto* d : nsDataRefs) {
        d->persistent.Reset();
        // cache entries are v8::Global<v8::Value> - destroyed by map destructor
        delete d;
    }
    nsDataRefs.clear();

    // Clean up class template cache
    classTemplateCache.clear();

    // Clean up callback data structs
    for (auto* d : classDataRefs) {
        delete d;
    }
    classDataRefs.clear();
    for (auto* d : methodDataRefs) {
        delete d;
    }
    methodDataRefs.clear();
    for (auto* d : funcDataRefs) {
        delete d;
    }
    funcDataRefs.clear();
    for (auto* d : memberHandlerDataRefs) {
        delete d;
    }
    memberHandlerDataRefs.clear();

    ctx.Reset();

    heap_check_drain.Reset();
    global.Reset();
    env_object.Reset();
    uncaught_error.Reset();
    node_process.Reset();
    for (RejectionPromise& i : rejection_promises) {
        i.promise.Reset();
    }
}

//! The fewest saved values with which a thread checks its list for values that are not needed anymore
static constexpr size_t QoreV8SavePruneMinSize = 8;

//! The number of saved values with which the current thread checks its list next (qoretechnologies/qore#10405)
static thread_local size_t qore_v8_save_prune_size = QoreV8SavePruneMinSize;

//! Returns the dereferencer if a saved value is one, otherwise nullptr
static const QoreV8Dereferencer* getSavedDereferencer(const QoreValue& v) {
    if (v.getType() != NT_BINARY) {
        return nullptr;
    }
    return dynamic_cast<const QoreV8Dereferencer*>(v.getInternalNode());
}

int QoreV8Program::saveQoreReference(const QoreValue& rv, ExceptionSink& xsink) {
    {
        qore_type_t t = rv.getType();
        if (t != NT_OBJECT && t != NT_RUNTIME_CLOSURE && t != NT_FUNCREF
            && (!(rv.getType() == NT_BINARY && dynamic_cast<const QoreV8Dereferencer*>(rv.getInternalNode())))) {
            return 0;
        }
    }

    //printd(5, "QorePythonProgram::saveQoreReference() this: %p val: %s soc: %p\n", this,
    //    rv.getFullTypeName(), *save_ref_callback);

    ReferenceHolder<ResolvedCallReferenceNode> cb(&xsink);
    {
        std::lock_guard<std::mutex> guard(values_m);
        if (save_ref_callback) {
            cb = save_ref_callback->refRefSelf();
        }
    }

    if (cb) {
        // Check if isolate is valid before creating helper
        // (isolate can be nullptr if program initialization failed)
        if (!isolate) {
            xsink.raiseException("JAVASCRIPT-PROGRAM-ERROR", "The JavaScript program was not properly initialized");
            return -1;
        }

        ReferenceHolder<QoreListNode> args(new QoreListNode(autoTypeInfo), &xsink);
        args->push(rv.refSelf(), &xsink);

        QoreV8ProgramHelper v8h(&xsink, this);
        if (!v8h) {
            return -1;  // Exception already raised in v8h constructor
        }
        QoreV8StackLocationHelper slh(v8h);

        cb->execValue(*args, &xsink);
        if (xsink) {
            // the exception is left in xsink for the caller (qoretechnologies/qore#7961): a caller that converts a
            // value for Qore code raises it there, and one that runs for a JavaScript callback raises it in JavaScript
            return -1;
        }
        return 0;
    }

    return saveQoreReferenceDefault(rv, xsink);
}

QoreListNode* QoreV8Program::pruneSavedValues(QoreListNode* list, ExceptionSink& xsink) {
    assert(list->is_unique());
    ReferenceHolder<QoreListNode> holder(list, &xsink);
    size_t size = list->size();
    size_t released = 0;
    for (size_t i = 0; i < size; ++i) {
        const QoreV8Dereferencer* d = getSavedDereferencer(list->retrieveEntry(i));
        if (d && d->isReleased()) {
            ++released;
        }
    }
    if (!released) {
        return holder.release();
    }
    ReferenceHolder<QoreListNode> rv(new QoreListNode(autoTypeInfo), &xsink);
    for (size_t i = 0; i < size; ++i) {
        QoreValue v = list->retrieveEntry(i);
        const QoreV8Dereferencer* d = getSavedDereferencer(v);
        if (!d || !d->isReleased()) {
            rv->push(v.refSelf(), &xsink);
        }
    }
    // the old list releases the dereferencers that were dropped, and its references to the others
    return rv.release();
}

int QoreV8Program::saveQoreReferenceDefault(const QoreValue& rv, ExceptionSink& xsink) {
    QoreHashNode* data = qpgm->getThreadData();
    assert(data);
    const char* domain_name;
    std::string domain_storage;
    // get key name where to save the data if possible
    QoreValue v = data->getKeyValue("_v8_save");
    if (v.getType() != NT_STRING) {
        domain_name = "_v8_save";
    } else {
        QoreStringValueHelper domain(v);
        domain_storage.assign(domain->c_str(), domain->size());
        domain_name = domain_storage.c_str();
    }

    HashAssignmentHelper slot(*data, domain_name);
    QoreValue kv = slot.get();
    // Ignore an explicitly disabled (non-list) save domain.
    if (!kv || kv.getType() == NT_LIST) {
        // Detach before changing the list: prepending the first object can change the
        // hash slot from non-scannable to scannable. Other owners keep their old list.
        ReferenceHolder<QoreListNode> list(slot.swap(QoreValue(), &xsink).get<QoreListNode>(), &xsink);
        ReferenceHolder<QoreListNode> previous(&xsink);
        if (!list) {
            list = new QoreListNode(autoTypeInfo);
        } else if (!list->is_unique()) {
            previous = list.release();
            list = previous->copy();
        }
        // the dereferencers of functions whose programs have ended are dropped, so that a thread that makes many
        // programs does not keep their data until it ends (qoretechnologies/qore#10405); the next check comes at twice
        // the entries kept, so that the check takes constant time per entry on average
        if (!xsink && list->size() >= qore_v8_save_prune_size) {
            list = pruneSavedValues(list.release(), xsink);
            qore_v8_save_prune_size = std::max(QoreV8SavePruneMinSize, list->size() * 2);
        }
        // Prepend for FILO destruction order and republish even if the prepend failed.
        list->splice(0, 0, rv, &xsink);
        slot.assign(list.release(), &xsink);
        // release the list that other owners kept before the check: its destructors can raise an exception too
        if (previous) {
            previous.release()->deref(&xsink);
        }
        if (xsink) {
            // left in xsink for the caller, as above (qoretechnologies/qore#7961)
            return -1;
        }
        //printd(5, "saveQoreReferenceDefault() domain: '%s' obj: %p %s\n", domain_name, rv.get<QoreObject>(),
        //    rv.get<QoreObject>()->getClassName());
    } else {
        //printd(5, "saveQoreReferenceDefault() NOT SAVING domain: '%s' HAS KEY v: %s (kv: %s)\n", domain_name,
        //    rv.getFullTypeName(), kv.getFullTypeName());
    }
    return 0;
}

int QoreV8Program::checkException(ExceptionSink* xsink, const v8::TryCatch& tryCatch) const {
    if (tryCatch.HasCaught()) {
        // a termination has no value to convert; an error that was raised before is the more exact one
        if (tryCatch.HasTerminated()) {
            if (!*xsink) {
                xsink->raiseException("JAVASCRIPT-EXCEPTION", terminated.load()
                    ? "The JavaScriptProgram was terminated while its code was running"
                    : "The JavaScript code was ended before it returned");
            }
            return -1;
        }
        // the conversion of an exception can run JavaScript code in each step: toString(), the getters of the properties
        // and that of the stack
        if (raiseTerminated(xsink)) {
            return -1;
        }
        v8::Local<v8::Value> ex = tryCatch.Exception();
        if (!*ex) {
            xsink->raiseException("JAVASCRIPT-EXCEPTION", "empty exception thrown at unknown source location");
            return -1;
        }

        // convert to a string
        v8::Local<v8::Context> context(isolate->GetCurrentContext());
        QoreV8Program& self = const_cast<QoreV8Program&>(*this);
        // all parts of the exception count together
        ConversionHelper ch(self);
        SimpleRefHolder<QoreStringNode> desc;
        {
            // the exception of toString() is ignored: the exception that is converted is the one to raise
            v8::TryCatch string_catch(isolate);
            v8::Local<v8::String> exstr;
            if (ex->ToString(context).ToLocal(&exstr)) {
                desc = self.getQoreString(xsink, exstr);
                if (!desc) {
                    return -1;
                }
            }
        }
        if (raiseTerminated(xsink)) {
            return -1;
        }
        if (!desc) {
            desc = new QoreStringNode(QCS_UTF8);
        }

        // convert to a Qore value; the program's process.env object is left out (see isRedactedEnv())
        ValueHolder arg(xsink);
        ExceptionConversionHelper ech(*this);
        if (ex->IsObject()) {
            v8::MaybeLocal<v8::Object> o = ex->ToObject(context);
            assert(!o.IsEmpty());
            ReferenceHolder<QoreV8Object> arg_obj(new QoreV8Object(const_cast<QoreV8Program*>(this),
                o.ToLocalChecked()), xsink);
            QoreV8ProgramHelper ph(xsink, const_cast<QoreV8Program*>(this));
            if (ph) {
                arg = arg_obj->toData(ph);
            }
        } else {
            arg = const_cast<QoreV8Program*>(this)->getQoreValue(xsink, ex);
        }
        if (raiseTerminated(xsink)) {
            return -1;
        }

        v8::Local<v8::Message> msg = tryCatch.Message();
        if (msg.IsEmpty()) {
            xsink->raiseException("JAVASCRIPT-EXCEPTION", desc.release());
            return -1;
        }

        // add Java call stack to Qore call stack
        QoreExternalProgramLocationWrapper loc;
        std::string code_line;
        QoreV8CallStack stack(self, xsink, tryCatch, context, msg, loc, code_line);
        if (*xsink) {
            return -1;
        }

        if (!code_line.empty()) {
            if (!desc->empty()) {
                desc->concat('\n');
            }
            desc->concat(code_line);
        }

        xsink->raiseExceptionArg(loc.get(), "JAVASCRIPT-EXCEPTION", arg.release(), desc.release(), stack);
        return -1;
    }
    return 0;
}

// the range of the numbers that can be converted to an int: -2^63 and 2^63 are exact doubles; the second is the first
// one above the range, as the greatest int, 2^63 - 1, is no double
static constexpr double QORE_V8_INT64_MIN = -9223372036854775808.0;
static constexpr double QORE_V8_INT64_LIMIT = 9223372036854775808.0;

// the greatest int whose neighbours are different doubles, 2^53 - 1: Number.MAX_SAFE_INTEGER in JavaScript
static constexpr int64 QORE_V8_MAX_SAFE_INTEGER = 9007199254740991ll;

QoreValue QoreV8Program::getQoreValue(ExceptionSink* xsink, v8::Local<v8::Value> val) {
    v8::Local<v8::Context> context = ctx.Get(isolate);
    ConversionHelper ch(*this);

    const v8::TryCatch tryCatch(isolate);
    if (val->IsInt32() || val->IsUint32()) {
        v8::MaybeLocal<v8::Integer> i = val->ToInteger(context);
        if (i.IsEmpty()) {
            checkException(xsink, tryCatch);
            return QoreValue();
        }
        int64 v = i.ToLocalChecked()->Value();
        //printd(5, "int: %d", (int)v);
        return v;
    }

    if (val->IsBigInt()) {
        v8::MaybeLocal<v8::BigInt> i = val->ToBigInt(context);
        if (i.IsEmpty()) {
            checkException(xsink, tryCatch);
            return QoreValue();
        }
        v8::Local<v8::BigInt> bi = i.ToLocalChecked();
        bool lossless = false;
        int64_t v = bi->Int64Value(&lossless);
        if (lossless) {
            return v;
        }
        // Convert the result to a UTF8 string, with at most 20 digits for each 64-bit word; there is none if the
        // conversion was stopped with the program
        const int64 words = bi->WordCount();
        if (!checkConversion(xsink, 20 * words) || !chargeConversion(xsink, QORE_V8_SCALAR_SIZE + 8 * words)) {
            return QoreValue();
        }
        v8::String::Utf8Value utf8(isolate, val);
        if (!*utf8) {
            if (!raiseTerminated(xsink)) {
                xsink->raiseException("JAVASCRIPT-TYPE-ERROR", "Cannot convert a JavaScript BigInt value to a Qore "
                    "number: the value has no string representation");
            }
            return QoreValue();
        }
        return new QoreNumberNode(*utf8);
    }

    if (val->IsBoolean()) {
        v8::Local<v8::Boolean> b = val->ToBoolean(isolate);
        return QoreValue(b->Value());
    }

    if (val->IsString()) {
        return getQoreString(xsink, val.As<v8::String>());
    }

    if (val->IsNumber()) {
        v8::MaybeLocal<v8::Number> n = val->ToNumber(context);
        if (n.IsEmpty()) {
            checkException(xsink, tryCatch);
            return QoreValue();
        }
        // returns a double
        double v = n.ToLocalChecked()->Value();
        //printd(5, "QoreV8Program::getQoreValue() Number: %g\n", v);
        // a whole number in the range of an int is given as an int; the fraction of an infinite value is also 0, and
        // the conversion of a value outside the range is undefined: such a value is given as a float
        // (qoretechnologies/qore#9965)
        double intpart;
        if (modf(v, &intpart) == 0.0 && v >= QORE_V8_INT64_MIN && v < QORE_V8_INT64_LIMIT) {
            return QoreValue((int64)v);
        }
        return QoreValue(v);
    }

    if (val->IsArray()) {
        QoreV8ValueDepthHelper depth_helper(xsink);
        if (!depth_helper) {
            return QoreValue();
        }
        v8::Local<v8::Array> array = v8::Local<v8::Array>::Cast(val);
        if (!qore_v8_check_array_length(array->Length(), xsink)) {
            return QoreValue();
        }
        // the length counts also for an array with holes
        if (!chargeConversion(xsink,
            QORE_V8_CONTAINER_SIZE + static_cast<int64>(array->Length()) * QORE_V8_ELEMENT_SIZE)) {
            return QoreValue();
        }
        ReferenceHolder<QoreListNode> rv(new QoreListNode(autoTypeInfo), xsink);
        for (uint32_t i = 0, e = array->Length(); i < e; ++i) {
            v8::MaybeLocal<v8::Value> val = array->Get(context, i);
            // the getter of an element that is terminated is no reason to read the next one
            if (raiseTerminated(xsink)) {
                return QoreValue();
            }
            if (val.IsEmpty()) {
                rv->push(QoreValue(), xsink);
                continue;
            }
            v8::Local<v8::Value> v = val.ToLocalChecked();
            ValueHolder qv(getQoreValue(xsink, v), xsink);
            if (*xsink) {
                return QoreValue();
            }
            rv->push(qv.release(), xsink);
        }
        return rv.release();
    }

    // a Date is a point in time, not an object of properties (qoretechnologies/qore#8376)
    if (val->IsDate()) {
        if (!chargeConversion(xsink, QORE_V8_SCALAR_SIZE)) {
            return QoreValue();
        }
        return getQoreDate(xsink, val.As<v8::Date>());
    }

    if (val->IsObject() && !chargeConversion(xsink, QORE_V8_OBJECT_SIZE)) {
        return QoreValue();
    }

    if (val->IsPromise()) {
        v8::Local<v8::Promise> p = v8::Local<v8::Promise>::Cast(val);
        ReferenceHolder<QoreV8Promise> pd(new QoreV8Promise(xsink, this, p), xsink);
        if (*xsink) {
            return QoreValue();
        }
        return new QoreObject(QC_JAVASCRIPTPROMISE, getProgram(), pd.release());
    }

    if (val->IsObject()) {
        v8::MaybeLocal<v8::Object> o = val->ToObject(context);
        if (o.IsEmpty()) {
            checkException(xsink, tryCatch);
            return QoreValue();
        }
        return new QoreObject(QC_JAVASCRIPTOBJECT, getProgram(), new QoreV8Object(this, o.ToLocalChecked()));
    }

    if (val->IsNullOrUndefined()) {
        return QoreValue();
    }

    v8::Local<v8::String> str = val->TypeOf(isolate);
    // Convert the result to an UTF8 string
    v8::String::Utf8Value utf8(isolate, str);
    xsink->raiseException("JAVASCRIPT-TYPE-ERROR", "Cannot convert v8 '%s' value to a Qore value", *utf8);
    return QoreValue();
}

DateTimeNode* QoreV8Program::getQoreDate(ExceptionSink* xsink, v8::Local<v8::Date> d) {
    // the time value: milliseconds since the epoch (UTC), at most 8.64e15 in magnitude, or NaN for an invalid Date
    double ms = d->ValueOf();
    if (std::isnan(ms)) {
        xsink->raiseException("JAVASCRIPT-TYPE-ERROR", "Cannot convert an invalid JavaScript Date to a Qore date");
        return nullptr;
    }
    // the time value is a whole number of milliseconds; the seconds are rounded down for times before the epoch
    int64 total_ms = static_cast<int64>(ms);
    int64 secs = total_ms / 1000;
    int64 rem = total_ms % 1000;
    if (rem < 0) {
        --secs;
        rem += 1000;
    }
    return DateTimeNode::makeAbsolute(currentTZ(), secs, static_cast<int>(rem * 1000));
}

void QoreV8Program::raiseV8Exception(ExceptionSink& xsink, v8::Isolate* isolate) {
    assert(xsink);
    QoreString err;
    QoreString desc;
    const QoreString* errstr = nullptr;
    const QoreString* descstr = nullptr;
    const QoreValue errv = xsink.getExceptionErr();
    const QoreValue descv = xsink.getExceptionDesc();
    if (errv.getType() == NT_STRING) {
        QoreStringValueHelper str(errv);
        err.set(*str);
        errstr = &err;
    } else {
        if (errv.getAsString(err, 0, &xsink)) {
            xsink.clear();
            err.set("UNKNOWN-EXCEPTION");
        }
        errstr = &err;
    }
    if (descv.getType() == NT_STRING) {
        QoreStringValueHelper str(descv);
        desc.set(*str);
        descstr = &desc;
    } else {
        if (descv.getAsString(desc, 0, &xsink)) {
            xsink.clear();
            desc.set("Unknown reason");
        }
        descstr = &desc;
    }

    QoreStringMaker str("%s: %s", errstr->c_str(), descstr->c_str());

    v8::MaybeLocal<v8::String> exstr = v8::String::NewFromUtf8(isolate, str.c_str(), v8::NewStringType::kNormal);
    if (!exstr.IsEmpty()) {
        isolate->ThrowException(exstr.ToLocalChecked());
    }
    xsink.clear();
}

int QoreV8Program::checkSpinValid(ExceptionSink* xsink) {
    if (qore_v8_forked_child()) {
        if (xsink) {
            raiseForkedChildError(xsink);
        }
        return -1;
    }
    if (!isolate || !setup || !env) {
        if (xsink) {
            xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "The JavaScript program was not properly initialized");
        }
        return -1;
    }

    AutoLocker al(m);
    // a thread that runs no code of the isolate and resets pending handles is not made to wait for this thread's
    // run of the event loop (qoretechnologies/qore#7963)
    waitForResetsLocked();
    if (checkUsableLocked(xsink)) {
        return -1;
    }
    ++opcount;
    return 0;
}

int QoreV8Program::checkUsable(ExceptionSink* xsink) {
    AutoLocker al(m);
    return checkUsableLocked(xsink);
}

int QoreV8Program::checkUsableLocked(ExceptionSink* xsink) const {
    if (!valid || fatal_error || heap_limit || to_destroy) {
        if (xsink) {
            if (fatal_error) {
                xsink->raiseException("JAVASCRIPT-FATAL-ERROR",
                    "The given JavaScriptProgram has encountered a fatal V8 error and can no longer be accessed");
            } else if (heap_limit) {
                xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR",
                    "The given JavaScriptProgram has exceeded its heap memory limit and can no longer be accessed");
            } else if (to_destroy) {
                xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR",
                    "The given JavaScriptProgram has been marked for destruction and can no longer be accessed");
            } else {
                xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR",
                    "The given JavaScriptProgram has been destroyed and can no longer be accessed");
            }
        }
        return -1;
    }
    // a terminated program is not used again (as for every other entry into it, QoreV8ProgramHelper): a caller that
    // waits for a Promise by spinning the event loop gets an error instead of spinning a stopped environment for a
    // Promise that never settles (qoretechnologies/qore#7284)
    if (terminated.load()) {
        if (xsink) {
            xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "The JavaScriptProgram was terminated and can no "
                "longer be used");
        }
        return -1;
    }
    return 0;
}

void QoreV8Program::decrementOpcount(ExceptionSink* xsink) {
    bool destroy;
    if (qore_v8_forked_child()) {
        // the program lock is not acquired in a child process created with fork(), and no handle is reset there
        destroy = !--opcount && to_destroy;
    } else {
        while (true) {
            {
                AutoLocker al(m);
                // the last thread that runs code of the isolate resets the handles of the objects destroyed
                // meanwhile in other threads before it leaves (qoretechnologies/qore#7963); threads that enter the
                // isolate meanwhile wait until it has reset them; a thread that waits to enter resets them itself
                if (opcount != 1 || pending_resets.empty() || !valid || resetting || reset_waiters) {
                    destroy = !--opcount && to_destroy;
                    break;
                }
                resetting = true;
            }
            // the isolate lock is taken without the program lock
            {
                v8::Locker locker(isolate);
                setStackLimit();
                resetPendingHandles();
            }
            endResets();
        }
    }
    // NOTE: the deferred destructor must be run with the program lock released; destructor() ->
    // deleteIntern() acquires the same (non-recursive) lock, and the program destructor acquires the global
    // lock, which must never be acquired while the program lock is held
    if (destroy) {
        destructor(xsink);
    }
}

void QoreV8SetupDeleter::operator()(node::CommonEnvironmentSetup* setup) const {
    v8::Isolate* isolate = setup->isolate();
    {
        v8::Locker locker(isolate);
        QoreV8Program::setStackLimit(isolate);
        node::AtExit(setup->env(), finish_garbage_collection, isolate);
    }
    // the lock cannot be held here, as the destructor disposes of the isolate after giving its own lock back; the
    // program has been destroyed, so no other thread uses the isolate in between
    {
        // the release task of the page pool that the disposal posts to another isolate runs in a worker thread
        // (qoretechnologies/qore#10405)
        QoreV8DisposeScope dispose_scope(isolate);
        delete setup;
    }
#ifdef DEBUG
    // finish_garbage_collection() was not called: the probe was not finalized before the environment was freed
    if (probe_state.isolate == isolate) {
        probe_state.late = true;
        probe_state.isolate = nullptr;
    }
#endif
}

void QoreV8Program::setStackLimit(v8::Isolate* isolate) {
    assert(v8::Locker::IsLocked(isolate));
    // the bytes left on the stack of this thread before the end that Qore allows it
    // NOTE: Isolate::SetStackLimit() also sets the part of the stack that V8 takes for the thread's frames (to the
    // start of the stack less the limit, plus QORE_V8_STACK_MARGIN), which V8 checks in each garbage collection and
    // when it unwinds an exception; a call into V8 below it aborts or crashes the process
    size_t remaining = q_thread_stack_remaining();
    // Qore has no stack management: V8's own limit is kept
    if (!remaining && !q_thread_get_this_stack_size()) {
        return;
    }
    // the end of the thread's stack that Qore allows is the same at each entry of the thread
    uintptr_t sp = reinterpret_cast<uintptr_t>(__builtin_frame_address(0));
    uintptr_t limit = sp - remaining + QORE_V8_STACK_MARGIN;
    // the destruction of a program, the freeing of its environment and the reset of handles run no JavaScript and are
    // not refused for their stack (each entry that runs code is refused with less than QORE_V8_ENTRY_STACK_MARGIN
    // left): with less than QORE_V8_STACK_MARGIN left, the limit is put at this frame, so that V8's checked recursion
    // stays above it and V8's own frames below it (QORE_V8_STACK_MARGIN, as V8 reserves for them) lie in the part
    // that V8 takes, which then ends within Qore's stack guard (QORE_STACK_GUARD) at the end of the thread's stack
    if (limit > sp) {
        limit = sp;
    }
    // set again each time a thread takes the isolate's lock, as the part of the stack that V8 takes is kept by the
    // isolate, not by the thread (no code of this module gives the lock up with a v8::Unlocker while it is used)
    isolate->SetStackLimit(limit);
}

int QoreV8Program::runQueuedJobs(ExceptionSink* xsink) {
    assert(v8::Locker::IsLocked(isolate));
    {
        v8::HandleScope handle_scope(isolate);
        // closing the outermost callback scope runs the process.nextTick() callbacks and the promise jobs until none is
        // left; code called by a callback of the loop is in such a scope already, and only the promise jobs run then
        node::CallbackScope callback_scope(isolate, v8::Object::New(isolate), {0, 0});
    }
    return runPromiseJobs(xsink);
}

int QoreV8Program::runPromiseJobs(ExceptionSink* xsink) {
    // the termination ends the callback that it hits, not the jobs that are queued then: they are not started
    if (!terminated.load()) {
        isolate->PerformMicrotaskCheckpoint();
    }
    if (terminated.load()) {
        if (xsink) {
            xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "The JavaScriptProgram was terminated and can no "
                "longer be used");
        }
        return -1;
    }
    return raiseUncaughtError(xsink) ? -1 : 0;
}

bool QoreV8Program::spinBeforeCall(ExceptionSink* xsink) {
    // no lock is acquired in a child process created with fork(): a thread that does not exist in the child could
    // have held it when the process was copied; the call that follows raises the error of the child
    if (qore_v8_forked_child()) {
        return false;
    }
    {
        AutoLocker al(m);
        // the call that follows raises the error of a program that cannot be used; a thread that runs code of the
        // program is in a pass of the event loop or in a call already, and libuv does not allow a pass in a pass
        if (!isolate || checkUsableLocked(nullptr) || v8::Locker::IsLocked(isolate)) {
            return false;
        }
    }
    spinOnce(xsink);
    return true;
}

// Makes the next pass of the event loop a complete one, also if no active handle or request is left.  libuv makes no
// pass at all then, and Node does not count a connection that is kept open for the next request: its end would not be
// seen
static void requestPass(uv_loop_t* loop) {
    std::unique_ptr<uv_idle_t> idle(new uv_idle_t);
    if (uv_idle_init(loop, idle.get())) {
        return;
    }
    // the handle ends in the pass: its callback runs before the I/O of the pass, and the closing callbacks after it
    uv_idle_start(idle.release(), [](uv_idle_t* handle) {
        uv_close(reinterpret_cast<uv_handle_t*>(handle), [](uv_handle_t* handle) {
            delete reinterpret_cast<uv_idle_t*>(handle);
        });
    });
}

// A keep-alive agent unrefs a socket while it is idle. No callback runs between calls to the program. Only
// enter the loop if one of these sockets has input or a hangup, so an unrelated timer alone never starts a turn.
static void checkIdleSocket(uv_handle_t* handle, void* data) {
    bool& ready = *static_cast<bool*>(data);
    if (!ready && handle->type == UV_TCP && !uv_has_ref(handle) && !uv_is_closing(handle)) {
        uv_os_fd_t fd;
        if (!uv_fileno(handle, &fd)) {
            pollfd pfd{fd, POLLIN, 0};
            ready = poll(&pfd, 1, 0) > 0;
        }
    }
}

int QoreV8Program::drainIdleSockets(ExceptionSink* xsink) {
    assert(v8::Locker::IsLocked(isolate));
    if (running_loop) {
        return 0;
    }
    uv_loop_t* loop = setup->event_loop();
    bool ready = false;
    uv_walk(loop, checkIdleSocket, &ready);
    if (!ready) {
        return 0;
    }
    if (qore_v8_check_stack(xsink, QORE_V8_LOOP_STACK_MARGIN) || checkUsable(xsink)) {
        return -1;
    }
    // With only unreferenced handles even UV_RUN_NOWAIT returns without polling. Keep the loop alive for
    // the read and close callbacks. Never wait for new work or retry a request.
    auto wake = reinterpret_cast<uv_handle_t*>(loop_wakeup);
    uv_ref(wake);
    running_loop = true;
    const uint64_t start = uv_hrtime();
    for (int i = 0; i < 2; ++i) {
        v8::TryCatch caught(isolate);
        caught.SetVerbose(true);
        uv_run(loop, UV_RUN_NOWAIT);
        // An exception of work left by a previous call does not belong to the function about to be called.
        raiseUncaughtError(nullptr);
        if (terminated.load() || caught.HasTerminated() || uv_hrtime() - start >= 1000000) {
            break;
        }
    }
    running_loop = false;
    uv_unref(wake);
    return checkUsable(xsink);
}

int QoreV8Program::spinOnce(ExceptionSink* xsink, bool wait) {
    // the event loop needs more stack than a call (see QORE_V8_LOOP_STACK_MARGIN); checked before checkSpinValid(),
    // which counts the program's use when it succeeds
    if (qore_v8_check_stack(xsink, QORE_V8_LOOP_STACK_MARGIN) || checkSpinValid(xsink)) {
        return -1;
    }
#ifdef DEBUG
    qore_v8_dbg_entry();
#endif

    // a thread waits here while another thread uses the program, but not without an end (see enterGate())
    if (enterGate(xsink)) {
        decrementOpcount(xsink);
        return -1;
    }
    QoreV8SpinExit spin_exit(this, xsink);

    int rv;
    {
        v8::Locker locker(isolate);
        // the limit of this thread is set before V8 is used in any way
        setStackLimit();
        // the handles of the objects destroyed while another thread held the lock (qoretechnologies/qore#7963)
        resetPendingHandles();
        v8::Isolate::Scope isolate_scope(isolate);
        v8::HandleScope handle_scope(isolate);
        // a heap check requested while no thread held the lock is made now (qoretechnologies/qore#9288)
        QoreV8HeapCheckScope heap_check_scope(this);
        if (!heap_check_scope) {
            // the heap checks of the program cannot be run: it was terminated, and no code is run
            raiseHeapCheckFailedError(xsink);
            rv = -1;
        } else if (running_loop) {
            // libuv does not permit uv_run() from one of its callbacks
            if (xsink) {
                xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "Cannot enter the running event loop again");
            }
            rv = -1;
        } else if (checkUsable(xsink)) {
            // the program ended while this thread waited for the isolate lock: no code is run
            rv = -1;
        } else {
            v8::Context::Scope context_scope(ctx.Get(isolate));
            v8::TryCatch tryCatch(isolate);
            // V8 must report an exception that leaves a callback to Node, as it does without this handler: Node then
            // calls the uncaughtException listeners and clears its stack of async contexts, which it checks after the
            // callback
            tryCatch.SetVerbose(true);

            uv_loop_t* loop = setup->event_loop();
            // NOTE: do not use UV_RUN_DEFAULT here; it runs the loop until no active handles remain, which over-runs
            // when an upstream keeps the connection open after the response (keep-alive socket / persistent HTTP-2
            // session - ex: slack.com, googleapis.com): the lingering socket handle stays active, so the loop will not
            // return until the socket idles out (~15s) even though the response already arrived.  In waiting (polling)
            // contexts use UV_RUN_ONCE, which blocks until at least one event is processed and then returns so the
            // caller can re-check Promise state and flush microtasks; otherwise use UV_RUN_NOWAIT to drain any ready
            // I/O without blocking (best-effort pump that must never re-introduce the keep-alive stall).
            ran_loop = true;
            running_loop = true;
            // Node unrefs AbortSignal.timeout() timers. Even if nothing else is referenced, block for the
            // next event, including a request to stop the program. A plain spinOnce() never blocks, and it makes
            // its pass also if no handle is active
            auto wake = reinterpret_cast<uv_handle_t*>(loop_wakeup);
            if (wait) {
                uv_ref(wake);
            } else {
                requestPass(loop);
            }
            uv_run(loop, wait ? UV_RUN_ONCE : UV_RUN_NOWAIT);
            if (wait) {
                uv_unref(wake);
            }
            running_loop = false;

            rv = 0;
            // the uncaughtException listeners got any other exception that left a callback
            if (xsink && tryCatch.HasTerminated()) {
                checkException(xsink, tryCatch);
                rv = -1;
            } else if (raiseUncaughtError(xsink)) {
                rv = -1;
            }
        }
        resetPendingHandles();
    }

    return rv;
}

int QoreV8Program::spinEventLoop(ExceptionSink* xsink) {
    // the event loop needs more stack than a call (see QORE_V8_LOOP_STACK_MARGIN); checked before checkSpinValid(),
    // which counts the program's use when it succeeds
    if (qore_v8_check_stack(xsink, QORE_V8_LOOP_STACK_MARGIN) || checkSpinValid(xsink)) {
        return -1;
    }
#ifdef DEBUG
    qore_v8_dbg_entry();
#endif

    // a thread waits here while another thread uses the program, but not without an end (see enterGate())
    if (enterGate(xsink)) {
        decrementOpcount(xsink);
        return -1;
    }
    QoreV8SpinExit spin_exit(this, xsink);

    int rv;
    {
        v8::Locker locker(isolate);
        // the limit of this thread is set before V8 is used in any way
        setStackLimit();
        // the handles of the objects destroyed while another thread held the lock (qoretechnologies/qore#7963)
        resetPendingHandles();
        v8::Isolate::Scope isolate_scope(isolate);
        v8::HandleScope handle_scope(isolate);
        // a heap check requested while no thread held the lock is made now (qoretechnologies/qore#9288)
        QoreV8HeapCheckScope heap_check_scope(this);
        if (!heap_check_scope) {
            // the heap checks of the program cannot be run: it was terminated, and no code is run
            raiseHeapCheckFailedError(xsink);
            rv = -1;
        } else if (running_loop) {
            // libuv does not permit uv_run() from one of its callbacks
            if (xsink) {
                xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "Cannot enter the running event loop again");
            }
            rv = -1;
        } else if (checkUsable(xsink)) {
            // the program ended while this thread waited for the isolate lock: no code is run
            rv = -1;
        } else {
            v8::Context::Scope context_scope(ctx.Get(isolate));
            v8::TryCatch tryCatch(isolate);
            // see spinOnce()
            tryCatch.SetVerbose(true);

            ran_loop = true;
            running_loop = true;
            rv = node::SpinEventLoop(env).FromMaybe(1);
            running_loop = false;
            // Node sets this mark when the loop has ended, as its process ends then: process.nextTick() ignores every
            // function from then on, and so do streams and requests.  This program can be used again
            if (!terminated.load()) {
                v8::TryCatch mark_catch(isolate);
                [[maybe_unused]] auto ok = node_process.Get(isolate)->Set(ctx.Get(isolate),
                    v8::String::NewFromUtf8Literal(isolate, "_exiting"), v8::False(isolate));
            }

            // the uncaughtException listeners got any other exception that left a callback
            if (xsink && tryCatch.HasTerminated()) {
                checkException(xsink, tryCatch);
                rv = -1;
            } else if (raiseUncaughtError(xsink)) {
                rv = -1;
            }
        }
        resetPendingHandles();
    }

    return rv;
}

int QoreV8Program::enterGate(ExceptionSink* xsink) {
    std::thread::id self = std::this_thread::get_id();
    SafeLocker sl(gate_m);
    if (gate_owner == self) {
        ++gate_depth;
        return 0;
    }
    if (gate_owner == std::thread::id() && !gate_head) {
        gate_owner = self;
        gate_depth = 1;
        return 0;
    }
    // the node is linked while gate_m is held and unlinked before this function returns, on every way out, also by
    // an exception; nothing here allocates
    GateWaiter w;
    w.id = self;
    w.prev = gate_tail;
    if (gate_tail) {
        gate_tail->next = &w;
    } else {
        gate_head = &w;
    }
    gate_tail = &w;
    // destroyed before w and before sl: leaves the queue, or passes the gate on if it was handed to this thread,
    // unless the thread got the gate
    struct GateWaitGuard {
        QoreV8Program* pgm;
        GateWaiter& w;
        SafeLocker& sl;
        bool locked = true;
        bool entered = false;

        ~GateWaitGuard() {
            if (entered) {
                return;
            }
            if (!locked) {
                sl.lock();
            }
            pgm->leaveGateQueueLocked(w);
        }
    } guard{this, w, sl};
#ifdef DEBUG
    // without the lock: the hook runs Qore code
    sl.unlock();
    guard.locked = false;
    qore_v8_dbg_gate_wait();
    sl.lock();
    guard.locked = true;
#endif
    while (gate_owner != self) {
        // the owner of a terminated program leaves it soon, but this thread does not run its code any more
        if (terminated.load()) {
            if (xsink) {
                xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "The JavaScriptProgram was terminated and can no "
                    "longer be used");
            }
            return -1;
        }
        int64 ms = -1;
        bool limited = QoreV8EntryLimit::getThreadRemaining(ms);
        if (limited && ms <= 0) {
            if (xsink) {
                xsink->raiseException("JAVASCRIPT-PROGRAM-BUSY", "another thread used the JavaScript program until "
                    "the end of the JavaScriptEntryLimit of this thread");
            }
            return -1;
        }
        // ends at once for a cancellation of the thread, an interrupt of its Program and a sandbox limit, with the
        // exception in xsink
        if (w.cond.waitWithInterrupt(&gate_m, limited ? ms : -1, xsink) == QORE_COND_RESULT_INTERRUPTED) {
            return -1;
        }
    }
    // handOnGateLocked() has unlinked the node
    assert(gate_depth == 1);
    guard.entered = true;
    return 0;
}

void QoreV8Program::leaveGate() {
    // a child process created with fork() by a callback of the program runs no code of it: a thread that does not
    // exist in the child could have held the lock when the process was copied
    if (qore_v8_forked_child()) {
        return;
    }
    AutoLocker al(gate_m);
    assert(gate_owner == std::this_thread::get_id());
    assert(gate_depth);
    if (--gate_depth) {
        return;
    }
    handOnGateLocked();
}

void QoreV8Program::handOnGateLocked() {
    GateWaiter* w = gate_head;
    if (!w) {
        gate_owner = std::thread::id();
        return;
    }
    unlinkGateWaiterLocked(*w);
    gate_owner = w->id;
    gate_depth = 1;
    w->cond.signal();
}

void QoreV8Program::unlinkGateWaiterLocked(GateWaiter& w) {
    if (w.prev) {
        w.prev->next = w.next;
    } else {
        gate_head = w.next;
    }
    if (w.next) {
        w.next->prev = w.prev;
    } else {
        gate_tail = w.prev;
    }
    w.prev = w.next = nullptr;
}

void QoreV8Program::leaveGateQueueLocked(GateWaiter& w) {
    if (gate_owner == w.id) {
        // the gate was handed to this thread while it ended its wait; its node is unlinked already
        gate_depth = 0;
        handOnGateLocked();
        return;
    }
    unlinkGateWaiterLocked(w);
}

void QoreV8OwnedFunctionData::setFunction(v8::Isolate* isolate, v8::Local<v8::Function> func) {
    pgm->trackOwnedFunctionData(this);
    persistent.Reset(isolate, func);
    persistent.SetWeak(this, weakCallback, v8::WeakCallbackType::kParameter);
}

void QoreV8OwnedFunctionData::weakCallback(const v8::WeakCallbackInfo<QoreV8OwnedFunctionData>& data) {
    QoreV8OwnedFunctionData* fdata = data.GetParameter();
    fdata->pgm->untrackOwnedFunctionData(fdata);
    fdata->releaseFunction();
}

void QoreV8Program::releaseOwnedFunctionData() {
    std::set<QoreV8OwnedFunctionData*> to_release;
    {
        std::lock_guard<std::mutex> guard(values_m);
        to_release.swap(ownedFunctionDataRefs);
    }
    for (QoreV8OwnedFunctionData* fdata : to_release) {
        fdata->releaseFunction();
    }
}

QoreListNode* QoreV8Program::getValuesForCheck() const {
    // no lock is acquired in a child process created with fork(): a thread that does not exist in the child could
    // have held it when the process was copied; fail closed
    if (qore_v8_forked_child()) {
        return nullptr;
    }
    try {
        ReferenceHolder<QoreListNode> rv(new QoreListNode(autoTypeInfo), nullptr);
        std::lock_guard<std::mutex> guard(values_m);
        if (to_destroy) {
            // deferred destruction in progress while JavaScript runs; fail closed
            return nullptr;
        }
        if (save_ref_callback) {
            QoreV8Object::pushReferenced(**rv, [&]() { return QoreValue(save_ref_callback->refRefSelf()); });
        }
        if (restricted_bridge) {
            QoreV8Object::pushReferenced(**rv, [&]() { return QoreValue(restricted_bridge->refRefSelf()); });
        }
        if (restricted_body_account) {
            QoreV8Object::pushReferenced(**rv, [&]() { return QoreValue(restricted_body_account->refRefSelf()); });
        }
        for (const QoreV8ObjectRef* ref : objectRefs) {
            if (ref->qobj) {
                QoreV8Object::pushReferenced(**rv, [&]() { return QoreValue(ref->qobj->objectRefSelf()); });
            }
        }
        for (QoreV8OwnedFunctionData* fdata : ownedFunctionDataRefs) {
            // the entry stays empty if the call reference has been released
            QoreV8Object::pushReferenced(**rv, [&]() { return QoreValue(fdata->getCallForCheck()); });
        }
        return rv.release();
    } catch (std::bad_alloc&) {
        return nullptr;
    }
}

void QoreV8Program::getObjectForCheck(QoreObject*& obj, bool& has_object, bool& is_destroying) const {
    assert(!qore_v8_forked_child());
    std::lock_guard<std::mutex> guard(values_m);
    is_destroying = to_destroy;
    // the object is reported while it exists, also after the program stopped running code (process.exit(), a fatal
    // error): the program keeps the Qore values that it holds until the object is deleted
    has_object = self != nullptr;
    if (!to_destroy && self && self->isCurrent()) {
        obj = self->objectRefSelf();
    } else {
        obj = nullptr;
    }
}

#ifdef QORE_HAVE_PRIVATE_DATA_VALUE_CHECK
QoreListNode* qore_v8_program_check_values(AbstractPrivateData* pd) {
    return static_cast<QoreV8ProgramData*>(pd)->getValuesForCheck();
}
#endif

// The data of a JavaScript function made from a Qore call reference
/* The Qore-side owner is the dereferencer saved in the thread data of the thread that made the function, which
   releases the call reference with destroy() when that thread data is released (qoretechnologies/qore#7955)
*/
struct QoreV8CallbackInfo : public QoreV8Dereferencable, public QoreV8OwnedFunctionData {
public:
    DLLLOCAL QoreV8CallbackInfo(const ResolvedCallReferenceNode* ref, QoreV8Program* pgm)
            : QoreV8OwnedFunctionData(pgm), ref(const_cast<ResolvedCallReferenceNode*>(ref)) {
        this->ref->weakRef();
    }

    DLLLOCAL virtual ~QoreV8CallbackInfo() {
        if (ref) {
            ref->weakDeref();
        }
    }

    //! The Qore side releases the call reference; the function then raises CALLBACK-ERROR when called
    /** Can be called in any thread
    */
    DLLLOCAL virtual void destroy() override {
        ResolvedCallReferenceNode* r;
        {
            // the lock is not acquired in a child process created with fork(): a thread that does not exist in the
            // child could have held it when the process was copied
            std::unique_lock<std::mutex> guard(m, std::defer_lock);
            if (!qore_v8_forked_child()) {
                guard.lock();
            }
            r = ref;
            ref = nullptr;
        }
        if (r) {
            r->weakDeref();
        }
        d = nullptr;
        releaseOwner();
    }

    //! Returns the call reference with a strong reference, or nullptr if the Qore side has released it
    /** The strong reference is taken under the lock, so that destroy() in another thread cannot free the call
        reference before it has been taken; raises an exception in \a xsink if the call reference no longer
        references valid code
    */
    DLLLOCAL ResolvedCallReferenceNode* getCall(ExceptionSink* xsink) {
        std::lock_guard<std::mutex> guard(m);
        if (!ref) {
            return nullptr;
        }
        if (!ref->optRef()) {
            xsink->raiseException("CALL-REFERENCE-ERROR", "Cannot access a call reference that has already been "
                "deleted");
            return nullptr;
        }
        return ref;
    }

    //! The Qore side is needed for nothing once the function cannot be called anymore (qoretechnologies/qore#10405)
    DLLLOCAL bool isReleased() const override {
        return isFunctionReleased();
    }

    DLLLOCAL ResolvedCallReferenceNode* getCallForCheck() override {
        std::lock_guard<std::mutex> guard(m);
        if (!ref || !ref->optRef()) {
            return nullptr;
        }
        return ref;
    }

private:
    //! protects ref
    std::mutex m;
    //! the call reference, held with a weak reference until the Qore side releases it
    ResolvedCallReferenceNode* ref;
};

static void call_callref(const v8::FunctionCallbackInfo<v8::Value>& info) {
    v8::Isolate* isolate = info.GetIsolate();
    v8::Local<v8::Value> v = info.Data();
    if (!v->IsExternal()) {
        printd(0, "call_callref: invalid callback data (not External)\n");
        ExceptionSink xsink;
        xsink.raiseException("JAVASCRIPT-INTERNAL-ERROR", "Invalid callref callback data");
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }

    v8::Local<v8::External> ext = v8::Local<v8::External>::Cast(v);
    // valid while the function exists: the function owns it (qoretechnologies/qore#7955)
    QoreV8CallbackInfo* cbinfo = reinterpret_cast<QoreV8CallbackInfo*>(ext->Value());
    QoreV8CallbackTermination termination(isolate, cbinfo->pgm);
    ExceptionSink xsink;
    ReferenceHolder<ResolvedCallReferenceNode> call(cbinfo->getCall(&xsink), &xsink);
    if (!call) {
        if (!xsink) {
            xsink.raiseException("CALLBACK-ERROR", "Cannot call a callback that has already gone out of scope");
        }
        // raise JS exception
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }

    ReferenceHolder<QoreListNode> args(&xsink);
    int len = info.Length();
    if (len) {
        args = new QoreListNode(autoTypeInfo);
        // the arguments of a call count together
        QoreV8Program::ConversionHelper ch(*cbinfo->pgm);
        for (int i = 0; i < len; ++i) {
            ValueHolder arg(cbinfo->pgm->getQoreValue(&xsink, info[i]), &xsink);
            if (xsink) {
                // raise JS exception
                QoreV8Program::raiseV8Exception(xsink, isolate);
                return;
            }
            args->push(arg.release(), &xsink);
            assert(!xsink);
        }
    }

    //QoreV8ProgramHelper v8h(&xsink, cbinfo->pgm);
    //QoreV8StackLocationHelper slh(v8h);

    ValueHolder rv(call->execValue(*args, &xsink), &xsink);
    if (xsink) {
        // raise JS exception
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }
    v8::Local<v8::Value> v8rv = cbinfo->pgm->getV8Value(*rv, &xsink);
    if (xsink) {
        // raise JS exception
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }
    info.GetReturnValue().Set(v8rv);
}

v8::Local<v8::Value> QoreV8Program::getV8Value(const QoreValue val_arg, ExceptionSink* xsink) {
    // A member assigned with the weak reference operator ":=" or the opaque reference operator
    // "@=" is stored in its container as the reference itself, and the list and hash cases
    // below pass what the container holds straight back here.  Resolve it, or an ordinary
    // convertible hash or list reaches the default case and is rejected.
    const QoreValue val = val_arg.resolveIndirect();
    //printd(5, "QoreV8Program::getV8Value() type '%s'\n", val.getFullTypeName());

    v8::Isolate::Scope isolate_scope(isolate);
    v8::EscapableHandleScope handle_scope(isolate);

    const v8::TryCatch tryCatch(isolate);

    switch (val.getType()) {
        case NT_NOTHING:
        case NT_NULL:
            return v8::Null(isolate);

        case NT_INT: {
            int64 v = val.getAsBigInt();
            // see if it's an int32_t
            if (v >= INT_MIN && v < INT_MAX) {
                return handle_scope.Escape(v8::Integer::New(isolate, (int32_t)v));
            }
            if (v >=0 && v < UINT_MAX) {
                return handle_scope.Escape(v8::Integer::NewFromUnsigned(isolate, (int32_t)v));
            }
            // a number is exact up to 2^53 - 1 (Number.MAX_SAFE_INTEGER); JSON.stringify() and arithmetic with a number
            // refuse a BigInt, which is used only for the values that a number does not always hold exactly
            // (qoretechnologies/qore#9965)
            if (v >= -QORE_V8_MAX_SAFE_INTEGER && v <= QORE_V8_MAX_SAFE_INTEGER) {
                return handle_scope.Escape(v8::Number::New(isolate, (double)v));
            }
            return handle_scope.Escape(v8::BigInt::New(isolate, v));
        }

        case NT_STRING: {
            QoreStringValueHelper str(val);
            v8::MaybeLocal<v8::String> rv = v8::String::NewFromUtf8(isolate, str->c_str(),
                v8::NewStringType::kNormal);
            if (rv.IsEmpty()) {
                checkException(xsink, tryCatch);
                return v8::Null(isolate);
            }
            return handle_scope.Escape(rv.ToLocalChecked());
        }

        case NT_DATE: {
            // format the date as an ISO-8601 string
            QoreString str;
            val.get<const DateTimeNode>()->format(str, "IF");
            v8::MaybeLocal<v8::String> rv = v8::String::NewFromUtf8(isolate, str.c_str(), v8::NewStringType::kNormal);
            if (rv.IsEmpty()) {
                checkException(xsink, tryCatch);
                return v8::Null(isolate);
            }
            return handle_scope.Escape(rv.ToLocalChecked());
        }

        case NT_BOOLEAN: {
            return handle_scope.Escape(v8::Boolean::New(isolate, val.getAsBool()));
        }

        case NT_FLOAT: {
            return handle_scope.Escape(v8::Number::New(isolate, val.getAsFloat()));
        }

        case NT_NUMBER: {
            return handle_scope.Escape(v8::Number::New(isolate, val.get<const QoreNumberNode>()->getAsFloat()));
        }

        case NT_BINARY: {
            QoreString str(val.get<const BinaryNode>());
            v8::MaybeLocal<v8::String> rv = v8::String::NewFromUtf8(isolate, str.c_str(), v8::NewStringType::kNormal);
            if (rv.IsEmpty()) {
                checkException(xsink, tryCatch);
                return v8::Null(isolate);
            }
            return handle_scope.Escape(rv.ToLocalChecked());
        }

        case NT_LIST: {
            QoreV8ValueDepthHelper depth_helper(xsink);
            if (!depth_helper) {
                return v8::Null(isolate);
            }
            const QoreListNode* l = val.get<const QoreListNode>();
            std::vector<v8::Local<v8::Value>> vec;
            vec.reserve(l->size());
            ConstListIterator i(l);
            v8::Local<v8::Value> v;
            while (i.next()) {
                v = getV8Value(i.getValue(), xsink);
                if (*xsink) {
                    return v8::Null(isolate);
                }
                vec.push_back(v);
            }
            return handle_scope.Escape(v8::Array::New(isolate, vec.data(), l->size()));
        }

        case NT_HASH: {
            QoreV8ValueDepthHelper depth_helper(xsink);
            if (!depth_helper) {
                return v8::Null(isolate);
            }
            const QoreHashNode* h = val.get<const QoreHashNode>();
            v8::Local<v8::Context> context = ctx.Get(isolate);
            v8::Local<v8::Object> obj = v8::Object::New(isolate);
            ConstHashIterator i(h);
            while (i.next()) {
                v8::Local<v8::Value> v = getV8Value(i.get(), xsink);
                if (*xsink) {
                    return v8::Null(isolate);
                }
                v8::MaybeLocal<v8::String> key = v8::String::NewFromUtf8(isolate, i.getKey(),
                    v8::NewStringType::kNormal);
                if (key.IsEmpty()) {
                    checkException(xsink, tryCatch);
                    return v8::Null(isolate);
                }
                v8::Maybe<bool> ok = obj->CreateDataProperty(context, key.ToLocalChecked(), v);
                if (ok.IsNothing()) {
                    checkException(xsink, tryCatch);
                    return v8::Null(isolate);
                }
                //printd(5, "object %p set \"%s\" -> %s\n", h, i.getKey(), i.get().getFullTypeName());
            }
            return handle_scope.Escape(obj);
        }

        case NT_OBJECT: {
            QoreObject* obj = const_cast<QoreObject*>(val.get<const QoreObject>());
            ReferenceHolder<QoreV8Object> pd(obj->tryGetReferencedPrivateData<QoreV8Object>(CID_JAVASCRIPTOBJECT,
                xsink), xsink);
            if (*xsink) {
                return v8::Null(isolate);
            }
            if (pd) {
                return handle_scope.Escape(pd->get(xsink, this, isolate));
            }
            // Wrap non-JavaScript Qore objects using the class wrapper
            v8::Local<v8::Context> context = ctx.Get(isolate);
            v8::Local<v8::Object> wrapped = QoreV8ClassWrapper::wrapExistingObject(
                isolate, context, this, obj, xsink);
            if (wrapped.IsEmpty()) {
                // the exception of the save-reference callback, if any, is the error (qoretechnologies/qore#7961)
                if (!*xsink) {
                    xsink->raiseException("JAVASCRIPT-TYPE-ERROR", "Cannot convert Qore values of type '%s' to a V8 "
                        "value", val.getFullTypeName());
                }
                return v8::Null(isolate);
            }
            return handle_scope.Escape(wrapped);
        }

        case NT_RUNTIME_CLOSURE:
        case NT_FUNCREF: {
            const ResolvedCallReferenceNode* ref = val.get<const ResolvedCallReferenceNode>();
            v8::MaybeLocal<v8::Function> rv = getV8Function(xsink, ref, tryCatch, handle_scope);
            if (rv.IsEmpty()) {
                return v8::Null(isolate);
            }
            return rv.ToLocalChecked();
        }

        default:
            xsink->raiseException("JAVASCRIPT-TYPE-ERROR", "Cannot convert Qore values of type '%s' to a V8 value",
                val.getFullTypeName());
    }


    return v8::Null(isolate);
}

v8::MaybeLocal<v8::Function> QoreV8Program::getV8Function(ExceptionSink* xsink, const ResolvedCallReferenceNode* call,
        const v8::TryCatch& tryCatch, v8::EscapableHandleScope& handle_scope) {
    std::unique_ptr<QoreV8CallbackInfo> cbinfo(new QoreV8CallbackInfo(call, this));
    v8::Local<v8::External> ext = v8::External::New(isolate, (void*)cbinfo.get());

    v8::Local<v8::Context> context = ctx.Get(isolate);
    v8::MaybeLocal<v8::Function> func = v8::Function::New(context, call_callref, ext);
    if (func.IsEmpty()) {
        //printd(5, "call: %p -> func empty\n", call);
        checkException(xsink, tryCatch);
        return v8::MaybeLocal<v8::Function>();
    }
    // the V8 side: the function owns the data, which its weak handle releases when it is collected or the program is
    // destroyed, so that the function can be called after the thread that made it has ended
    // (qoretechnologies/qore#7955)
    cbinfo->setFunction(isolate, func.ToLocalChecked());
    QoreV8CallbackInfo* ci = cbinfo.release();
    // the Qore side: the dereferencer saved in the thread data releases the call reference
    QoreV8Dereferencer* d;
    try {
        d = new QoreV8Dereferencer(ci);
    } catch (...) {
        // the Qore side is released here; the V8 side releases the data when the function is collected
        ci->destroy();
        throw;
    }
    ReferenceHolder<QoreV8Dereferencer> rh(d, xsink);
    if (saveQoreReference(*rh, *xsink)) {
        //printd(5, "call: %p -> cannot save Qore reference\n", call);
        assert(*xsink);
        return v8::MaybeLocal<v8::Function>();
    }
    //printd(5, "call: %p -> returning JS function object\n", call);
    return v8::MaybeLocal<v8::Function>(handle_scope.Escape(func.ToLocalChecked()));
}

QoreObject* QoreV8Program::getGlobal(ExceptionSink* xsink) {
    // Check if isolate is valid before creating helper
    if (!isolate) {
        xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "The JavaScript program was not properly initialized");
        return nullptr;
    }

    QoreV8ProgramHelper v8h(xsink, this);
    if (*xsink) {
        return nullptr;
    }

    v8::Local<v8::Object> g = global.Get(isolate);
    return new QoreObject(QC_JAVASCRIPTOBJECT, getProgram(), new QoreV8Object(this, g));
}

QoreValue QoreV8Program::callFunction(const char* name, const QoreListNode* args, ExceptionSink* xsink) {
    return qpgm->callFunction(name, args, xsink);
}

namespace {
// returns true if the variant can take the arguments, with the given arguments replaced by a hash (\a converted
// lists positions in \a args; \a hash is the stand-in value for each): each parameter accepts its argument, a
// parameter with no argument has a default value or accepts no value, and arguments past the parameters are taken by
// a variant that uses extra arguments or, without strict arguments, ignored
bool variant_takes_args(const QoreExternalVariant* v, const QoreListNode* args,
        const std::vector<size_t>& converted, QoreValue hash, bool strict_args) {
    const type_vec_t& types = v->getParamTypeList();
    const arg_vec_t& defaults = v->getDefaultArgList();
    size_t len = args->size();
    size_t nparams = types.size();
    for (size_t i = 0; i < nparams; ++i) {
        if (i >= len || args->retrieveEntry(i).isNothing()) {
            if (i < defaults.size() && !defaults[i].isNothing()) {
                continue;
            }
            if (!qore_type_is_assignable_from(types[i], QoreValue())) {
                return false;
            }
            continue;
        }
        bool conv = std::find(converted.begin(), converted.end(), i) != converted.end();
        if (!qore_type_is_assignable_from(types[i], conv ? hash : args->retrieveEntry(i))) {
            return false;
        }
    }
    if (len > nparams && strict_args && !(v->getCodeFlags() & QCF_USES_EXTRA_ARGS)) {
        // a variant with strict arguments takes no argument with a value past its parameters
        for (size_t i = nparams; i < len; ++i) {
            if (!args->retrieveEntry(i).isNothing()) {
                return false;
            }
        }
    }
    return true;
}

// returns the prototype of a JavaScript object
v8::Local<v8::Value> get_prototype(v8::Local<v8::Object> obj) {
#if V8_MAJOR_VERSION >= 13
    return obj->GetPrototypeV2();
#else
    return obj->GetPrototype();
#endif
}

// returns true if the object is a plain JavaScript object: a record whose prototype is Object.prototype or null,
// which is what a Qore hash becomes in JavaScript; the JavaScript objects of Qore objects and namespaces (which have
// an internal field), proxies, and objects of other classes (Map, Set, typed arrays, class instances...) are not
bool is_plain_object(v8::Isolate* isolate, v8::Local<v8::Object> obj) {
    if (obj->IsProxy() || obj->InternalFieldCount() > 0) {
        return false;
    }
    v8::Local<v8::Value> proto = get_prototype(obj);
    if (proto->IsNull()) {
        return true;
    }
    // the prototype of a new object is Object.prototype of the current context
    return proto->StrictEquals(get_prototype(v8::Object::New(isolate)));
}

// adds the method of the given name of the class and of all its parent classes, whose variants a call can reach: each
// class before its parents, in a loop, so that the stack that is used does not depend on the number of ancestors
void add_class_methods(std::vector<const QoreExternalFunction*>& fv, const QoreClass& cls, const char* name,
        bool is_static) {
    std::set<const QoreClass*> seen;
    // the next class is the last one
    std::vector<const QoreClass*> classes = {&cls};
    while (!classes.empty()) {
        const QoreClass* c = classes.back();
        classes.pop_back();
        if (!seen.insert(c).second) {
            continue;
        }
        const QoreMethod* m = is_static ? c->findLocalStaticMethod(name) : c->findLocalMethod(name);
        if (m) {
            fv.push_back(m->getFunction());
        }
        std::vector<const QoreClass*> parents;
        QoreParentClassIterator i(*c);
        while (i.next()) {
            parents.push_back(&i.getParentClass());
        }
        classes.insert(classes.end(), parents.rbegin(), parents.rend());
    }
}
}

int QoreV8Program::convertMethodArgs(ExceptionSink* xsink, const QoreClass& cls, const char* name, bool is_static,
        const v8::FunctionCallbackInfo<v8::Value>& info, QoreListNode* args) {
    if (!args) {
        return 0;
    }
    std::vector<const QoreExternalFunction*> fv;
    add_class_methods(fv, cls, name, is_static);
    return convertObjectArgs(xsink, fv, info, args);
}

int QoreV8Program::convertObjectArgs(ExceptionSink* xsink, const std::vector<const QoreExternalFunction*>& fv,
        const v8::FunctionCallbackInfo<v8::Value>& info, QoreListNode* args) {
    if (fv.empty() || !args) {
        return 0;
    }
    // the positions of the plain JavaScript objects that getQoreValue() gave as JavaScriptObjects: arrays, Dates,
    // functions and promises have conversions of their own
    std::vector<size_t> candidates;
    size_t len = args->size();
    for (size_t pos = 0; pos < len; ++pos) {
        v8::Local<v8::Value> v = info[static_cast<int>(pos)];
        if (!v->IsObject() || v->IsArray() || v->IsDate() || v->IsFunction() || v->IsPromise()
            || !is_plain_object(info.GetIsolate(), v.As<v8::Object>())) {
            continue;
        }
        QoreValue arg = args->retrieveEntry(pos);
        if (arg.getType() != NT_OBJECT || arg.get<const QoreObject>()->getClass() != QC_JAVASCRIPTOBJECT) {
            continue;
        }
        candidates.push_back(pos);
    }
    if (candidates.empty()) {
        return 0;
    }

    bool strict_args = qpgm->getParseOptions64() & (PO_REQUIRE_TYPES | PO_STRICT_ARGS);
    // the decision is made from the signatures and the arguments alone, before any object is read: a call that a
    // variant takes as it is (with the objects, as before) is not changed
    const std::vector<size_t> none;
    for (const QoreExternalFunction* f : fv) {
        QoreExternalFunctionIterator i(*f);
        while (i.next()) {
            if (variant_takes_args(i.getVariant(), args, none, QoreValue(), strict_args)) {
                return 0;
            }
        }
    }

    // otherwise, for each variant that takes the call with some of the objects as hashes, the objects that it needs
    // as hashes: an object whose parameter takes it stays an object; the call checks a converted hash as it checks
    // any hash built at runtime (its values against a typed hash, for example).  An empty hash with no value type
    // stands for the converted hashes, as any parameter that takes some hash accepts it (qore#2647)
    ReferenceHolder<QoreHashNode> empty_hash(new QoreHashNode(autoTypeInfo), xsink);
    std::vector<std::vector<size_t>> sets;
    for (const QoreExternalFunction* f : fv) {
        QoreExternalFunctionIterator i(*f);
        while (i.next()) {
            const QoreExternalVariant* var = i.getVariant();
            const type_vec_t& types = var->getParamTypeList();
            std::vector<size_t> converted;
            bool viable = true;
            for (size_t pos : candidates) {
                if (pos >= types.size() || qore_type_is_assignable_from(types[pos], args->retrieveEntry(pos))) {
                    continue;
                }
                if (!qore_type_is_assignable_from(types[pos], *empty_hash)) {
                    viable = false;
                    break;
                }
                converted.push_back(pos);
            }
            if (viable && !converted.empty()
                && variant_takes_args(var, args, converted, *empty_hash, strict_args)) {
                sets.push_back(std::move(converted));
            }
        }
    }
    if (sets.empty()) {
        return 0;
    }
    // the objects that every such variant needs as hashes are converted, when they are the objects that one of them
    // needs: variants that need different objects as hashes (f(hash, object) and f(object, hash)) leave the call as
    // it is, for the runtime to report
    std::vector<size_t> convert = sets[0];
    for (size_t k = 1; k < sets.size(); ++k) {
        std::vector<size_t> common;
        std::set_intersection(convert.begin(), convert.end(), sets[k].begin(), sets[k].end(),
            std::back_inserter(common));
        convert = std::move(common);
    }
    if (convert.empty() || std::find(sets.begin(), sets.end(), convert) == sets.end()) {
        return 0;
    }

    // all arguments of the call count together, also those that were converted before (see ConversionHelper)
    ConversionHelper ch(*this);
    if (conversion_limit) {
        int64 size = qore_v8_data_size(args, xsink);
        if (*xsink || !chargeConversion(xsink, size)) {
            return -1;
        }
    }
    for (size_t pos : convert) {
        v8::Local<v8::Value> v = info[static_cast<int>(pos)];
        ValueHolder data(xsink);
        {
            ReferenceHolder<QoreV8Object> obj(new QoreV8Object(this, v.As<v8::Object>()), xsink);
            QoreV8ProgramHelper ph(xsink, this);
            if (!ph) {
                return -1;
            }
            data = obj->toData(ph);
        }
        if (*xsink) {
            return -1;
        }
        // setEntry() dereferences the object that it replaces
        if (args->setEntry(pos, data.release(), xsink)) {
            return -1;
        }
    }
    return 0;
}

v8::Local<v8::FunctionTemplate> QoreV8Program::getClassTemplate(const QoreClass& cls) {
    auto it = classTemplateCache.find(&cls);
    if (it != classTemplateCache.end()) {
        return it->second.Get(isolate);
    }
    return v8::Local<v8::FunctionTemplate>();
}

void QoreV8Program::cacheClassTemplate(const QoreClass& cls, v8::Isolate* isolate,
        v8::Local<v8::FunctionTemplate> tmpl) {
    classTemplateCache[&cls].Reset(isolate, tmpl);
}
