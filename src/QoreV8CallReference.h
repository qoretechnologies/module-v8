/* -*- mode: c++; indent-tabs-mode: nil -*- */
/*
    QoreV8CallReference.h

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

#ifndef _QORE_QOREV8CALLREFERENCE_H

#define _QORE_QOREV8CALLREFERENCE_H

#include "v8-module.h"

// forward refeferences
class QoreV8Object;

class QoreV8CallReference : public ResolvedCallReferenceNode {
public:
    DLLLOCAL QoreV8CallReference(const QoreV8Object* callable, v8::Local<v8::Value> parent);

    DLLLOCAL ~QoreV8CallReference();

    DLLLOCAL virtual QoreValue execValue(const QoreListNode* args, ExceptionSink* xsink) const override;

    //! Returns the internal function object, if any; can return nullptr
    DLLLOCAL virtual QoreFunction* getFunction() const override {
        return nullptr;
    }

    //! Makes one non-blocking pass of the event loop of the function's program; returns true if it was made
    DLLLOCAL bool spinBeforeCall(ExceptionSink* xsink) const;

    //! Returns the JavaScriptProgram object of the function for value-aware registration checks
    DLLLOCAL QoreListNode* getValuesForCheck() const;

protected:
    QoreV8Object* callable;
    v8::Global<v8::Value> parent;

    DLLLOCAL virtual bool derefImpl(ExceptionSink* xsink) override;
};

#ifdef QORE_HAVE_CALL_REFERENCE_VALUE_CHECK
//! Gives the values of a QoreV8CallReference to value-aware registration checks
DLLLOCAL QoreListNode* qore_v8_call_reference_check_values(const ResolvedCallReferenceNode* ref);
#endif

#endif
