/* -*- mode: c++; indent-tabs-mode: nil -*- */
/*
    QoreV8Object.h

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

#ifndef _QORE_CLASS_V8PROMISE

#define _QORE_CLASS_V8PROMISE

#include "QoreV8Object.h"

class QoreV8Promise : public QoreV8Object {
public:
    DLLLOCAL QoreV8Promise(ExceptionSink* xsink, QoreV8Program* pgm, v8::Local<v8::Promise> obj);

    DLLLOCAL virtual ~QoreV8Promise() {
    }

    DLLLOCAL v8::Local<v8::Promise> get() const;

    DLLLOCAL int wait(QoreV8ProgramHelper& v8h);

    DLLLOCAL v8::MaybeLocal<v8::Promise> then(QoreV8ProgramHelper& v8h, ReferenceHolder<QoreListNode>& cbh,
            const ResolvedCallReferenceNode* code, const ResolvedCallReferenceNode* rejected);
    DLLLOCAL v8::MaybeLocal<v8::Promise> doCatch(QoreV8ProgramHelper& v8h, ReferenceHolder<QoreListNode>& cbh,
            const ResolvedCallReferenceNode* code);

    DLLLOCAL bool hasHandler(QoreV8ProgramHelper& v8h) const;

    DLLLOCAL v8::Promise::PromiseState getState(QoreV8ProgramHelper& v8h);

    DLLLOCAL QoreValue getResult(QoreV8ProgramHelper& v8h);

protected:
    DLLLOCAL v8::MaybeLocal<v8::Function> getPromiseFunction(QoreV8ProgramHelper& v8h,
            ReferenceHolder<QoreListNode>& cbh,
            void (*call_wrapper)(const v8::FunctionCallbackInfo<v8::Value>& info),
            const ResolvedCallReferenceNode* call);
};

class QoreV8PromiseCallbackInfo;

//! The data of a reaction function of a JavaScriptPromise, which the function owns (qoretechnologies/qore#7958)
/** The Qore-side owner is the QoreV8PromiseCallbackInfo object, which the JavaScriptPromise objects hold; the
    function can be called after they are destroyed, when the promise settles
*/
class QoreV8PromiseFunctionData : public QoreV8OwnedFunctionData {
public:
    DLLLOCAL QoreV8PromiseFunctionData(QoreV8Program* pgm, QoreV8PromiseCallbackInfo* info)
            : QoreV8OwnedFunctionData(pgm), info(info) {
    }

    //! The Qore side releases the data; the function then raises CALLBACK-ERROR when called
    /** Can be called in any thread; called before the callback object releases its call reference and promise
    */
    DLLLOCAL void releaseInfo() {
        {
            // the lock is not acquired in a child process created with fork(): a thread that does not exist in the
            // child could have held it when the process was copied
            std::unique_lock<std::mutex> guard(m, std::defer_lock);
            if (!qore_v8_forked_child()) {
                guard.lock();
            }
            info = nullptr;
        }
        releaseOwner();
    }

    //! Returns the callback with a strong reference and the promise, or nullptr if the Qore side has released them
    /** Called with the isolate lock held; the values are taken under the lock, so that the callback object cannot
        release them meanwhile in another thread
    */
    DLLLOCAL ResolvedCallReferenceNode* getCall(v8::Isolate* isolate, v8::Local<v8::Promise>& promise);

    //! Returns a strong reference to the Qore callback for registration checks, or nullptr if released (qore#9853)
    DLLLOCAL ResolvedCallReferenceNode* getCallForCheck() override;

private:
    //! protects info
    std::mutex m;
    //! the Qore-side owner, or nullptr once released
    QoreV8PromiseCallbackInfo* info;
};

class QoreV8PromiseCallbackInfo : public BinaryNode {
public:
    //! the callback, borrowed: the list of the JavaScriptPromise objects that holds this object holds the reference
    /** as a value that Qore's reference accounting sees (this object is opaque to it), so that a callback that closes
        over an owner of the promise makes a cycle that is collected (qoretechnologies/qore#7238); the list releases
        this object before the reference, as it is pushed first (see QoreV8Promise::getPromiseFunction())
    */
    ResolvedCallReferenceNode* ref;
    QoreV8Program* pgm;
    v8::Global<v8::Promise> promise;
    //! the data of the reaction function, which the function owns with this object (qoretechnologies/qore#7958)
    QoreV8PromiseFunctionData* fdata = nullptr;

    DLLLOCAL QoreV8PromiseCallbackInfo(const ResolvedCallReferenceNode* ref, QoreV8Program* pgm,
            v8::Local<v8::Promise> promise) : ref(const_cast<ResolvedCallReferenceNode*>(ref)), pgm(pgm),
            promise(pgm->getIsolate(), promise) {
        // this object can outlive the program (ex: when stored in a JavaScriptPromise object that is destroyed
        // after the program); the weak reference keeps the program data valid until the handle is reset
        pgm->weakRef();
    }

    DLLLOCAL virtual ~QoreV8PromiseCallbackInfo() {
        //printd(5, "QoreV8PromiseCallbackInfo::~QoreV8PromiseCallbackInfo() this: %p ref: %p\n",
        //    this, ref);
        releaseFunctionData();
        ref = nullptr;
        pgm->resetObject(promise);
    }

    DLLLOCAL bool derefImpl(ExceptionSink* xsink) {
        releaseFunctionData();
        ref = nullptr;
        return true;
    }

    //! Releases the Qore side of the reaction function's data, before the call reference and the promise
    DLLLOCAL void releaseFunctionData() {
        if (fdata) {
            fdata->releaseInfo();
            fdata = nullptr;
        }
    }

    DLLLOCAL virtual int parseInit(QoreValue& val, QoreParseContext& parse_context) {
        assert(false);
        return 0;
    }
};

extern QoreClass* QC_JAVASCRIPTPROMISE;

#endif