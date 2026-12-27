/* -*- mode: c++; indent-tabs-mode: nil -*- */
/*
    QoreV8ClassWrapper.h

    Qore Programming Language

    Copyright (C) 2026 Qore Technologies, s.r.o.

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

#ifndef _QORE_V8_CLASS_WRAPPER_H
#define _QORE_V8_CLASS_WRAPPER_H

#include "v8-module.h"

#include <set>
#include <string>
#include <unordered_map>
#include <vector>

// forward declarations
class QoreV8Program;

//! Reference tracking for V8 objects wrapping QoreObjects
struct QoreV8ObjectRef {
    v8::Global<v8::Object> persistent;
    QoreObject* qobj;
    QoreV8Program* pgm;

    DLLLOCAL QoreV8ObjectRef(v8::Isolate* isolate, v8::Local<v8::Object> obj,
            QoreObject* qobj, QoreV8Program* pgm)
        : qobj(qobj), pgm(pgm) {
        persistent.Reset(isolate, obj);
    }
};

//! Wraps a Qore class as a V8 constructor function with prototype methods
class QoreV8ClassWrapper {
public:
    //! Creates a V8 constructor function for the given Qore class
    /** Returns the constructor function (callable with 'new'), or an empty value if it cannot be made; then a Qore
        exception is raised in \a xsink or a JavaScript exception is pending
    */
    DLLLOCAL static v8::Local<v8::Value> create(v8::Isolate* isolate, v8::Local<v8::Context> context,
        QoreV8Program* pgm, const QoreClass& cls, ExceptionSink* xsink);

    //! Wraps an existing QoreObject as a V8 object with the class's methods on its prototype
    DLLLOCAL static v8::Local<v8::Object> wrapExistingObject(v8::Isolate* isolate,
        v8::Local<v8::Context> context, QoreV8Program* pgm, QoreObject* qobj, ExceptionSink* xsink);

private:
    //! Creates or retrieves the FunctionTemplate for a class
    /** The templates of the class and of the first parents that have none yet are made in a loop, the farthest
        ancestor first, so that the stack that is used does not depend on the number of ancestors.  Only a complete
        template is kept, so that a class that was refused is made whole by a later call.

        @return the template, or an empty value if it cannot be made: \c STACK-LIMIT-EXCEEDED is raised if the stack of
        the thread is nearly used up; if no Qore exception is raised, a JavaScript exception is pending
    */
    static v8::Local<v8::FunctionTemplate> getOrCreateTemplate(v8::Isolate* isolate,
        v8::Local<v8::Context> context, QoreV8Program* pgm, const QoreClass& cls, ExceptionSink* xsink);

    //! Creates and keeps the FunctionTemplate for a class
    /** @param parent_tmpl the template of the first accessible parent, or an empty value if there is none

        @return as getOrCreateTemplate()
    */
    static v8::Local<v8::FunctionTemplate> createTemplate(v8::Isolate* isolate, v8::Local<v8::Context> context,
        QoreV8Program* pgm, const QoreClass& cls, v8::Local<v8::FunctionTemplate> parent_tmpl, ExceptionSink* xsink);

    //! Constructor callback - called when JS does "new ClassName(...)"
    static void constructor_callback(const v8::FunctionCallbackInfo<v8::Value>& info);

    //! Normal (instance) method callback
    static void method_callback(const v8::FunctionCallbackInfo<v8::Value>& info);

    //! Static method callback
    static void static_method_callback(const v8::FunctionCallbackInfo<v8::Value>& info);

    //! Adds the methods, static methods, and constants of an ancestor of a class
    /** @return 0 if OK, -1 if \c STACK-LIMIT-EXCEEDED was raised
    */
    static int addAncestorMethods(v8::Isolate* isolate, QoreV8Program* pgm, v8::Local<v8::FunctionTemplate> tmpl,
        const QoreClass& cls, std::set<std::string>& instance_methods, std::set<std::string>& static_methods,
        std::set<std::string>& constants, ExceptionSink* xsink);

    //! Adds a constant of a class to a template; a value that JavaScript cannot have is left out
    /** @return 0 if OK, -1 if \c STACK-LIMIT-EXCEEDED was raised
    */
    static int addConstant(QoreV8Program* pgm, v8::Local<v8::FunctionTemplate> tmpl, v8::Local<v8::String> name,
        const QoreExternalConstant& c, ExceptionSink* xsink);

    //! Weak callback to clean up QoreObject ref when JS object is GC'd
    static void weak_callback(const v8::WeakCallbackInfo<QoreV8ObjectRef>& data);

#if V8_MAJOR_VERSION >= 12
    //! Named property getter for instance members (V8 12+ returns Intercepted)
    static v8::Intercepted member_getter(v8::Local<v8::Name> property,
        const v8::PropertyCallbackInfo<v8::Value>& info);

    //! Named property setter for instance members (V8 12+ returns Intercepted)
    static v8::Intercepted member_setter(v8::Local<v8::Name> property, v8::Local<v8::Value> value,
        const v8::PropertyCallbackInfo<void>& info);

    //! Named property query for instance members (V8 12+ returns Intercepted)
    static v8::Intercepted member_query(v8::Local<v8::Name> property,
        const v8::PropertyCallbackInfo<v8::Integer>& info);
#else
    //! Named property getter for instance members
    static void member_getter(v8::Local<v8::Name> property,
        const v8::PropertyCallbackInfo<v8::Value>& info);

    //! Named property setter for instance members
    static void member_setter(v8::Local<v8::Name> property, v8::Local<v8::Value> value,
        const v8::PropertyCallbackInfo<v8::Value>& info);

    //! Named property query for instance members
    static void member_query(v8::Local<v8::Name> property,
        const v8::PropertyCallbackInfo<v8::Integer>& info);
#endif

    //! Named property enumerator for instance members
    static void member_enumerator(const v8::PropertyCallbackInfo<v8::Array>& info);
};

//! Data associated with a class constructor callback
struct QoreV8ClassData {
    QoreV8Program* pgm;
    const QoreClass* cls;

    DLLLOCAL QoreV8ClassData(QoreV8Program* pgm, const QoreClass* cls) : pgm(pgm), cls(cls) {
    }
};

//! Data associated with a method callback
struct QoreV8MethodData {
    QoreV8Program* pgm;
    std::string method_name;
    const QoreClass* cls;

    DLLLOCAL QoreV8MethodData(QoreV8Program* pgm, const char* name, const QoreClass* cls)
        : pgm(pgm), method_name(name), cls(cls) {
    }
};

//! Cached member metadata for the named property interceptor on instance templates
/** Built once per class template; avoids O(n) QoreClassMemberIterator scan on every property access.
*/
struct QoreV8MemberHandlerData {
    QoreV8Program* pgm;
    //! Maps every declared member name → its ClassAccess level
    std::unordered_map<std::string, ClassAccess> members;
    //! Public member names in declaration order (for the enumerator callback)
    std::vector<std::string> public_member_names;

    DLLLOCAL QoreV8MemberHandlerData(QoreV8Program* pgm, const QoreClass& cls) : pgm(pgm) {
        QoreClassMemberIterator it(cls);
        while (it.next()) {
            const char* name = it.getName();
            ClassAccess access = it.getMember().getAccess();
            members[name] = access;
            if (access == Public) {
                public_member_names.push_back(name);
            }
        }
    }
};

#endif
