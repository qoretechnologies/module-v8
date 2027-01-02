/* -*- mode: c++; indent-tabs-mode: nil -*- */
/*
    QoreV8Program.h

    Qore Programming Language

    Copyright (C) 2024 - 2026 Qore Technologies, s.r.o.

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

    Note that the Qore library is released under a choice of three open-source
    licenses: MIT (as above), LGPL 2+, or GPL 2+; see README-LICENSE for more
    information.
*/

#ifndef _QORE_QOREV8PROGRAM

#define _QORE_QOREV8PROGRAM

#include "v8-module.h"
#include "QoreV8Platform.h"

#include <cassert>
#include <limits>

struct uv_async_s;

//! the part of a thread's stack below the limit of JavaScript that V8 takes for its own frames
/** V8's wasm::StackMemory::kJSLimitOffsetKB: V8 takes the frames of a thread to lie between the limit of JavaScript
    less this margin and the start of the thread's stack; QoreV8Program::setStackLimit() puts the limit this much above
    the end of the stack that Qore allows, so that every call into V8 that Qore code makes lies in that part
*/
#define QORE_V8_STACK_MARGIN (40 * 1024)

//! the stack that a thread must have left before the end that Qore allows it to enter V8 or convert a level
/** Qore code can run a little past the end of the stack that Qore allows (Qore checks it when code calls a function),
    and V8's own frames lie below the frame that calls it; with this margin each call into V8 lies in the part of the
    stack that V8 takes for the thread's frames (see QORE_V8_STACK_MARGIN)
*/
#define QORE_V8_ENTRY_STACK_MARGIN (64 * 1024)

//! the stack that a thread must have left before the end that Qore allows it to run the event loop
/** Node's event loop runs the callbacks of timers from Environment::RunTimers(), which calls processTimers() again
    as long as it returns without a result; when the thread's stack is used up so far that the call fails at its
    entry, no timer is removed and the loop never ends; with this margin the call has the room it needs
*/
#define QORE_V8_LOOP_STACK_MARGIN (128 * 1024)

//! the stack that a thread must have left before the end that Qore allows it to create a program
/** Node runs its own bootstrap code while it creates the environment of a program, and that code needs its stack in
    full: about 40 KB above the limit of JavaScript (see QORE_V8_STACK_MARGIN)
*/
#define QORE_V8_CREATE_STACK_MARGIN (128 * 1024)

//! Checks that the current thread has \a margin bytes of stack left before calling into V8
/** @param xsink for the exception, or nullptr to raise none
    @param margin the bytes of stack that must be left before the end that Qore allows the thread

    @return 0 if OK, -1 if not, in which case \c STACK-LIMIT-EXCEEDED is raised if \a xsink is not null
*/
static inline int qore_v8_check_stack(ExceptionSink* xsink, size_t margin = QORE_V8_ENTRY_STACK_MARGIN) {
    if (q_check_stack(xsink)) {
        return -1;
    }
    size_t remaining = q_thread_stack_remaining();
    // 0: Qore has no stack management
    if (remaining && remaining < margin) {
        if (xsink) {
            xsink->raiseException("STACK-LIMIT-EXCEEDED", "the stack of this thread has %lu bytes left, which is not "
                "enough to call JavaScript or to convert a value (%lu bytes are needed)", (unsigned long)remaining,
                (unsigned long)margin);
        }
        return -1;
    }
    return 0;
}

//! the maximum number of levels of a value that a tenant's call takes (qoretechnologies/qore#9266)
/** Checked when the call enters (V8::SandboxCapture::copyPlainData()), for each value that the caller gives
*/
#define QORE_V8_PLAIN_DATA_MAX_DEPTH 1000

//! the levels that a conversion allows in addition, for those that are put around a value that a call takes
/** The module puts a value of a call into values of its own before it is converted:
    - event options are a member of the action's context: one level
    - the value of a column in a search condition is an argument of an expression: the expression that joins the
      columns, its arguments, the operator, its arguments and the hash of the value: five levels, where the request
      has two, so three more than the request
    - a request, request options, a record, the members of a context, a checkpoint and the arguments of dispatch() are
      converted as they are: no level

    An action adds levels of its own when it returns a value that it was given, for example in a hash, or in the
    columns of a block of records.  The others are a reserve for them.
*/
#define QORE_V8_ADDED_VALUE_LEVELS 16

//! the maximum number of levels of a value converted between Qore and JavaScript in either direction
/** More than a tenant's call takes, so that a value that the call has taken is converted in both directions
*/
#define QORE_V8_MAX_VALUE_DEPTH (QORE_V8_PLAIN_DATA_MAX_DEPTH + QORE_V8_ADDED_VALUE_LEVELS)

// what the parts of data use in Qore, in bytes, as measured with 64-bit libraries: each is the size of the nodes with
// their buffers and what the allocator adds
//! a string, without its bytes
#define QORE_V8_STRING_SIZE 208
//! an empty list or hash
#define QORE_V8_CONTAINER_SIZE 320
//! an element of a list; lists grow by doubling
#define QORE_V8_ELEMENT_SIZE 16
//! a key of a hash, without its bytes
#define QORE_V8_KEY_SIZE 112
//! a date, a number, or a binary value without its bytes
#define QORE_V8_SCALAR_SIZE 136

//! Adds a size to another one, which are not negative; returns the greatest number if the sum is greater
static inline int64 qore_v8_add_size(int64 size, int64 bytes) {
    assert(size >= 0 && bytes >= 0);
    constexpr int64 max_size = std::numeric_limits<int64>::max();
    return bytes > max_size - size ? max_size : size + bytes;
}

//! Returns the memory that a value of plain data uses in Qore in bytes, without the members of a hash or a list
/** An approximation; 0 for a value that is held in its container
*/
DLLLOCAL int64 qore_v8_value_size(const QoreValue v);

//! the memory that converted data can use in a restricted program, unless setConversionLimit() sets another limit
#define QORE_V8_DEFAULT_CONVERSION_LIMIT (256ll * 1024 * 1024)

//! an object or a call reference
#define QORE_V8_OBJECT_SIZE 1400

//! the most objects whose names one conversion lists for one value: the value, its prototypes and the targets of Proxies
#define QORE_V8_MAX_NAME_OBJECTS 10000

//! Counts the levels of the value being converted in the current thread, and checks the thread's stack
/** A conversion of a list, a hash, an array or an object creates one for each level; a value nested more than
    QORE_V8_MAX_VALUE_DEPTH levels deep is refused with \c JAVASCRIPT-VALUE-ERROR, and a thread whose stack is nearly
    used up refuses it with \c STACK-LIMIT-EXCEEDED, as the conversions recurse; what was converted so far is freed
    by the caller
*/
class QoreV8ValueDepthHelper {
public:
    DLLLOCAL QoreV8ValueDepthHelper(ExceptionSink* xsink) {
        if (depth > QORE_V8_MAX_VALUE_DEPTH) {
            xsink->raiseException("JAVASCRIPT-VALUE-ERROR", "the value is nested more than %d levels deep, which is "
                "not supported", QORE_V8_MAX_VALUE_DEPTH);
            ok = false;
        } else if (qore_v8_check_stack(xsink)) {
            ok = false;
        }
    }

    //! True if the level can be converted
    DLLLOCAL operator bool() const {
        return ok;
    }

private:
    //! the levels of the value being converted in this thread
    DLLLOCAL static thread_local int depth;

    //! counts the level for the helper's lifetime; a member, so that it is lowered again also if the helper's
    //! constructor throws (ex: bad_alloc when the exception is raised)
    class LevelCount {
    public:
        DLLLOCAL LevelCount() {
            ++depth;
        }

        DLLLOCAL ~LevelCount() {
            --depth;
        }
    } level_count;
    bool ok = true;
};

//! Frees a node::CommonEnvironmentSetup, whose destructor takes the isolate's lock and frees the environment, which can
//! collect garbage: V8 keeps its view of a thread's stack with the isolate, so the limit of the freeing thread is set
//! first (see QoreV8Program::setStackLimit())
struct QoreV8SetupDeleter {
    DLLLOCAL void operator()(node::CommonEnvironmentSetup* setup) const;
};

//! the environment of a program, freed with QoreV8SetupDeleter
typedef std::unique_ptr<node::CommonEnvironmentSetup, QoreV8SetupDeleter> qore_v8_setup_t;

#include <atomic>
#include <mutex>
#include <set>
#include <map>
#include <vector>
#include <string>
#include <memory>
#include <optional>
#include <list>
#include <thread>

// Forward declarations for tracking wrapper data
struct QoreV8NamespaceData;
struct QoreV8ObjectRef;
struct QoreV8ClassData;
struct QoreV8MethodData;
struct QoreV8FunctionData;
struct QoreV8MemberHandlerData;
class QoreV8Program;
class QoreV8ProgramHelper;

//! The data of a JavaScript function made from Qore code, which the function owns with one owner on the Qore side
/** A JavaScript function can outlive the %Qore object or the thread data that made it: the function, whose weak
    handle the program tracks, owns its data until it is collected or the program is destroyed, and the data is freed
    when both the function and the %Qore side have released it (qoretechnologies/qore#7955,
    qoretechnologies/qore#7958)
*/
class QoreV8OwnedFunctionData {
public:
    //! the program of the function; valid while the function can be called
    QoreV8Program* const pgm;

    DLLLOCAL QoreV8OwnedFunctionData(QoreV8Program* pgm) : pgm(pgm) {
    }

    DLLLOCAL virtual ~QoreV8OwnedFunctionData() {
        assert(persistent.IsEmpty());
    }

    //! Makes the function the V8-side owner of the data; called with the isolate lock held
    /** The data is tracked by the program before the weak handle is set, so that it is never freed with a weak
        handle set if tracking fails (the only step that can throw)
    */
    DLLLOCAL void setFunction(v8::Isolate* isolate, v8::Local<v8::Function> func);

    //! The V8 side releases the data: the function was collected, or the program is destroyed
    /** Called with the isolate lock held
    */
    DLLLOCAL void releaseFunction() {
        persistent.Reset();
        // set before the V8 side's owner is released: the Qore side, which still owns the data, can read it in any
        // thread (qoretechnologies/qore#10405)
        function_released.store(true, std::memory_order_release);
        releaseOwner();
    }

    //! Returns true if the V8 side has released the data: the function was collected, or its program has ended
    /** Can be called in any thread by the Qore side while it owns the data; the function cannot be called anymore
        then, so its Qore side is needed for nothing (qoretechnologies/qore#10405)
    */
    DLLLOCAL bool isFunctionReleased() const {
        return function_released.load(std::memory_order_acquire);
    }

    //! Returns a strong reference to the Qore call reference held by this function data for registration checks, or
    //! nullptr if none is held or it has been released
    /** Called with QoreV8Program::values_m held; must not wait for the isolate lock or run Qore code
    */
    DLLLOCAL virtual ResolvedCallReferenceNode* getCallForCheck() {
        return nullptr;
    }

protected:
    //! Releases one owner of the data; the last one frees it
    DLLLOCAL void releaseOwner() {
        if (owners.fetch_sub(1) == 1) {
            delete this;
        }
    }

private:
    //! the weak handle of the function; accessed with the isolate lock held
    v8::Global<v8::Function> persistent;
    //! the owners that have not released the data: the Qore side and the V8 side
    std::atomic<int> owners{2};
    //! true once the V8 side has released the data
    std::atomic<bool> function_released{false};

    //! The weak callback of the function: the function was collected
    DLLLOCAL static void weakCallback(const v8::WeakCallbackInfo<QoreV8OwnedFunctionData>& data);
};

#ifdef _QORE_HAS_PROGRAM_EXTERNAL_DATA_EX
// the external data of a Program reports the errors of its copy and of its release in an ExceptionSink
// (qoretechnologies/qore#6919)
class QoreV8Program : public AbstractQoreProgramExternalDataEx {
#else
class QoreV8Program : public AbstractQoreProgramExternalData {
#endif
    friend class QoreV8ProgramHelper;
    friend class QoreV8ProgramOperationHelper;
    friend class QoreV8Object;
    friend class QoreV8Promise;
public:
    DLLLOCAL QoreV8Program(const QoreString& source_code, const QoreString& source_label, ExceptionSink* xsink);

    DLLLOCAL QoreV8Program(const QoreString& source_code, const QoreString& source_label,
        bool transpile_ts, ExceptionSink* xsink);

    //! Creates a program with options; see JavaScriptProgram::constructor(string, string, hash<auto>)
    /** A restricted program (option \c restricted; qoretechnologies/qore#6845) is built by restricted-bootstrap.js:
        its code loads only the files under the option \c roots, the builtins that reach files, processes or the
        network are withdrawn from it when it is sealed (seal()), and its network requests go through the option
        \c bridge
    */
    DLLLOCAL QoreV8Program(const QoreString& source_code, const QoreString& source_label, const QoreHashNode& opts,
        ExceptionSink* xsink);

    //! Seals a restricted program: the builtins of its load phase are revoked, and no file is loaded any more
    DLLLOCAL int seal(ExceptionSink* xsink);

    //! Returns true if the program is restricted
    DLLLOCAL bool isRestricted() const {
        return restricted;
    }

    //! The most rejections that are kept between two calls of takeUnhandledRejections()
    static constexpr unsigned MaxRejections = 10;

    //! The most characters of the text of a rejection
    static constexpr unsigned MaxRejectionText = 500;

    //! Records a promise rejection that nothing handled, or that one was handled later; the isolate lock is held
    /** Runs no code of the program and raises no exception, also no C++ exception

        @param promise the promise
        @param reason the reason of the rejection, or an empty handle if the rejection was handled later
    */
    DLLLOCAL void recordRejection(v8::Local<v8::Promise> promise, v8::Local<v8::Value> reason) noexcept;

    //! Returns the rejections that are kept, and keeps none of them any more; from any thread
    DLLLOCAL QoreListNode* takeUnhandledRejections(ExceptionSink* xsink);

    //! Returns the number of rejections that nothing handled since the program was created; from any thread
    DLLLOCAL int64 getUnhandledRejectionCount(ExceptionSink* xsink, bool at_start) const;

    //! Called once, when the rejections of the loading have all been reported; the isolate lock is held
    DLLLOCAL void endRejectionStart() {
        rejections_start = false;
    }

    //! Terminates the JavaScript code that runs in the program, from any thread; the program cannot be used any more
    DLLLOCAL void terminate();

    //! Enters the gate of the program's entries for the calling thread (qoretechnologies/qore#10082)
    /** A thread runs code of the program only while it owns the gate: the owner enters it again for its nested
        entries, and each other thread waits for it, in the order in which they came.  The wait ends when the gate is
        handed to the thread, when the thread is cancelled, its Program is interrupted or one of its sandbox limits is
        reached (QoreCondition::waitWithInterrupt()), when the program is terminated, and at the earliest end of the
        thread's JavaScriptEntryLimit objects.

        Called after the thread is counted as a user of the program (opcount) and before it takes the isolate lock;
        the thread holds no other lock of the program meanwhile.

        @param xsink for the exception, or nullptr for none

        @return 0 if the thread owns the gate; -1 if not, with the exception in \a xsink
    */
    DLLLOCAL int enterGate(ExceptionSink* xsink);

    //! Leaves the gate after an entry for which enterGate() succeeded, after the isolate lock is released
    /** The outermost entry of the owner hands the gate to the first waiting thread; never throws
    */
    DLLLOCAL void leaveGate();

    //! Requests a check of the program's heap from any thread: if it exceeds the cap, the code is terminated
    DLLLOCAL void requestHeapCheck(int64 cap);

    //! Checks the heap of the program now, when no code of it runs; returns true if it was over the cap
    DLLLOCAL bool checkHeap(ExceptionSink* xsink, int64 cap);

    //! Returns true if the program was terminated (terminate(), or a heap check that found the cap exceeded)
    DLLLOCAL bool isTerminated() const {
        return terminated.load();
    }

    //! Returns true if the current thread runs code of the program: Qore code that the program called asks for it
    DLLLOCAL bool isRunningInThread() {
        if (qore_v8_forked_child()) {
            return false;
        }
        // the isolate exists while a thread is counted, and a thread that runs code of the program is counted
        AutoLocker al(m);
        return opcount && v8::Locker::IsLocked(isolate);
    }

    //! Raises an exception and returns true if the program was terminated
    /** Called after each step of a conversion that can run JavaScript code (a getter, a proxy, toString()): the
        termination ends the code that it hits, once, so that the code of the next step would run without a limit
    */
    DLLLOCAL bool raiseTerminated(ExceptionSink* xsink) const {
        if (!terminated.load()) {
            return false;
        }
        if (xsink && !*xsink) {
            xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "The JavaScriptProgram was terminated and can no "
                "longer be used");
        }
        return true;
    }

    //! Returns true if a heap check found the cap exceeded
    DLLLOCAL bool isOverHeap() const {
        return over_heap.load();
    }

    //! Returns the cap of the pending heap check, in bytes
    DLLLOCAL int64 getHeapCheckCap() const {
        return heap_check_cap.load();
    }

    //! Makes the heap check that requestHeapCheck() requested, if one is pending; called with the isolate lock held and
    //! the isolate entered, by the interrupt of the request or by a thread that has just taken the lock
    DLLLOCAL void runPendingHeapCheck();

    //! Called by a thread that has taken the isolate lock and entered the isolate: makes a pending heap check
    /** @return false if the heap checks of the program cannot be run (it is then terminated, and the caller raises
        the error of raiseHeapCheckFailedError() instead of running code); the caller calls leaveHeapCheckScope() in
        either case
    */
    DLLLOCAL bool enterHeapCheckScope();

    //! Raises the error of a program whose heap checks cannot be run
    DLLLOCAL static void raiseHeapCheckFailedError(ExceptionSink* xsink);

    //! Called by a thread before it releases the isolate lock
    DLLLOCAL void leaveHeapCheckScope();

    //! Counts a heap check
    DLLLOCAL void countHeapCheck() {
        ++heap_check_count;
    }

    //! Counts an interrupt callback of a heap check request that ran
    DLLLOCAL void countHeapCheckInterrupt();

    //! Runs the armed heap check interrupt by calling a function that does nothing
    /** @return false if no call was made because the program is terminated or terminating, or has no context
    */
    DLLLOCAL bool drainHeapCheckInterrupt();

#ifdef DEBUG
    //! Makes the next drains of heap check interrupts fail without calling the function, for tests
    DLLLOCAL void dbgFailHeapCheckDrains(int n) {
        std::lock_guard<std::mutex> l(heap_check_sched_lock);
        heap_check_fail_drains = n;
    }

    //! Calls code while the calling thread holds the program lock, or the lock of the program's %Qore values if
    //! \a values is true, for tests; the code must not use the program
    DLLLOCAL void dbgCallLocked(const ResolvedCallReferenceNode* code, bool values, ExceptionSink* xsink) {
        if (values) {
            std::lock_guard<std::mutex> guard(values_m);
            ValueHolder rv(code->execValue(nullptr, xsink), xsink);
        } else {
            AutoLocker al(m);
            ValueHolder rv(code->execValue(nullptr, xsink), xsink);
        }
    }
#endif

    //! Returns the interrupts requested for heap checks, their callbacks that ran, the checks made, and the
    //! callbacks left queued by a failed drain, for tests
    DLLLOCAL void getHeapCheckStats(int64& enqueued, int64& invoked, int64& checks, int& stranded) {
        std::lock_guard<std::mutex> l(heap_check_sched_lock);
        enqueued = heap_check_enqueued;
        invoked = heap_check_invoked;
        checks = heap_check_count.load();
        stranded = heap_check_stranded;
    }

    //! Returns true if the heap checks of the program could not be run, which terminated it
    DLLLOCAL bool isHeapCheckFailed() const {
        return heap_check_failed.load();
    }

    //! Marks the program as having exceeded its heap cap
    DLLLOCAL void setOverHeap(int64 used) {
        over_heap_size.store(used);
        over_heap.store(true);
    }

    //! Returns the heap in use that a heap check found over the cap, after a collection, or 0
    DLLLOCAL int64 getOverHeapSize() const {
        return over_heap_size.load();
    }

    //! Returns the host bridge of a restricted program, or nullptr
    DLLLOCAL const ResolvedCallReferenceNode* getRestrictedBridge() const {
        return restricted_bridge;
    }

    //! Returns the host's account of the request bodies of a restricted program, or nullptr
    DLLLOCAL const ResolvedCallReferenceNode* getRestrictedBodyAccount() const {
        return restricted_body_account;
    }

    //! Returns the greatest length of the text of a request of a restricted program, or 0 for no limit of its own
    DLLLOCAL int64 getRestrictedMaxRequestSize() const {
        return restricted_max_request_size;
    }

    //! Returns the greatest size of a body that a restricted program gives its bridge as bytes, or 0 if it gives a text
    DLLLOCAL int64 getRestrictedMaxBodySize() const {
        return restricted_max_body_size;
    }

    DLLLOCAL QoreV8Program(const QoreV8Program& old, QoreProgram* qpgm);

    DLLLOCAL QoreV8Program(ExceptionSink* xsink, const QoreV8Program& old, QoreObject* self);

    DLLLOCAL ~QoreV8Program();

#ifdef _QORE_HAS_PROGRAM_EXTERNAL_DATA_EX
    using AbstractQoreProgramExternalDataEx::copy;
    using AbstractQoreProgramExternalDataEx::doDeref;

    //! Releases the program; errors are raised in \a xsink, and the program is released anyway
    /** Also called for a copy whose creation failed, or for which initProgram() was never called
    */
    DLLLOCAL void doDeref(ExceptionSink* xsink) override {
        printd(5, "QoreV8Program::doDeref() this: %p\n", this);
        deleteIntern(xsink);
        weakDeref();
    }
#else
    DLLLOCAL virtual void doDeref() {
        printd(5, "QoreV8Program::doDeref() this: %p\n", this);
        ExceptionSink xsink;
        deleteIntern(&xsink);
        if (xsink) {
            throw QoreXSinkException(xsink);
        }
        weakDeref();
    }
#endif

    DLLLOCAL void destructor(ExceptionSink* xsink) {
        deleteIntern(xsink);
    }

    //! Returns True if JavaScript code is currently being executed in this program in any thread
    DLLLOCAL bool hasPendingOps() {
        AutoLocker al(m);
        return (bool)opcount;
    }

#ifdef _QORE_HAS_PROGRAM_EXTERNAL_DATA_EX
    //! Returns the program of a child Program; an error creating its environment fails the creation of the child
    DLLLOCAL AbstractQoreProgramExternalData* copy(QoreProgram* pgm, ExceptionSink* xsink) const override {
        QoreV8Program* rv;
        try {
            rv = new QoreV8Program(*this, pgm);
        } catch (AbstractException& e) {
            // a C++ exception must not leave the copy
            e.convert(xsink);
            return nullptr;
        }
        if (!rv->valid) {
            xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", qore_v8_forked_child()
                ? "a JavaScript program cannot be created in a child process created with fork(): the V8 and "
                    "Node.js threads of the parent process do not exist in the child"
                : "cannot create the JavaScript environment of the child Program");
            rv->doDeref(xsink);
            return nullptr;
        }
        return rv;
    }
#else
    DLLLOCAL virtual AbstractQoreProgramExternalData* copy(QoreProgram* pgm) const {
        return new QoreV8Program(*this, pgm);
    }
#endif

    //! Returns a Qore value for the given V8 value
    DLLLOCAL QoreValue getQoreValue(ExceptionSink* xsink, v8::Local<v8::Value> val);

    //! Returns the absolute Qore date of a JavaScript Date, in the local time zone, with its millisecond precision
    /** Raises JAVASCRIPT-TYPE-ERROR and returns nullptr for an invalid Date (whose time value is NaN)
        (qoretechnologies/qore#8376)
    */
    DLLLOCAL static DateTimeNode* getQoreDate(ExceptionSink* xsink, v8::Local<v8::Date> d);

    //! Returns a V8 value for the given Qore value
    DLLLOCAL v8::Local<v8::Value> getV8Value(const QoreValue val, ExceptionSink* xsink);

    //! Returns a callable function object for the given Qore callable data
    DLLLOCAL v8::MaybeLocal<v8::Function> getV8Function(ExceptionSink* xsink, const ResolvedCallReferenceNode* call,
            const v8::TryCatch& tryCatch, v8::EscapableHandleScope& handle_scope);

    //! Checks if a JavaScript exception has been thrown and throws the corresponding Qore exception
    DLLLOCAL int checkException(ExceptionSink* xsink, const v8::TryCatch& tryCatch) const;

    //! Records an exception thrown and not caught in a callback of the event loop; the first one is kept
    DLLLOCAL void setUncaughtError(v8::Local<v8::Value> err);

    //! Raises the recorded uncaught exception, if any, as a Qore exception; returns -1 if there was one
    /** Called by the thread that holds the isolate, with the program's context entered
    */
    DLLLOCAL int raiseUncaughtError(ExceptionSink* xsink);

    //! Sets the program's process.env object, which its bootstrap code creates
    DLLLOCAL void setEnvObject(v8::Local<v8::Object> obj) {
        env_object.Reset(isolate, obj);
    }

    //! Returns true if a JavaScript exception is being converted and the given object is the program's process.env
    /** The variables of the environment are never put in a %Qore exception: an exception value that is or contains
        the program's process.env object gets the string \c "<process.env>" in its place
    */
    DLLLOCAL bool isRedactedEnv(v8::Local<v8::Object> obj) const {
        return exception_conversions && !env_object.IsEmpty() && obj->StrictEquals(env_object.Get(isolate));
    }

    //! Sets the memory that the data of one conversion can use in %Qore; only for a restricted program
    DLLLOCAL int setConversionLimit(ExceptionSink* xsink, int64 limit);

    //! Returns the memory that the data of one conversion can use in %Qore, or 0 for no limit
    DLLLOCAL int64 getConversionLimit() const {
        return conversion_limit.load();
    }

    //! Converts the JavaScript objects of this program in lists and hashes to data in one conversion
    /** @param plain leave out what is not data: functions, and other objects than those of the program
    */
    DLLLOCAL QoreValue toData(QoreV8ProgramHelper& v8h, const QoreValue v, bool plain = false);

    //! Adds memory to the size of the current conversion before it is allocated
    /** Data over the limit terminates the program, as a heap check that finds the cap exceeded, and raises an exception

        @return true if the data can be converted
    */
    DLLLOCAL bool chargeConversion(ExceptionSink* xsink, int64 bytes) {
        if (!conversion_limit) {
            return true;
        }
        assert(conversion_depth > 0);
        conversion_size = qore_v8_add_size(conversion_size, bytes);
        return conversion_size <= conversion_limit || raiseConversionLimit(xsink);
    }

    //! Checks memory that the current conversion will need, without adding it to its size
    DLLLOCAL bool checkConversion(ExceptionSink* xsink, int64 bytes) {
        return !conversion_limit || qore_v8_add_size(conversion_size, bytes) <= conversion_limit
            || chargeConversion(xsink, bytes);
    }

    //! Checks memory that the current conversion will need for a string, before V8 writes the string out
    /** The length of a string is known without its bytes, and its UTF-8 string is never shorter, so a string that V8
        has not put together yet is refused by its length first

        @param xsink for the exception
        @param str the string
        @param overhead the size without the bytes of the string
        @param copies how many copies of the bytes are made
    */
    DLLLOCAL bool checkConversionString(ExceptionSink* xsink, v8::Local<v8::String> str, int64 overhead = 0,
            int copies = 1);

    //! Lists the names of the enumerable properties of an object and of its prototypes for a conversion
    /** Every object whose names are listed is counted, and the names of its elements are checked before V8 makes them.
        V8 lists them all at once if none of the objects is a Proxy, as no code of the program runs then.  A Proxy can
        change the objects after it while its names are listed, so they are read one after the other then, with the
        result that V8 has: a name is listed once, at the first object that has it, and not if it is not enumerable
        there.  The prototype of a Proxy is that of its target; its other traps are called

        @param xsink for the exception if the names are over the limit
        @param context the context
        @param obj the object

        @return the names; empty if they are over the limit or the program is terminated (\a xsink has the exception), or
        if V8 raised an exception
    */
    DLLLOCAL v8::MaybeLocal<v8::Array> getConversionNames(ExceptionSink* xsink, v8::Local<v8::Context> context,
            v8::Local<v8::Object> obj);

    //! Converts a string to a %Qore string; \a overhead is the size of the string without its bytes
    DLLLOCAL QoreStringNode* getQoreString(ExceptionSink* xsink, v8::Local<v8::String> str,
            int64 overhead = QORE_V8_STRING_SIZE);

    //! One conversion: the values converted in its lifetime, also in nested helpers, count together
    /** Used by a thread that holds the program's isolate
    */
    class ConversionHelper {
    public:
        DLLLOCAL ConversionHelper(QoreV8Program& pgm) : pgm(pgm) {
            if (!pgm.conversion_depth++) {
                pgm.conversion_size = 0;
            }
        }

        DLLLOCAL ~ConversionHelper() {
            assert(pgm.conversion_depth > 0);
            --pgm.conversion_depth;
        }

        ConversionHelper(const ConversionHelper&) = delete;
        ConversionHelper& operator=(const ConversionHelper&) = delete;

    private:
        QoreV8Program& pgm;
    };

    //! Marks the conversion of a JavaScript exception to a %Qore value for its lifetime; see isRedactedEnv()
    class ExceptionConversionHelper {
    public:
        DLLLOCAL ExceptionConversionHelper(const QoreV8Program& pgm) : pgm(pgm) {
            ++pgm.exception_conversions;
        }

        DLLLOCAL ~ExceptionConversionHelper() {
            assert(pgm.exception_conversions > 0);
            --pgm.exception_conversions;
        }

        ExceptionConversionHelper(const ExceptionConversionHelper&) = delete;
        ExceptionConversionHelper& operator=(const ExceptionConversionHelper&) = delete;

    private:
        const QoreV8Program& pgm;
    };

    //! Returns the global proxy object
    DLLLOCAL QoreObject* getGlobal(ExceptionSink* xsink);

    //! Returns the pointer to the isolate
    DLLLOCAL v8::Isolate* getIsolate() const {
        return isolate;
    }

    //! Sets the "save object callback" for %Qore values managed by JavaScript objects
    /** An exception is raised in a child process created with fork()
    */
    DLLLOCAL void setSaveReferenceCallback(const ResolvedCallReferenceNode* save_ref_callback,
            ExceptionSink* xsink = nullptr) {
        // no lock is acquired in the child: a thread that does not exist there could have held it when the process was
        // copied
        if (qore_v8_forked_child()) {
            if (xsink) {
                raiseForkedChildError(xsink);
            }
            return;
        }
        //printd(5, "QorePythonProgram::setSaveObjectCallback() this: %p old: %p new: %p\n", this,
        //  *this->save_object_callback, save_object_callback);
        ResolvedCallReferenceNode* new_cb = save_ref_callback ? save_ref_callback->refRefSelf() : nullptr;
        ResolvedCallReferenceNode* old_cb;
        {
            std::lock_guard<std::mutex> guard(values_m);
            old_cb = this->save_ref_callback.release();
            this->save_ref_callback = new_cb;
        }
        if (old_cb) {
            if (xsink) {
                old_cb->deref(xsink);
            } else {
                ExceptionSink local_xsink;
                old_cb->deref(&local_xsink);
            }
        }
    }

    //! Returns the "save object callback" for %Qore values managed by JavaScript objects
    DLLLOCAL ResolvedCallReferenceNode* getSaveReferenceCallback() const {
        std::lock_guard<std::mutex> guard(values_m);
        return *save_ref_callback;
    }

    //! Runs the process.nextTick() callbacks and the promise jobs that are queued, until none is left
    /** Called before the event loop can block, by the thread that holds the isolate, with the program's context entered:
        work that was queued outside a callback of the loop makes no event that would wake it

        @return -1 if the program was terminated or an exception was thrown and not caught in one of them; it is raised
        if \a xsink is not null
    */
    DLLLOCAL int runQueuedJobs(ExceptionSink* xsink);

    //! Returns 0 if the program can be used, or -1 with an exception if it ended or takes no more calls
    /** \a xsink can be null: no exception is raised then

        Each entry that runs code of the program calls this twice: before the thread is counted in \c opcount, and with
        the isolate lock held, before any code runs.  The second call decides for everything that ended the program
        before the thread got the lock; V8 ends the code for a termination that is requested later
    */
    DLLLOCAL int checkUsable(ExceptionSink* xsink);

    //! As checkUsable(); called with \c m held
    DLLLOCAL int checkUsableLocked(ExceptionSink* xsink) const;

    //! Runs the promise jobs that are queued, unless the program was terminated
    /** terminate() stops the code that runs then, once: jobs that are queued at that time would run without a limit

        @return -1 if the program was terminated or an exception was thrown and not caught in a job; it is raised if
        \a xsink is not null
    */
    DLLLOCAL int runPromiseJobs(ExceptionSink* xsink);

    //! Pumps the embedded Node/libuv event loop a single time
    /** @param xsink for %Qore-side exceptions
        @param wait if @ref true, blocks until at least one event is processed (UV_RUN_ONCE) - used by waiting
        (polling) loops that re-check Promise state; if @ref false (the default), drains ready I/O without blocking
        (UV_RUN_NOWAIT).  In neither case is UV_RUN_DEFAULT used, as that over-runs on keep-alive upstreams; see
        the implementation for details.
    */
    DLLLOCAL int spinOnce(ExceptionSink* xsink = nullptr, bool wait = false);

    //! Makes one pass of the event loop before a call, without blocking; for the owner of the program's code
    /** So the call sees what happened since the last one, ex: that a server has closed an idle connection.

        @param xsink for %Qore-side exceptions

        @return @ref true if the pass was made
    */
    DLLLOCAL bool spinBeforeCall(ExceptionSink* xsink);

    DLLLOCAL int spinEventLoop(ExceptionSink* xsink = nullptr);

    DLLLOCAL void setObject(QoreObject* self) {
        std::lock_guard<std::mutex> guard(values_m);
        assert(!this->self);
        this->self = self;
        if (self) {
            self->tRef();
        }
    }

    //! Returns the program's object with a new reference, or nullptr if there is none
    /** Always returns nullptr in a child process created with fork(), where the lock is not acquired: a thread that
        does not exist in the child could have held it when the process was copied
    */
    DLLLOCAL QoreObject* getReferencedObject() {
        if (qore_v8_forked_child()) {
            return nullptr;
        }
        std::lock_guard<std::mutex> guard(values_m);
        return self ? self->objectRefSelf() : nullptr;
    }

    //! Returns all Qore values held by this program for value-aware registration checks (qore#9853)
    DLLLOCAL QoreListNode* getValuesForCheck() const;

    //! Returns a referenced pointer to the wrapping QoreObject (if live) for QoreV8Object's registration check
    //! visitor (qore#9853)
    /** Not called in a child process created with fork(), as it acquires a lock (see QoreV8Object::getValuesForCheck())

        @param obj set to a new reference to the wrapping object, or nullptr if there is none or it is being destroyed
        @param has_object set to true if the program still has its wrapping object
        @param is_destroying set to true if the destruction of the program waits for the code that runs in it
    */
    DLLLOCAL void getObjectForCheck(QoreObject*& obj, bool& has_object, bool& is_destroying) const;

    DLLLOCAL void weakRef() {
        weakRefs.ROreference();
        //printd(5, "QoreV8Program::weakRef() this %p %d -> %d\n", this, weakRefs.reference_count() - 1,
        //    weakRefs.reference_count());
    }

    DLLLOCAL bool weakDeref() {
        //printd(5, "QoreV8Program::weakDeref() this %p %d -> %d\n", this, weakRefs.reference_count(),
        //    weakRefs.reference_count() - 1);
        if (weakRefs.ROdereference()) {
            delete this;
            return true;
        }
        return false;
    }

#if 0
    //! Returns a binary snapshot of the program
    DLLLOCAL static BinaryNode* createSnapshot(ExceptionSink* xsink, const QoreString& source_code,
            const QoreString& source_label);
#endif

    //! Raises an exception in the given isolate from the Qore exception
    DLLLOCAL static void raiseV8Exception(ExceptionSink& xsink, v8::Isolate* isolate);

    //! Tears down all JavaScript programs
    /** @return True if all programs were torn down; False if JavaScript code is still being executed in
        another thread, in which case V8 must not be disposed of
    */
    DLLLOCAL static bool shutdown();

    //! Saves a reference to the Qore value that a JavaScript value holds; returns -1 with the exception in \a xsink
    /** The caller raises the exception: as a Qore exception when it converts a value for Qore code, or as a
        JavaScript exception when it runs for a JavaScript callback (qoretechnologies/qore#7961)
    */
    DLLLOCAL int saveQoreReference(const QoreValue& rv, ExceptionSink& xsink);

    //! Calls a Qore function by fully-qualified name
    DLLLOCAL QoreValue callFunction(const char* name, const QoreListNode* args, ExceptionSink* xsink);

    //! Converts the JavaScript objects among the arguments of a call to Qore to data where the callee takes data
    /** @param xsink for Qore-language exceptions
        @param fv the functions or methods whose variants the call can dispatch to
        @param info the JavaScript arguments of the call
        @param args the arguments converted by getQoreValue(), in which a converted argument is replaced

        An argument that is a JavaScript object (not a function, an array, a Date or a promise) is a
        V8::JavaScriptObject in Qore (see getQoreValue()).  A plain object (whose prototype is \c Object.prototype
        or \c null, and that is not a proxy or the object of a %Qore object or namespace), where no variant of
        \a fv takes that object at the
        argument's position but a variant takes a hash there, the object is converted to Qore data (a hash, with its
        arrays as lists, recursively; see QoreV8Object::toData()), so that a JavaScript object is passed as a hash to
        a Qore API that takes one (qoretechnologies/qore#9434); the call then checks the hash as it checks any hash
        built at runtime.  A parameter that takes the object (\c auto, \c object or \c V8::JavaScriptObject) gets
        the object itself, as before.

        @return 0 for OK, -1 if an exception was raised
    */
    DLLLOCAL int convertObjectArgs(ExceptionSink* xsink, const std::vector<const QoreExternalFunction*>& fv,
            const v8::FunctionCallbackInfo<v8::Value>& info, QoreListNode* args);

    //! Converts the JavaScript objects among the arguments of a call to the given function or method
    /** see convertObjectArgs(); nothing is converted if \a f is nullptr
    */
    DLLLOCAL int convertObjectArgs(ExceptionSink* xsink, const QoreExternalFunction* f,
            const v8::FunctionCallbackInfo<v8::Value>& info, QoreListNode* args) {
        if (!f) {
            return 0;
        }
        return convertObjectArgs(xsink, std::vector<const QoreExternalFunction*>{f}, info, args);
    }

    //! Converts the JavaScript objects among the arguments of a call to a method of the given class
    /** The variants of the method in the class and in all its parent classes are considered, as the call can
        dispatch to any of them; see convertObjectArgs()
    */
    DLLLOCAL int convertMethodArgs(ExceptionSink* xsink, const QoreClass& cls, const char* name, bool is_static,
            const v8::FunctionCallbackInfo<v8::Value>& info, QoreListNode* args);

    //! Converts the JavaScript objects among the arguments of a call to the Qore function of the given path
    /** see convertObjectArgs()
    */
    DLLLOCAL int convertFunctionArgs(ExceptionSink* xsink, const char* path,
            const v8::FunctionCallbackInfo<v8::Value>& info, QoreListNode* args) {
        return convertObjectArgs(xsink, args ? qpgm->findFunction(path) : nullptr, info, args);
    }

    //! Returns a cached class template for the given class, or an empty handle if not cached
    DLLLOCAL v8::Local<v8::FunctionTemplate> getClassTemplate(const QoreClass& cls);

    //! Caches a class template for the given class
    DLLLOCAL void cacheClassTemplate(const QoreClass& cls, v8::Isolate* isolate,
        v8::Local<v8::FunctionTemplate> tmpl);

    //! Track a namespace data object for cleanup on program destruction
    DLLLOCAL void trackNamespaceData(QoreV8NamespaceData* d) { nsDataRefs.insert(d); }
    //! Untrack a namespace data object (called from weak callback when GC'd normally)
    DLLLOCAL void untrackNamespaceData(QoreV8NamespaceData* d) { nsDataRefs.erase(d); }

    //! Track an object reference for cleanup on program destruction
    DLLLOCAL void trackObjectRef(QoreV8ObjectRef* r) {
        std::lock_guard<std::mutex> guard(values_m);
        objectRefs.insert(r);
    }
    //! Untrack an object reference (called from weak callback when GC'd normally)
    DLLLOCAL void untrackObjectRef(QoreV8ObjectRef* r) {
        std::lock_guard<std::mutex> guard(values_m);
        objectRefs.erase(r);
    }

    //! Track the data of a JavaScript function made from Qore code for cleanup on program destruction
    /** Called with the isolate lock held (qoretechnologies/qore#7955)
    */
    DLLLOCAL void trackOwnedFunctionData(QoreV8OwnedFunctionData* d) {
        std::lock_guard<std::mutex> guard(values_m);
        ownedFunctionDataRefs.insert(d);
    }
    //! Untrack the data of a JavaScript function (called from its weak callback when the function is GC'd)
    DLLLOCAL void untrackOwnedFunctionData(QoreV8OwnedFunctionData* d) {
        std::lock_guard<std::mutex> guard(values_m);
        ownedFunctionDataRefs.erase(d);
    }

    //! Track callback data objects for cleanup on program destruction
    DLLLOCAL void trackClassData(QoreV8ClassData* d) { classDataRefs.push_back(d); }
    DLLLOCAL void trackMethodData(QoreV8MethodData* d) { methodDataRefs.push_back(d); }
    DLLLOCAL void trackFunctionData(QoreV8FunctionData* d) { funcDataRefs.push_back(d); }
    DLLLOCAL void trackMemberHandlerData(QoreV8MemberHandlerData* d) { memberHandlerDataRefs.push_back(d); }

    //! Resets a persistent handle held by an object that can outlive the program and releases its weak reference
    /** The object holding the handle must hold a weak reference to the program, which keeps the isolate alive
        until the handle is reset.

        The handle is reset with the isolate lock held (qoretechnologies/qore#7963): now if this thread holds the
        lock; otherwise it is moved to the list of pending handles, which a thread that holds the lock resets (see
        resetPendingHandles()): the threads that run code of the isolate when they enter and leave it, the last of
        them when it leaves it (see decrementOpcount()), or this thread, if no thread runs code of the isolate, after
        it has released the program lock.  The isolate lock is never waited for with the program lock held, as a
        thread that holds the isolate lock can wait for the program lock.  Every thread that holds the isolate lock to
        run code of the isolate counts in \c opcount, which is changed only with the program lock held.  While a thread
        that runs no code of the isolate resets pending handles, a thread that enters the isolate waits for it (see
        waitForResetsLocked()), so that the resetting thread holds the isolate lock only for the resets.

        @note an exception that a deferred destruction of the program raises when this thread resets the handles is
        reported as an uncaught exception, as no caller of the destructor of the wrapper can receive it

        @note the handle must be a strong handle: moving a strong handle does not access the handle's node (see
        v8::internal::GlobalHandles::MoveGlobal()), so it can be moved without the isolate lock
    */
    template <typename T>
    DLLLOCAL void resetObject(v8::Global<T>& obj) {
        if (qore_v8_forked_child()) {
            // the program lock is not acquired in a child process created with fork(): a thread that does not
            // exist in the child could have held it when the process was copied
            forgetHandle(obj);
        } else {
            bool reset_now = false;
            {
                AutoLocker al(m);
                if (!valid) {
                    // Forget the persistent slot without touching the (possibly already-disposed) isolate
                    forgetHandle(obj);
                } else if (v8::Locker::IsLocked(isolate)) {
                    // this thread holds the isolate lock
                    obj.Reset();
                } else {
                    // a handle of any type is a single slot pointer whose type is only checked by the API (v8's
                    // converting move assignment does not compile), so it is moved as a handle of a base type
                    static_assert(std::is_base_of<v8::Value, T>::value, "the handle must be one of a value");
                    static_assert(sizeof(v8::Global<T>) == sizeof(v8::Global<v8::Value>), "handle layout");
                    pending_resets.emplace_back(std::move(reinterpret_cast<v8::Global<v8::Value>&>(obj)));
                    if (!opcount) {
                        // no thread runs code of the isolate: this thread resets the pending handles, counted in
                        // opcount, so that no other thread destroys the program meanwhile; threads that enter the
                        // isolate wait until it has reset them
                        ++opcount;
                        resetting = true;
                        reset_now = true;
                    }
                }
            }
            if (reset_now) {
                {
                    v8::Locker locker(isolate);
                    setStackLimit();
                    resetPendingHandles();
                }
                endResets();
                ExceptionSink xsink;
                decrementOpcount(&xsink);
            }
        }
        weakDeref();
    }

    //! Waits while a thread that runs no code of the isolate resets pending handles; called with \c m held
    /** Called by a thread before it enters the isolate; a thread that already holds the isolate lock (a nested
        entry) does not wait, as the resetting thread waits for that lock
    */
    DLLLOCAL void waitForResetsLocked() {
        while (resetting && !v8::Locker::IsLocked(isolate)) {
            // a waiting thread resets the pending handles itself when it has entered, so that the last thread that
            // leaves the isolate does not start more resets meanwhile (see decrementOpcount())
            ++reset_waiters;
            resets_done.wait(m);
            --reset_waiters;
        }
    }

    //! Ends the resets of pending handles of a thread that runs no code of the isolate and wakes up waiting threads
    DLLLOCAL void endResets() {
        AutoLocker al(m);
        resetting = false;
        resets_done.broadcast();
    }

    //! Resets the handles that resetObject() could not reset; called with the isolate lock held
    DLLLOCAL void resetPendingHandles() {
        std::list<v8::Global<v8::Value>> l;
        {
            AutoLocker al(m);
            l.swap(pending_resets);
        }
        for (v8::Global<v8::Value>& h : l) {
            h.Reset();
        }
    }

    //! Forgets a persistent handle without accessing its isolate
    template <typename T>
    DLLLOCAL static void forgetHandle(v8::Global<T>& obj) {
        // V8 renamed PersistentBase::Empty() to IndirectHandleBase::Clear() mid-v8-11.x; v8-handle-base.h exists
        // only in the new API
#if defined(__has_include) && __has_include(<v8-handle-base.h>)
        obj.Clear();
#else
        obj.Empty();
#endif
    }

    //! Raises the exception for a call into V8 in a child process created with fork()
    DLLLOCAL static void raiseForkedChildError(ExceptionSink* xsink) {
        xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "JavaScript code cannot be run in a child process "
            "created with fork(): the V8 and Node.js threads of the parent process do not exist in the child");
    }

protected:
    qore_v8_setup_t setup;
    //! Keeps a turn alive even if Node has unreferenced every socket. Closed before setup is released.
    uv_async_s* loop_wakeup = nullptr;
    //! Accessed under the isolate lock only
    bool ran_loop = false;
    bool running_loop = false;

    //! Gives Node a chance to remove an idle socket whose peer has closed it before it selects a socket again
    DLLLOCAL int drainIdleSockets(ExceptionSink* xsink);

    v8::Isolate* isolate = nullptr;
    node::Environment* env = nullptr;

    QoreString source;
    QoreString label;

    v8::Global<v8::Object> global;
    v8::Global<v8::Context> ctx;
    //! the program's process.env object; see isRedactedEnv()
    v8::Global<v8::Object> env_object;
    //! the first exception thrown and not caught in a callback of the program's event loop, until the Qore code that runs
    //! the loop gets it (qoretechnologies/qore#7332)
    v8::Global<v8::Value> uncaught_error;
    //! the process object of Node.js, also in a restricted program, whose code gets another one; see spinEventLoop()
    v8::Global<v8::Object> node_process;

    //! A rejection that nothing handled: copied data only, no handle to a value of the program
    struct Rejection {
        //! one of the names of the built-in error classes, or "other"
        const char* error_class = "other";
        std::string text;
        bool truncated = false;
        bool handled_later = false;
        bool at_start = false;
        int64 us = 0;
        uint64_t id = 0;
    };

    //! The promise of a kept rejection, to see if it is handled later; the handle is weak
    /** Used only with the isolate lock held; there are never more handles than kept rejections can be
    */
    struct RejectionPromise {
        v8::Global<v8::Promise> promise;
        uint64_t id = 0;
    };

    //! protects the kept rejections: they are read while the program's code can run
    mutable std::mutex rejections_m;
    Rejection rejections[MaxRejections];
    unsigned rejections_kept = 0;
    RejectionPromise rejection_promises[MaxRejections];
    uint64_t last_rejection_id = 0;
    std::atomic<int64> rejection_count = 0;
    std::atomic<int64> rejection_start_count = 0;
    //! true until endRejectionStart() is called; used only with the isolate lock held
    bool rejections_start = true;
    //! the number of JavaScript exceptions being converted to Qore values (all in the thread holding the isolate)
    mutable int exception_conversions = 0;
    //! the memory that the data of one conversion can use, in bytes, or 0 for no limit
    std::atomic<int64> conversion_limit{0};
    //! the helpers of the current conversion, and the size of its data; used with the isolate held
    int conversion_depth = 0;
    int64 conversion_size = 0;

    //! Terminates the program and raises an exception: the data of a conversion is over the limit; returns false
    DLLLOCAL bool raiseConversionLimit(ExceptionSink* xsink);

    //! The objects of one listing of names
    struct NameCount {
        //! the steps from object to object: an object that is reached again counts again
        int objects = 0;
        //! the elements of the objects, each of which has a name
        int64 elements = 0;
        //! true if one of the objects is a Proxy
        bool proxy = false;
    };

    //! Counts an object whose names are listed, and the targets that it has as a Proxy, with their elements
    /** Runs no code of the program

        @param xsink for the exception
        @param obj the object; on return the object itself, or the target of the last Proxy if it is a Proxy; empty if
        the Proxy is revoked
        @param count the objects counted so far

        @return false if the names are over the limit or the program is terminated; \a xsink has the exception
    */
    DLLLOCAL bool checkConversionObject(ExceptionSink* xsink, v8::Local<v8::Object>& obj, NameCount& count);

    QoreObject* self = nullptr;
    QoreProgram* qpgm = getProgram();
    QoreReferenceCounter weakRefs;
    QoreThreadLock m;
    //! leaf lock protecting the Qore values and tables read by getValuesForCheck() (self, save_ref_callback,
    //! restricted_bridge, restricted_body_account, objectRefs, ownedFunctionDataRefs, to_destroy); never held across
    //! Qore code, deref(), or the V8 isolate lock (qore#9853)
    mutable std::mutex values_m;

    // call reference for saving Qore references
    mutable ReferenceHolder<ResolvedCallReferenceNode> save_ref_callback;

    //! Cache of V8 FunctionTemplates for Qore classes (for class wrapping)
    std::map<const QoreClass*, v8::Global<v8::FunctionTemplate>> classTemplateCache;

    //! Tracked namespace data objects for deterministic cleanup
    std::set<QoreV8NamespaceData*> nsDataRefs;
    //! Tracked object references (QoreObject wrappers) for deterministic cleanup
    std::set<QoreV8ObjectRef*> objectRefs;
    //! Tracked data of the JavaScript functions made from Qore code, which the functions own
    std::set<QoreV8OwnedFunctionData*> ownedFunctionDataRefs;
    //! Tracked class callback data for cleanup
    std::vector<QoreV8ClassData*> classDataRefs;
    //! Tracked method callback data for cleanup
    std::vector<QoreV8MethodData*> methodDataRefs;
    //! Tracked function callback data for cleanup
    std::vector<QoreV8FunctionData*> funcDataRefs;
    //! Tracked member handler data for cleanup
    std::vector<QoreV8MemberHandlerData*> memberHandlerDataRefs;

    unsigned opcount = 0;
    //! the handles of objects destroyed while another thread ran code of the isolate, which a thread that holds the
    //! isolate lock resets; protected by \c m (qoretechnologies/qore#7963)
    std::list<v8::Global<v8::Value>> pending_resets;
    //! True while a thread that runs no code of the isolate resets pending handles; protected by \c m
    bool resetting = false;
    //! Signaled when \c resetting becomes false
    QoreCondition resets_done;
    //! The number of threads that wait for \c resetting to become false; protected by \c m
    unsigned reset_waiters = 0;
    bool to_destroy = false;
    //! The state of the destruction of the program's V8 resources (see deleteIntern()); protected by \c m
    enum class DestroyState {
        NONE,
        DESTROYING,
        DONE,
    } destroy_state = DestroyState::NONE;
    //! The thread that destroys the program's V8 resources while \c destroy_state is DESTROYING; protected by \c m
    int destroy_tid = 0;
    //! Signaled when the destruction of the program's V8 resources is done
    QoreCondition destroy_done;
    bool valid = true;
    bool heap_limit = false;
    bool fatal_error = false;
    bool transpile_ts = false;

    //! true for a restricted program (qoretechnologies/qore#6845)
    bool restricted = false;
    //! the directories whose files a restricted program may load
    std::vector<std::string> restricted_roots;
    //! the host bridge of a restricted program's network requests (referenced), or nullptr
    ResolvedCallReferenceNode* restricted_bridge = nullptr;
    //! the host's account of the request bodies that a restricted program holds (referenced), or nullptr
    ResolvedCallReferenceNode* restricted_body_account = nullptr;
    //! the greatest length of the text of a request that a restricted program gives its bridge, or 0
    int64 restricted_max_request_size = 0;
    //! the greatest size of the body of a request that a restricted program gives its bridge as bytes, or 0
    int64 restricted_max_body_size = 0;
    //! set when the program's code is terminated, from another thread (qoretechnologies/qore#6845)
    std::atomic<bool> terminated{false};
    //! guards the gate of the program's entries (see enterGate()); a leaf lock: no other lock is taken while it is
    //! held, and no Qore code is run
    QoreThreadLock gate_m;
    //! A thread that waits for the gate: on the thread's stack, so that the wait needs no memory
    struct GateWaiter {
        //! the waiting thread
        std::thread::id id;
        //! signaled when the gate is handed to the thread, and when the program is terminated
        QoreCondition cond;
        GateWaiter* prev = nullptr;
        GateWaiter* next = nullptr;
    };
    //! the thread that owns the gate, or no thread
    std::thread::id gate_owner;
    //! the number of the owner's entries
    unsigned gate_depth = 0;
    //! the threads that wait for the gate, in the order in which they came
    GateWaiter* gate_head = nullptr;
    GateWaiter* gate_tail = nullptr;

    //! Hands the gate to the first waiting thread, if any, and wakes only that one; gate_m is held
    DLLLOCAL void handOnGateLocked();

    //! Gives up the wait of a thread for the gate, also if it was handed to it meanwhile; gate_m is held
    DLLLOCAL void leaveGateQueueLocked(GateWaiter& w);

    //! Removes a waiter from the queue; gate_m is held
    DLLLOCAL void unlinkGateWaiterLocked(GateWaiter& w);

    //! Leaves the gate and then ends the use of the program, at the end of a run of the event loop
    /** Made after enterGate() has succeeded; destroyed after the isolate lock is released
    */
    class QoreV8SpinExit {
    public:
        DLLLOCAL QoreV8SpinExit(QoreV8Program* pgm, ExceptionSink* xsink) : pgm(pgm), xsink(xsink) {
        }

        DLLLOCAL ~QoreV8SpinExit() {
            pgm->leaveGate();
            pgm->decrementOpcount(xsink);
        }

        QoreV8SpinExit(const QoreV8SpinExit&) = delete;
        QoreV8SpinExit& operator=(const QoreV8SpinExit&) = delete;

    private:
        QoreV8Program* pgm;
        ExceptionSink* xsink;
    };
    //! the end mark of the program: no foreground task of its isolate is run once it is set (see QoreV8Platform)
    std::shared_ptr<QoreV8EndMark> end_mark;
    //! set when the platform's tasks are drained at the end of the program; guarded by the isolate's lock
    bool tasks_drained = false;
    //! guards the environment pointer between terminate(), which another thread calls, and deleteIntern(), which
    //! clears it before the environment is stopped and freed (qoretechnologies/qore#7284)
    std::mutex env_lock;
    //! set when a heap check found the cap exceeded
    std::atomic<bool> over_heap{false};
    std::atomic<int64> over_heap_size{0};
    //! the heap cap of the pending heap check, in bytes
    std::atomic<int64> heap_check_cap{0};
    //! the number of heap check requests: a check that finds it changed since it read the cap reads it again
    std::atomic<uint64_t> heap_check_seq{0};
    //! set from a request until a check has answered it: requests made meanwhile are merged into it
    //! (qoretechnologies/qore#9288)
    std::atomic<bool> heap_check_pending{false};
    //! protects the scheduling state of heap check interrupts below (qoretechnologies/qore#9288)
    std::mutex heap_check_sched_lock;
    //! how often the thread that holds the isolate lock entered the heap check scope
    int heap_check_depth = 0;
    //! set while an interrupt requested for a heap check in the current hold of the lock has not run: V8 runs its
    //! callback, with every other queued callback, when the code reaches an interrupt point, but a top-level
    //! v8::Locker discards the interrupt flag of the thread when it releases the lock, and the callback stays queued
    bool heap_check_armed = false;
    //! set while the thread that holds the lock leaves its outermost heap check scope: a request made then arms no
    //! interrupt and is made by the next thread that enters
    bool heap_check_closing = false;
    //! set while the thread that entered the outermost heap check scope runs the recovery of a failed drain: a
    //! request made then arms no interrupt; its check is made when the recovery ends
    bool heap_check_recovering = false;
    //! the callbacks queued by a hold of the lock that ended without running them (a drain that failed); a recovery at
    //! the next entry runs them, or the program is terminated: never more than 1
    int heap_check_stranded = 0;
#ifdef DEBUG
    //! the number of the next drains that fail without calling the function; see dbgFailHeapCheckDrains()
    int heap_check_fail_drains = 0;
#endif
    //! set when a recovery failed: the program was terminated because its heap checks cannot be run
    std::atomic<bool> heap_check_failed{false};
    //! a function that does nothing, which a thread calls before it releases the lock to run an armed interrupt
    v8::Global<v8::Function> heap_check_drain;
    //! the interrupts requested for heap checks and their callbacks that ran
    int64 heap_check_enqueued = 0;
    int64 heap_check_invoked = 0;
    //! the heap checks made
    std::atomic<int64> heap_check_count{0};

    static QoreThreadLock global_lock;
    typedef std::set<QoreV8Program*> pset_t;
    static pset_t pset;

    static QoreString scont;

    //! protected constructor
    DLLLOCAL QoreV8Program();

    //! Creates the program's environment and runs its code; not AbstractQoreProgramExternalDataEx::init()
    DLLLOCAL int initProgram(ExceptionSink* xsink);

    //! Passes the source and its label to the bootstrap code in the program's own context
    /** Must be called with the program's context entered; the bootstrap code removes the data before it runs any
        other code

        @return 0 for OK, -1 if an exception was raised
    */
    DLLLOCAL int setBootstrapData(ExceptionSink* xsink, const v8::TryCatch& tryCatch);

    //! Adds the data of a restricted program to its bootstrap data: its roots and its host bridge (qore#6845)
    DLLLOCAL int setRestrictedBootstrapData(ExceptionSink* xsink, v8::Local<v8::Context> context,
        v8::Local<v8::Object> data);

    //! Destroys the program's V8 resources unless JavaScript code of the program runs in another thread
    /** @return false if the destruction was deferred, as a thread runs code of the program; true if the program's
        resources are destroyed, by this thread or by another one that this thread waited for

        @param xsink for exceptions that the release of the program's Qore values raises
        @param wait_done if true (only shutdown()), a thread that finds another one destroying the program waits until
        it is done; otherwise it returns at once, as it needs nothing from the destruction and can hold what the
        destroying thread needs

        Exactly one thread destroys the program; it holds a reference of its own until it is done, and the Qore values
        that the program releases (which can run Qore code) are released after the destruction is marked as done.
        While the module shuts down, the thread that destroys the program also frees its environment
    */
    DLLLOCAL bool deleteIntern(ExceptionSink* xsink, bool wait_done = false);

    //! Frees the program's environment once its resources are destroyed, while the module shuts down
    DLLLOCAL void freeEnvironmentForShutdown();

    //! Ends the code of a program that still runs after terminate(); an interrupt callback of V8
    DLLLOCAL static void terminateAgain(v8::Isolate* isolate, void* data);

    //! True once the module shuts down, when the thread that destroys a program also frees its environment
    DLLLOCAL static std::atomic<bool> shutting_down;

    //! Releases the Qore references of the program in a child process created with fork()
    /** V8 and Node.js are not accessed, and no lock is acquired; see qore_v8_forked_child()
    */
    DLLLOCAL void deleteInForkedChild(ExceptionSink* xsink);

    //! Abandons the node environment, the isolate and the persistent handles of the program in a forked child
    /** They are never destroyed in the child; destroying them waits for platform threads that do not exist in the
        child and runs the event loop, whose descriptors refer to the event loop of the parent on Linux
    */
    DLLLOCAL void abandonInForkedChild();

    //! Releases the data of the JavaScript functions made from Qore code for their functions
    DLLLOCAL void releaseOwnedFunctionData();

    //! Resets the program's handles and frees the data of its callbacks; called with the isolate lock held
    /** @param qobjs the Qore objects wrapped by JavaScript, which the caller releases after the isolate lock
    */
    DLLLOCAL void deleteHandles(std::vector<QoreObject*>& qobjs);

    //! Waits for all pending platform tasks to complete before the isolate is unregistered from the platform
    /** Must be called after node::Stop() and while the node environment is still alive
    */
    DLLLOCAL void drainPlatformTasks();

public:
    //! Sets the limit of JavaScript on the stack of the current thread; called with the isolate lock held
    /** The limit lies QORE_V8_STACK_MARGIN bytes above the end of the stack that Qore allows the thread, so that
        JavaScript code that recurses too deeply gets a RangeError at the real end of the thread's stack, with room
        left for the error's handling, instead of at a fixed distance from the start of the stack
    */
    DLLLOCAL void setStackLimit() {
        setStackLimit(isolate);
    }

    //! Sets the stack limit of the given isolate for the current thread, which holds the isolate's lock
    DLLLOCAL static void setStackLimit(v8::Isolate* isolate);

protected:

    DLLLOCAL int saveQoreReferenceDefault(const QoreValue& rv, ExceptionSink& xsink);

    //! Removes the dereferencers of values that are not needed anymore from a list of saved values, keeping the order
    /** The list is not shared; the removed dereferencers are released in \a xsink (qoretechnologies/qore#10405)

        @return the list, or a new list without them
    */
    DLLLOCAL static QoreListNode* pruneSavedValues(QoreListNode* list, ExceptionSink& xsink);

    DLLLOCAL static void escapeSingle(QoreString& str);

    DLLLOCAL static size_t heapLimitCallback(void* ptr, size_t current_heap_limit,
            size_t initial_heap_limit);

    //! Checks if the program is valid for spin operations; raises exception and returns -1 on error
    DLLLOCAL int checkSpinValid(ExceptionSink* xsink);

    //! Decrements opcount and triggers deferred destruction if needed
    DLLLOCAL void decrementOpcount(ExceptionSink* xsink);

    DLLLOCAL static void fatalErrorCallback(const char* location, const char* message);
    DLLLOCAL static void oomErrorCallback(const char* location, const v8::OOMDetails& details);
    DLLLOCAL static bool shouldAbortOnUncaughtException(v8::Isolate* isolate);
};

class QoreV8CallStack : public QoreCallStack {
public:
    DLLLOCAL QoreV8CallStack(QoreV8Program& pgm, ExceptionSink* pxsink, const v8::TryCatch& tryCatch,
            v8::Local<v8::Context> context, v8::Local<v8::Message> msg,
            QoreExternalProgramLocationWrapper& loc, std::string& code_line);
};

class QoreV8ProgramData : public AbstractPrivateData, public QoreV8Program {
public:
    DLLLOCAL QoreV8ProgramData(const QoreString& source_code, const QoreString& source_label, ExceptionSink* xsink)
            : QoreV8Program(source_code, source_label, xsink) {
        //printd(5, "QoreV8ProgramData::QoreV8ProgramData() this: %p\n", this);
    }

    DLLLOCAL QoreV8ProgramData(const QoreString& source_code, const QoreString& source_label,
            bool transpile_ts, ExceptionSink* xsink)
            : QoreV8Program(source_code, source_label, transpile_ts, xsink) {
    }

    DLLLOCAL QoreV8ProgramData(const QoreString& source_code, const QoreString& source_label,
            const QoreHashNode& opts, ExceptionSink* xsink)
            : QoreV8Program(source_code, source_label, opts, xsink) {
    }

    DLLLOCAL QoreV8ProgramData(ExceptionSink* xsink, const QoreV8ProgramData& old, QoreObject* self)
            : QoreV8Program(xsink, old, self) {
        //printd(5, "QoreV8ProgramData::QoreV8ProgramData() this: %p\n", this);
    }

    DLLLOCAL virtual void deref(ExceptionSink* xsink) {
        if (ROdereference()) {
            // ensure V8 resources are cleaned up even if destructor() was not called
            // (e.g., when the constructor fails and the object is destroyed via deref)
            deleteIntern(xsink);
            weakDeref();
        }
    }

    DLLLOCAL virtual void deref() {
        if (ROdereference()) {
            ExceptionSink xsink;
            deleteIntern(&xsink);
            weakDeref();
        }
    }

private:
    DLLLOCAL virtual ~QoreV8ProgramData() {
    }
};

#ifdef QORE_HAVE_PRIVATE_DATA_VALUE_CHECK
//! Private-data visitor for JavaScriptProgram and TypeScriptProgram (qore#9853)
DLLLOCAL QoreListNode* qore_v8_program_check_values(AbstractPrivateData* pd);
#endif

//! Enters the heap check scope of a program for a thread that holds its isolate lock and has entered the isolate
#ifdef DEBUG
//! Sets the code that a heap check of requestHeapCheck() calls with its cap after it read the cap; debug builds only
DLLLOCAL void qore_v8_dbg_set_heap_check_hook(const ResolvedCallReferenceNode* hook, ExceptionSink* xsink);

//! Sets the code that a thread calls after it is counted as a user of a program and before it takes the isolate lock
/** Debug builds only, for tests; the hook must not call fork()
*/
DLLLOCAL void qore_v8_dbg_set_entry_hook(const ResolvedCallReferenceNode* hook, ExceptionSink* xsink);

//! Calls the hook of qore_v8_dbg_set_entry_hook(), if any
DLLLOCAL void qore_v8_dbg_entry();

//! Sets the code that a thread calls when it starts to wait for the gate of a program (see QoreV8Program::enterGate())
/** Debug builds only, for tests: the thread is in the queue of the gate, and holds no lock of the program; the hook
    must not use a JavaScript program or call fork()
*/
DLLLOCAL void qore_v8_dbg_set_gate_wait_hook(const ResolvedCallReferenceNode* hook, ExceptionSink* xsink);

//! Calls the hook of qore_v8_dbg_set_gate_wait_hook(), if any
DLLLOCAL void qore_v8_dbg_gate_wait();

//! Makes an unused object in V8's heap for C++ objects that tells when it is finalized; debug builds only, for tests
/** @param isolate the isolate of a program, with its lock held; the process has one such object at a time
    @param in_cleanup the object stays used until Node.js cleans up the environment, where a garbage collection finds
    that it is unused
*/
DLLLOCAL void qore_v8_dbg_cleanup_probe(v8::Isolate* isolate, bool in_cleanup);

//! Returns the state of the object of qore_v8_dbg_cleanup_probe(); no other thread may end the program meanwhile
/** @return "used" or "used, exit functions called" (by Node.js, although the environment is not being freed; only
    recorded with in_cleanup), "unused" (found by a garbage collection, but not finalized), "finalized", "finalized
    late" (not by the clean-up directly before the environment is freed), "not finalized" (although that clean-up has
    ended) or "not found" (no garbage collection found that it is unused while Node.js cleaned up the environment)
*/
DLLLOCAL const char* qore_v8_dbg_cleanup_probe_state();
#endif

class QoreV8HeapCheckScope {
public:
    DLLLOCAL QoreV8HeapCheckScope(QoreV8Program* pgm) : pgm(pgm), ok(pgm->enterHeapCheckScope()) {
    }

    //! Returns false if the heap checks of the program cannot be run; the caller raises the error and runs no code
    DLLLOCAL operator bool() const {
        return ok;
    }

    DLLLOCAL ~QoreV8HeapCheckScope() {
        pgm->leaveHeapCheckScope();
    }

private:
    QoreV8Program* pgm;
    bool ok;
};

class QoreV8ProgramHelper {
public:
    DLLLOCAL QoreV8ProgramHelper(ExceptionSink* xsink, QoreV8Program* pgm, bool silent = false) {
        // no JavaScript code can be run in a child process created with fork(); the program lock is not acquired
        // either, as a thread that does not exist in the child could have held it when the process was copied
        if (qore_v8_forked_child()) {
            if (!silent) {
                QoreV8Program::raiseForkedChildError(xsink);
            }
            return;
        }
        // a thread whose stack is nearly used up does not enter V8 (see qore_v8_check_stack())
        if (qore_v8_check_stack(silent ? nullptr : xsink)) {
            return;
        }
        // Acquire the mutex FIRST to check validity and increment opcount atomically.
        // This prevents deleteIntern() from destroying the isolate between our validity
        // check and V8 object creation (race condition that caused intermittent SIGSEGV
        // in CI when loading many TypeScript data providers concurrently).
        {
            AutoLocker al(pgm->m);
            // a thread that runs no code of the isolate and resets pending handles is not made to wait for this
            // thread's call (qoretechnologies/qore#7963)
            pgm->waitForResetsLocked();
            if (!pgm->isolate) {
                if (!silent) {
                    xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR",
                        "The JavaScript program was not properly initialized");
                }
                return;
            }
            if (!pgm->valid) {
                if (!silent) {
                    xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR",
                        "The given JavaScriptProgram has been destroyed "
                        "and can no longer be accessed");
                }
                return;
            }
            if (pgm->terminated.load()) {
                if (!silent) {
                    xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "The JavaScriptProgram was terminated and can "
                        "no longer be used");
                }
                return;
            }
            if (pgm->fatal_error) {
                if (!silent) {
                    xsink->raiseException("JAVASCRIPT-FATAL-ERROR",
                        "The given JavaScriptProgram has encountered a fatal V8 error "
                        "and can no longer be accessed");
                }
                return;
            }
            if (pgm->heap_limit) {
                if (!silent) {
                    xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR",
                        "The given JavaScriptProgram has exceeded its heap "
                        "memory limit and can no longer be accessed");
                }
                return;
            }
            if (pgm->to_destroy) {
                if (!silent) {
                    xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR",
                        "The given JavaScriptProgram has been marked for "
                        "destruction and can no longer be accessed");
                }
                return;
            }
            // Increment opcount while holding the lock; this prevents deleteIntern()
            // from proceeding with destruction while we create V8 objects below.
            // Set this->pgm and this->xsink immediately so that the destructor will
            // decrement opcount even if V8 object creation below throws.
            ++pgm->opcount;
            this->pgm = pgm;
            this->xsink = xsink;
        }

#ifdef DEBUG
        qore_v8_dbg_entry();
#endif

        // a thread waits here while another thread uses the program, until it is cancelled or interrupted, the program
        // is terminated or the thread's JavaScriptEntryLimit ends, but not without an end (qoretechnologies/qore#10082)
        if (pgm->enterGate(silent ? nullptr : xsink)) {
            return;
        }
        gate_entered = true;

        // Now opcount > 0, so deleteIntern() will defer destruction — safe to create
        // V8 objects without the Qore mutex (V8 Locker provides its own synchronization)
        locker.emplace(pgm->isolate);
        // the limit of this thread is set before V8 is used in any way
        pgm->setStackLimit();
        // the handles of the objects destroyed while another thread held the lock (qoretechnologies/qore#7963)
        pgm->resetPendingHandles();
        isolate_scope.emplace(pgm->isolate);
        handle_scope.emplace(pgm->isolate);
        // a heap check requested while no thread held the lock is made now (qoretechnologies/qore#9288); the scope is
        // left by the destructor in either case
        heap_check_scope = true;
        if (!pgm->enterHeapCheckScope()) {
            if (!silent) {
                QoreV8Program::raiseHeapCheckFailedError(xsink);
            }
            return;
        }
        tryCatch.emplace(pgm->isolate);

        {
            AutoLocker al(pgm->m);
            // the program can have ended while this thread waited for the isolate lock
            if (pgm->checkUsableLocked(silent ? nullptr : xsink)) {
                return;
            }
            if (pgm->ctx.IsEmpty()) {
                if (!silent) {
                    xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR",
                        "The JavaScript program context is not available");
                }
                return;
            }
            context = pgm->ctx.Get(pgm->isolate);
            context_scope.emplace(context);
            initialized = true;
        }
    }

    DLLLOCAL ~QoreV8ProgramHelper() {
        if (pgm) {
            if (qore_v8_forked_child()) {
                // the helper was created before the process was forked, by the thread that called fork() from
                // Qore code called by JavaScript; the program lock is not acquired in the child
                bool destroy = !--pgm->opcount && pgm->to_destroy;
                if (destroy) {
                    pgm->destructor(xsink);
                }
                return;
            }
            if (locker) {
                // the handles of the objects destroyed while this thread held the lock (qoretechnologies/qore#7963)
                pgm->resetPendingHandles();
            }
            // the scopes and the isolate lock are released before opcount is decremented, so that no thread that
            // finds opcount 0 waits for the lock that this thread still holds, and before the deferred destruction
            context_scope.reset();
            tryCatch.reset();
            if (heap_check_scope) {
                pgm->leaveHeapCheckScope();
            }
            handle_scope.reset();
            isolate_scope.reset();
            locker.reset();
            // after the isolate lock: the next owner takes it at once
            if (gate_entered) {
                pgm->leaveGate();
            }
            pgm->decrementOpcount(xsink);
        }
    }

    //! Checks if a JavaScript exception has been thrown and throws the corresponding Qore exception
    DLLLOCAL int checkException() const {
        assert(tryCatch);
        return pgm->checkException(xsink, *tryCatch);
    }

    DLLLOCAL operator bool() const {
        return initialized;
    }

    DLLLOCAL QoreV8Program* getProgram() {
        return pgm;
    }

    DLLLOCAL v8::Local<v8::Context> getContext() {
        return context;
    }

    DLLLOCAL v8::Isolate* getIsolate() {
        return pgm ? pgm->isolate : nullptr;
    }

    DLLLOCAL ExceptionSink* getExceptionSink() {
        return xsink;
    }

    DLLLOCAL const v8::TryCatch& getTryCatch() const {
        assert(tryCatch);
        return *tryCatch;
    }

private:
    QoreV8Program* pgm = nullptr;
    ExceptionSink* xsink = nullptr;
    bool initialized = false;
    //! set when the helper entered the heap check scope of the program
    bool heap_check_scope = false;
    //! set when the helper owns the gate of the program's entries (see QoreV8Program::enterGate())
    bool gate_entered = false;

    std::optional<v8::Locker> locker;
    std::optional<v8::Isolate::Scope> isolate_scope;
    std::optional<v8::HandleScope> handle_scope;
    std::optional<v8::TryCatch> tryCatch;
    v8::Local<v8::Context> context;
    std::optional<v8::Context::Scope> context_scope;
};

class QoreV8Dereferencer;

class QoreV8Dereferencable {
public:
    DLLLOCAL virtual ~QoreV8Dereferencable() {
    }

    virtual void destroy() = 0;

    //! Returns true if the value is not needed anymore, so that its dereferencer can be dropped before the thread data
    //! that holds it is released (qoretechnologies/qore#10405)
    /** Called in the thread that holds the dereferencer, before destroy()
    */
    DLLLOCAL virtual bool isReleased() const {
        return false;
    }

    DLLLOCAL void setDereferencer(QoreV8Dereferencer* d) {
        assert(!this->d);
        this->d = d;
    }

protected:
    QoreV8Dereferencer* d = nullptr;
};

// use a simple value to dereference objects
class QoreV8Dereferencer : public BinaryNode {
public:
    DLLLOCAL QoreV8Dereferencer(QoreV8Dereferencable* i) : i(i) {
        i->setDereferencer(this);
    }

    DLLLOCAL virtual ~QoreV8Dereferencer() {
        if (i) {
            i->destroy();
            i = nullptr;
        }
    }

    DLLLOCAL void remove() {
        i = nullptr;
    }

    //! Returns true if the value is not needed anymore; see QoreV8Dereferencable::isReleased()
    DLLLOCAL bool isReleased() const {
        return !i || i->isReleased();
    }

    DLLLOCAL bool derefImpl(ExceptionSink* xsink) {
        if (i) {
            i->destroy();
            i = nullptr;
        }
        return true;
    }

    DLLLOCAL virtual int parseInit(QoreValue& val, QoreParseContext& parse_context) {
        assert(false);
        return 0;
    }

private:
    QoreV8Dereferencable* i;
};

//! Ends the JavaScript code that called Qore code if the program was terminated meanwhile
/** A termination ends the JavaScript code that it hits.  If that code was run by Qore code that JavaScript called (a
    getter of an argument that is converted, a call, a wait), V8 has done with the termination when the inner code has
    ended, and the outer code, or the next queued promise job, would run on; the termination is requested again here.

    Created on the stack in each callback that V8 calls and that can run JavaScript, before the values of the callback,
    so that it is destroyed after them.  The program is in use by the calling thread until the outermost entry into it has
    ended, so it exists here even if the callback released its last reference (see QoreV8Program::decrementOpcount()).
    A program that was terminated is never used again, and it has an isolate of its own, so that a termination that is
    still pending when all code has ended can hit no other code.
*/
class QoreV8CallbackTermination {
public:
    DLLLOCAL QoreV8CallbackTermination(v8::Isolate* isolate, QoreV8Program* pgm) : isolate(isolate), pgm(pgm) {
        assert(pgm);
    }

    DLLLOCAL ~QoreV8CallbackTermination() {
        // a forked child takes no lock of V8 that another thread of the parent could have held (see terminate())
        if (pgm->isTerminated() && !qore_v8_forked_child()) {
            isolate->TerminateExecution();
        }
    }

    QoreV8CallbackTermination(const QoreV8CallbackTermination&) = delete;
    QoreV8CallbackTermination& operator=(const QoreV8CallbackTermination&) = delete;

private:
    v8::Isolate* isolate;
    QoreV8Program* pgm;
};

//! Returns the length of a string in UTF-8 in bytes
static inline int64 qore_v8_utf8_length(v8::Isolate* isolate, v8::Local<v8::String> str) {
#if V8_MAJOR_VERSION > 13 || (V8_MAJOR_VERSION == 13 && V8_MINOR_VERSION >= 6)
    return static_cast<int64>(str->Utf8LengthV2(isolate));
#else
    return str->Utf8Length(isolate);
#endif
}

//! Returns the prototype of an object, or null; runs no code of the program
static inline v8::Local<v8::Value> qore_v8_get_prototype(v8::Local<v8::Object> obj) {
#if V8_MAJOR_VERSION > 13 || (V8_MAJOR_VERSION == 13 && V8_MINOR_VERSION >= 6)
    return obj->GetPrototypeV2();
#else
    return obj->GetPrototype();
#endif
}

//! Returns the memory that data uses in %Qore, counted as the conversions of restricted programs count it
DLLLOCAL int64 qore_v8_data_size(const QoreValue v, ExceptionSink* xsink);

#endif