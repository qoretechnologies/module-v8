/* -*- mode: c++; indent-tabs-mode: nil -*- */
/*
    QoreV8Promise.cpp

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

#include "QoreV8Promise.h"
#include "QoreV8Program.h"

#include <uv.h>

#include <memory>
#include <optional>

QoreV8Promise::QoreV8Promise(ExceptionSink* xsink, QoreV8Program* pgm, v8::Local<v8::Promise> obj)
        : QoreV8Object(pgm, obj) {
}

v8::Local<v8::Promise> QoreV8Promise::get() const {
    return v8::Local<v8::Promise>::Cast(obj.Get(pgm->getIsolate()));
}

#ifdef QORE_CANCEL_WAKEUP_NONE
namespace {
// Watch the caller's cancellation descriptor for this wait only. libuv borrows the descriptor, and releases
// the watcher asynchronously. No callback can reach the stack object once uv_poll_stop() has returned.
class PromiseCancellation {
public:
    PromiseCancellation(uv_loop_t* loop, ExceptionSink* xsink) : registration(xsink, operation) {
        if (registration.fd() < 0) {
            return;
        }
        auto h = std::make_unique<uv_poll_t>();
        int rc = uv_poll_init(loop, h.get(), registration.fd());
        if (!rc) {
            watcher = h.release();
            watcher->data = this;
        }
        if (rc) {
            xsink->raiseException("THREAD-ERROR", "Cannot watch promise cancellation: %s", uv_strerror(rc));
        }
    }

    // A queued job between turns can call a host function that waits on this same thread and loop.
    // Only arm the watcher inside a turn so the two waits never watch the same descriptor together.
    int start(ExceptionSink* xsink) {
        if (watcher) {
            int rc = uv_poll_start(watcher, UV_READABLE, [](uv_poll_t* handle, int status, int) {
                static_cast<PromiseCancellation*>(handle->data)->result = status ? status : 1;
            });
            if (rc) {
                xsink->raiseException("THREAD-ERROR", "Cannot start promise cancellation: %s", uv_strerror(rc));
                return -1;
            }
        }
        return 0;
    }

    ~PromiseCancellation() {
        // A forked child must not remove the parent's descriptor from the shared kernel poll set.
        if (watcher && !qore_v8_forked_child()) {
            uv_poll_stop(watcher);
            uv_close(reinterpret_cast<uv_handle_t*>(watcher), [](uv_handle_t* h) {
                delete reinterpret_cast<uv_poll_t*>(h);
            });
        }
    }

    int check(ExceptionSink* xsink) {
        if (watcher) {
            uv_poll_stop(watcher);
        }
        if (result < 0) {
            xsink->raiseException("THREAD-ERROR", "Cannot poll promise cancellation: %s", uv_strerror(result));
            return -1;
        }
        if (result) {
            result = 0;
            return qore_cancel_wakeup_check(xsink, operation);
        }
        return 0;
    }

private:
    static constexpr const char* operation = "waiting for a JavaScript promise";
    QoreCancelWakeupHelper registration;
    uv_poll_t* watcher = nullptr;
    int result = 0;
};
}
#endif

int QoreV8Promise::wait(QoreV8ProgramHelper& v8h) {
    v8::Local<v8::Promise> p = get();
#ifdef QORE_CANCEL_WAKEUP_NONE
    std::optional<PromiseCancellation> cancellation;
#endif
    while (p->State() == v8::Promise::kPending) {
        // the queued jobs and the event loop need more stack than a call (see QORE_V8_LOOP_STACK_MARGIN); checked
        // first, and on each turn
        if (qore_v8_check_stack(v8h.getExceptionSink(), QORE_V8_LOOP_STACK_MARGIN)) {
            return -1;
        }
        // jobs and process.nextTick() callbacks that are queued already run before the loop can block: they make no event
        // that would wake it, for example after a fetch() that the bridge of a restricted program has answered, or an
        // await before a request, so that they would run only after an unrelated event, such as the call's own timer
        if (v8h.getProgram()->runQueuedJobs(v8h.getExceptionSink())) {
            return -1;
        }
        if (p->State() != v8::Promise::kPending) {
            break;
        }
        // A host callback can return a settled result, but libuv forbids entering its loop recursively.
        if (pgm->running_loop) {
            v8h.getExceptionSink()->raiseException("JAVASCRIPT-PROGRAM-ERROR",
                "A host function cannot wait for a pending promise while the same program runs its event loop. "
                "Return the promise to JavaScript and await it there.");
            return -1;
        }
#ifdef QORE_CANCEL_WAKEUP_NONE
        if (!cancellation) {
            cancellation.emplace(pgm->setup->event_loop(), v8h.getExceptionSink());
            if (*v8h.getExceptionSink()) {
                return -1;
            }
        }
        if (cancellation->start(v8h.getExceptionSink())) {
            return -1;
        }
#endif
        // pass wait = true so each iteration blocks until at least one event is processed (UV_RUN_ONCE) and then
        // returns to re-check the Promise state and flush microtasks; this delivers as soon as the Promise settles
        // instead of stalling until the libuv loop goes idle (which over-runs on keep-alive upstreams)
        if (v8h.getProgram()->spinOnce(v8h.getExceptionSink(), true)) {
            return -1;
        }
#ifdef QORE_CANCEL_WAKEUP_NONE
        if (qore_v8_forked_child()) {
            QoreV8Program::raiseForkedChildError(v8h.getExceptionSink());
            return -1;
        }
        if (cancellation->check(v8h.getExceptionSink())) {
            return -1;
        }
#endif
        if (pgm->checkUsable(v8h.getExceptionSink())) {
            return -1;
        }
        // an exception thrown and not caught in a microtask is raised here, not by a later, unrelated spin
        // (qoretechnologies/qore#7332)
        if (v8h.getProgram()->runPromiseJobs(v8h.getExceptionSink())) {
            return -1;
        }
    }
    return 0;
}

QoreValue QoreV8Promise::getResult(QoreV8ProgramHelper& v8h) {
    v8::Local<v8::Promise> p = get();
    ExceptionSink* xsink = v8h.getExceptionSink();
    if (p->State() == v8::Promise::kPending) {
        xsink->raiseException("PROMISE-PENDING", "The Promise has not yet been resolved");
        return QoreValue();
    }
    return v8h.getProgram()->getQoreValue(v8h.getExceptionSink(), p->Result());
}

static void resolve_promise(const v8::FunctionCallbackInfo<v8::Value>& info) {
    //printd(5, "resolve_promise() len: %d\n", info.Length());

    // NOTE: we ignore arguments in info in these callbacks
    v8::Local<v8::Value> v = info.Data();
    assert(v->IsExternal());

    v8::Local<v8::External> ext = v8::Local<v8::External>::Cast(v);
    // valid while the function exists: the function owns it (qoretechnologies/qore#7958)
    QoreV8PromiseFunctionData* fdata = reinterpret_cast<QoreV8PromiseFunctionData*>(ext->Value());
    v8::Isolate* isolate = info.GetIsolate();
    QoreV8CallbackTermination termination(isolate, fdata->pgm);
    ExceptionSink xsink;
    v8::Local<v8::Promise> p;
    ReferenceHolder<ResolvedCallReferenceNode> call(fdata->getCall(isolate, p), &xsink);
    if (!call) {
        xsink.raiseException("CALLBACK-ERROR", "Promise callback has gone out of scope");
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }

    ValueHolder arg(&xsink);

    // resolve Promise

    v8::Local<v8::Value> result = p->Result();
    if (!result.IsEmpty()) {
        //printd(5, "resolve_promise() setting result\n");
        arg = fdata->pgm->getQoreValue(&xsink, p->Result());
    } else if (info.Length()) {
        //printd(5, "resolve_promise() setting info[0]\n");
        arg = fdata->pgm->getQoreValue(&xsink, info[0]);
    }

    if (xsink) {
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }

#if 0
    {
        QoreNodeAsStringHelper str(*arg, FMT_NORMAL, &xsink);
        printd(5, "Promise callback arg: %s\n", str->c_str());
    }
#endif

    ReferenceHolder<QoreListNode> args(new QoreListNode(autoTypeInfo), &xsink);
    args->push(arg.release(), &xsink);

    ValueHolder rv(call->execValue(*args, &xsink), &xsink);
    if (xsink) {
        // raise JS exception
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }
    v8::Local<v8::Value> v8rv = fdata->pgm->getV8Value(*rv, &xsink);
    if (xsink) {
        // raise JS exception
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }
    info.GetReturnValue().Set(v8rv);
}

v8::MaybeLocal<v8::Promise> QoreV8Promise::then(QoreV8ProgramHelper& v8h, ReferenceHolder<QoreListNode>& cbh,
        const ResolvedCallReferenceNode* code, const ResolvedCallReferenceNode* rejected) {
    ExceptionSink* xsink = v8h.getExceptionSink();

    v8::MaybeLocal<v8::Function> func = getPromiseFunction(v8h, cbh, resolve_promise, code);
    if (func.IsEmpty()) {
        assert(*xsink);
        return v8::MaybeLocal<v8::Promise>();
    }

    v8::MaybeLocal<v8::Function> reject_func;
    if (rejected) {
        reject_func = getPromiseFunction(v8h, cbh, resolve_promise, rejected);
        if (reject_func.IsEmpty()) {
            assert(*xsink);
            return v8::MaybeLocal<v8::Promise>();
        }
    }

    v8::EscapableHandleScope handle_scope(v8h.getIsolate());
    v8::Local<v8::Promise> p = get();
    v8::MaybeLocal<v8::Promise> rv = reject_func.IsEmpty()
        ? p->Then(v8h.getContext(), func.ToLocalChecked())
        : p->Then(v8h.getContext(), func.ToLocalChecked(), reject_func.ToLocalChecked());
    if (rv.IsEmpty()) {
        if (!v8h.checkException()) {
            xsink->raiseException("PROMISE-THEN-ERROR", "Unknown error running Promise.then()");
        }
    }
    return handle_scope.EscapeMaybe(rv);
}

v8::MaybeLocal<v8::Promise> QoreV8Promise::doCatch(QoreV8ProgramHelper& v8h, ReferenceHolder<QoreListNode>& cbh,
        const ResolvedCallReferenceNode* code) {
    ExceptionSink* xsink = v8h.getExceptionSink();

    v8::MaybeLocal<v8::Function> func = getPromiseFunction(v8h, cbh, resolve_promise, code);
    if (func.IsEmpty()) {
        assert(*xsink);
        return v8::MaybeLocal<v8::Promise>();
    }

    v8::EscapableHandleScope handle_scope(v8h.getIsolate());
    v8::Local<v8::Promise> p = get();
    v8::MaybeLocal<v8::Promise> rv = p->Catch(v8h.getContext(), func.ToLocalChecked());
    if (rv.IsEmpty()) {
        if (!v8h.checkException()) {
            xsink->raiseException("PROMISE-CATCH-ERROR", "Unknown error running Promise.catch()");
        }
    }
    return handle_scope.EscapeMaybe(rv);
}

bool QoreV8Promise::hasHandler(QoreV8ProgramHelper& v8h) const {
    v8::Isolate* isolate = v8h.getIsolate();
    //v8::Isolate::Scope isolate_scope(isolate);
    v8::EscapableHandleScope handle_scope(isolate);
    return get()->HasHandler();
}

v8::Promise::PromiseState QoreV8Promise::getState(QoreV8ProgramHelper& v8h) {
    v8::Isolate* isolate = v8h.getIsolate();
    //v8::Isolate::Scope isolate_scope(isolate);
    v8::EscapableHandleScope handle_scope(isolate);
    return get()->State();
}

ResolvedCallReferenceNode* QoreV8PromiseFunctionData::getCall(v8::Isolate* isolate,
        v8::Local<v8::Promise>& promise) {
    std::lock_guard<std::mutex> guard(m);
    if (!info || !info->ref) {
        return nullptr;
    }
    // the callback object holds a strong reference to the call until it has released this object
    info->ref->ref();
    promise = info->promise.Get(isolate);
    return info->ref;
}

ResolvedCallReferenceNode* QoreV8PromiseFunctionData::getCallForCheck() {
    std::lock_guard<std::mutex> guard(m);
    if (!info || !info->ref) {
        return nullptr;
    }
    // the callback object holds a strong reference to the call until it has released this object
    return info->ref->refRefSelf();
}

v8::MaybeLocal<v8::Function> QoreV8Promise::getPromiseFunction(QoreV8ProgramHelper& v8h,
        ReferenceHolder<QoreListNode>& cbh,
        void (*call_wrapper)(const v8::FunctionCallbackInfo<v8::Value>& info),
        const ResolvedCallReferenceNode* call) {
    ExceptionSink* xsink = v8h.getExceptionSink();

    v8::Isolate* isolate = v8h.getIsolate();
    v8::Isolate::Scope isolate_scope(isolate);
    v8::EscapableHandleScope handle_scope(isolate);
    const v8::TryCatch tryCatch(isolate);

    std::unique_ptr<QoreV8PromiseCallbackInfo> cbinfo(new QoreV8PromiseCallbackInfo(call, v8h.getProgram(), get()));
    std::unique_ptr<QoreV8PromiseFunctionData> fdata(new QoreV8PromiseFunctionData(v8h.getProgram(),
        cbinfo.get()));
    v8::Local<v8::External> ext = v8::External::New(isolate, (void*)fdata.get());

    v8::Local<v8::Context> context = v8h.getContext();
    v8::MaybeLocal<v8::Function> func = v8::Function::New(context, call_wrapper, ext);
    if (func.IsEmpty()) {
        //printd(5, "call: %p -> func empty\n", call);
        if (!v8h.checkException()) {
            xsink->raiseException("PROMISE-FUNCTION-ERROR", "Unknown error creating async Promise callback function");
        }
        return v8::MaybeLocal<v8::Function>();
    }
    // the function owns its data with the callback object, which the JavaScriptPromise objects hold: the function
    // can be called after they are destroyed (qoretechnologies/qore#7958)
    fdata->setFunction(isolate, func.ToLocalChecked());
    cbinfo->fdata = fdata.release();
    cbh->push(cbinfo.release(), xsink);
    // the callback's reference is also held as a value of the list, which Qore's reference accounting sees: the
    // callback object is opaque to it, so a callback that closes over an owner of the promise would make a cycle
    // that is never collected (qoretechnologies/qore#7238)
    cbh->push(call->refSelf(), xsink);

    //printd(5, "call: %p -> returning JS function object\n", call);
    return v8::MaybeLocal<v8::Function>(handle_scope.Escape(func.ToLocalChecked()));
}
