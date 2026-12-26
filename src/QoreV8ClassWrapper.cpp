/* -*- mode: c++; indent-tabs-mode: nil -*- */
/** @file QoreV8ClassWrapper.cpp wraps Qore classes as V8 constructor functions */
/*
    QoreV8ClassWrapper.cpp

    Qore Programming Language

    Copyright (C) 2026 Qore Technologies, s.r.o.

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

#include "QoreV8ClassWrapper.h"
#include "QoreV8Program.h"

#include <algorithm>
#include <vector>

// returns the parents of a class that JavaScript can use, in the order of their declaration
static std::vector<const QoreClass*> get_accessible_parents(const QoreClass& cls) {
    std::vector<const QoreClass*> rv;
    QoreParentClassIterator i(cls);
    while (i.next()) {
        if (i.getAccess() <= Private) {
            rv.push_back(&i.getParentClass());
        }
    }
    return rv;
}

int QoreV8ClassWrapper::addConstant(QoreV8Program* pgm, v8::Local<v8::FunctionTemplate> tmpl,
        v8::Local<v8::String> name, const QoreExternalConstant& c, ExceptionSink* xsink) {
    ExceptionSink const_xsink;
    ValueHolder val(c.getReferencedValue(), &const_xsink);
    v8::Local<v8::Value> v8val = pgm->getV8Value(*val, &const_xsink);
    if (const_xsink) {
        // where the thread has stack left, the constant can be converted: the template must not be kept without it
        const QoreValue err = const_xsink.getExceptionErr();
        if (err.getType() == NT_STRING && *err.get<const QoreStringNode>() == "STACK-LIMIT-EXCEEDED") {
            xsink->assimilate(const_xsink);
            return -1;
        }
        const_xsink.clear();
        return 0;
    }

    tmpl->Set(name, v8val, static_cast<v8::PropertyAttribute>(v8::ReadOnly));
    return 0;
}

int QoreV8ClassWrapper::addAncestorMethods(v8::Isolate* isolate, QoreV8Program* pgm,
        v8::Local<v8::FunctionTemplate> tmpl, const QoreClass& cls, std::set<std::string>& instance_methods,
        std::set<std::string>& static_methods, std::set<std::string>& constants, ExceptionSink* xsink) {
    // Add instance methods from this class
    {
        QoreMethodIterator it(cls);
        while (it.next()) {
            const QoreMethod* m = it.getMethod();
            method_type_e mt = m->getMethodType();
            if (mt == MT_Constructor || mt == MT_Destructor || mt == MT_Copy) {
                continue;
            }
            if (m->getAccess() > Public) {
                continue;
            }

            const char* mname = m->getName();
            if (!instance_methods.insert(mname).second) {
                continue;  // already added
            }

            v8::MaybeLocal<v8::String> method_name = v8::String::NewFromUtf8(isolate, mname);
            if (method_name.IsEmpty()) {
                continue;
            }

            QoreV8MethodData* mdata = new QoreV8MethodData(pgm, mname, &cls);
            pgm->trackMethodData(mdata);
            v8::Local<v8::External> mext = v8::External::New(isolate, mdata);

            v8::Local<v8::FunctionTemplate> method_tmpl = v8::FunctionTemplate::New(
                isolate, method_callback, mext);
            tmpl->PrototypeTemplate()->Set(method_name.ToLocalChecked(), method_tmpl);
        }
    }

    // Add static methods from this class
    {
        QoreStaticMethodIterator it(cls);
        while (it.next()) {
            const QoreMethod* m = it.getMethod();
            if (m->getAccess() > Public) {
                continue;
            }

            const char* mname = m->getName();
            if (!static_methods.insert(mname).second) {
                continue;  // already added
            }

            v8::MaybeLocal<v8::String> method_name = v8::String::NewFromUtf8(isolate, mname);
            if (method_name.IsEmpty()) {
                continue;
            }

            QoreV8MethodData* mdata = new QoreV8MethodData(pgm, mname, &cls);
            pgm->trackMethodData(mdata);
            v8::Local<v8::External> mext = v8::External::New(isolate, mdata);

            v8::Local<v8::FunctionTemplate> method_tmpl = v8::FunctionTemplate::New(
                isolate, static_method_callback, mext);
            tmpl->Set(method_name.ToLocalChecked(), method_tmpl);
        }
    }

    // Add constants from this class
    {
        QoreClassConstantIterator it(cls);
        while (it.next()) {
            const QoreExternalConstant& c = it.get();
            if (c.getAccess() > Public) {
                continue;
            }

            const char* cname = c.getName();
            if (!constants.insert(cname).second) {
                continue;  // already added
            }

            v8::MaybeLocal<v8::String> const_name = v8::String::NewFromUtf8(isolate, cname);
            if (const_name.IsEmpty()) {
                continue;
            }

            if (addConstant(pgm, tmpl, const_name.ToLocalChecked(), c, xsink)) {
                return -1;
            }
        }
    }

    return 0;
}

v8::Local<v8::Value> QoreV8ClassWrapper::create(v8::Isolate* isolate, v8::Local<v8::Context> context,
        QoreV8Program* pgm, const QoreClass& cls, ExceptionSink* xsink) {
    v8::Local<v8::FunctionTemplate> tmpl = getOrCreateTemplate(isolate, context, pgm, cls, xsink);
    v8::Local<v8::Function> func;
    if (tmpl.IsEmpty() || !tmpl->GetFunction(context).ToLocal(&func)) {
        return v8::Local<v8::Value>();
    }
    return func;
}

v8::Local<v8::FunctionTemplate> QoreV8ClassWrapper::getOrCreateTemplate(v8::Isolate* isolate,
        v8::Local<v8::Context> context, QoreV8Program* pgm, const QoreClass& cls, ExceptionSink* xsink) {
    // Check cache
    v8::Local<v8::FunctionTemplate> cached = pgm->getClassTemplate(cls);
    if (!cached.IsEmpty()) {
        return cached;
    }

    if (qore_v8_check_stack(xsink)) {
        return v8::Local<v8::FunctionTemplate>();
    }

    // the class and its first parents, up to the first one that has a template
    std::vector<const QoreClass*> classes;
    v8::Local<v8::FunctionTemplate> tmpl;
    for (const QoreClass* c = &cls; c && tmpl.IsEmpty();) {
        classes.push_back(c);
        const std::vector<const QoreClass*> pv = get_accessible_parents(*c);
        c = pv.empty() ? nullptr : pv[0];
        if (c) {
            tmpl = pgm->getClassTemplate(*c);
        }
    }

    for (; !classes.empty(); classes.pop_back()) {
        tmpl = createTemplate(isolate, context, pgm, *classes.back(), tmpl, xsink);
        if (tmpl.IsEmpty()) {
            break;
        }
    }
    return tmpl;
}

v8::Local<v8::FunctionTemplate> QoreV8ClassWrapper::createTemplate(v8::Isolate* isolate,
        v8::Local<v8::Context> context, QoreV8Program* pgm, const QoreClass& cls,
        v8::Local<v8::FunctionTemplate> parent_tmpl, ExceptionSink* xsink) {
    // Create class data for the constructor callback
    QoreV8ClassData* cls_data = new QoreV8ClassData(pgm, &cls);
    pgm->trackClassData(cls_data);
    v8::Local<v8::External> ext = v8::External::New(isolate, cls_data);

    // Create the FunctionTemplate for the constructor
    v8::Local<v8::FunctionTemplate> tmpl = v8::FunctionTemplate::New(isolate, constructor_callback, ext);

    // Set the class name for debugging/toString
    v8::MaybeLocal<v8::String> class_name = v8::String::NewFromUtf8(isolate, cls.getName());
    if (!class_name.IsEmpty()) {
        tmpl->SetClassName(class_name.ToLocalChecked());
    }

    // Set internal field count for storing QoreObject*
    tmpl->InstanceTemplate()->SetInternalFieldCount(1);

    // Use V8's Inherit() for the first accessible parent (for instanceof + prototype chain)
    if (!parent_tmpl.IsEmpty()) {
        tmpl->Inherit(parent_tmpl);
    }

    // Track method/constant names to avoid duplicates across inheritance
    std::set<std::string> instance_methods;
    std::set<std::string> static_methods;
    std::set<std::string> constant_names;

    // Add instance methods to prototype
    {
        QoreMethodIterator it(cls);
        while (it.next()) {
            const QoreMethod* m = it.getMethod();
            // Skip constructors, destructors, copy methods, and non-public methods
            method_type_e mt = m->getMethodType();
            if (mt == MT_Constructor || mt == MT_Destructor || mt == MT_Copy) {
                continue;
            }
            if (m->getAccess() > Public) {
                continue;
            }

            const char* mname = m->getName();
            // Track own methods to prevent duplicates from ancestor traversal
            instance_methods.insert(mname);

            v8::MaybeLocal<v8::String> method_name = v8::String::NewFromUtf8(isolate, mname);
            if (method_name.IsEmpty()) {
                continue;
            }

            QoreV8MethodData* mdata = new QoreV8MethodData(pgm, mname, &cls);
            pgm->trackMethodData(mdata);
            v8::Local<v8::External> mext = v8::External::New(isolate, mdata);

            v8::Local<v8::FunctionTemplate> method_tmpl = v8::FunctionTemplate::New(
                isolate, method_callback, mext);
            tmpl->PrototypeTemplate()->Set(method_name.ToLocalChecked(), method_tmpl);
        }
    }

    // Add static methods as properties on the function itself
    {
        QoreStaticMethodIterator it(cls);
        while (it.next()) {
            const QoreMethod* m = it.getMethod();
            if (m->getAccess() > Public) {
                continue;
            }

            const char* mname = m->getName();
            // Track own static methods to prevent duplicates from ancestor traversal
            static_methods.insert(mname);

            v8::MaybeLocal<v8::String> method_name = v8::String::NewFromUtf8(isolate, mname);
            if (method_name.IsEmpty()) {
                continue;
            }

            QoreV8MethodData* mdata = new QoreV8MethodData(pgm, mname, &cls);
            pgm->trackMethodData(mdata);
            v8::Local<v8::External> mext = v8::External::New(isolate, mdata);

            v8::Local<v8::FunctionTemplate> method_tmpl = v8::FunctionTemplate::New(
                isolate, static_method_callback, mext);

            // Static methods go on the function template itself, not the prototype
            tmpl->Set(method_name.ToLocalChecked(), method_tmpl);
        }
    }

    // Add class constants as properties on the constructor
    {
        QoreClassConstantIterator it(cls);
        while (it.next()) {
            const QoreExternalConstant& c = it.get();
            if (c.getAccess() > Public) {
                continue;
            }

            const char* cname = c.getName();
            // Track own constants to prevent duplicates from ancestor traversal
            constant_names.insert(cname);

            v8::MaybeLocal<v8::String> const_name = v8::String::NewFromUtf8(isolate, cname);
            if (const_name.IsEmpty()) {
                continue;
            }

            if (addConstant(pgm, tmpl, const_name.ToLocalChecked(), c, xsink)) {
                return v8::Local<v8::FunctionTemplate>();
            }
        }
    }

    // Add methods from additional parent hierarchies (multiple inheritance)
    std::vector<const QoreClass*> ancestors = get_accessible_parents(cls);
    std::reverse(ancestors.begin(), ancestors.end());
    if (!ancestors.empty()) {
        // the first parent has a template of its own
        ancestors.pop_back();
    }
    // in the order of a walk that takes each class before its parents: the next class is the last one of the list
    std::set<const QoreClass*> seen;
    while (!ancestors.empty()) {
        const QoreClass* ancestor = ancestors.back();
        ancestors.pop_back();
        if (!seen.insert(ancestor).second) {
            continue;
        }
        if (addAncestorMethods(isolate, pgm, tmpl, *ancestor, instance_methods, static_methods, constant_names,
            xsink)) {
            return v8::Local<v8::FunctionTemplate>();
        }
        const std::vector<const QoreClass*> pv = get_accessible_parents(*ancestor);
        ancestors.insert(ancestors.end(), pv.rbegin(), pv.rend());
    }

    // Build the member cache once per class template (avoids O(n) iterator scan per access)
    QoreV8MemberHandlerData* mhdata = new QoreV8MemberHandlerData(pgm, cls);
    pgm->trackMemberHandlerData(mhdata);

    // Add named property handler for instance member access (get/set public members)
    v8::Local<v8::External> mh_ext = v8::External::New(isolate, mhdata);
    v8::NamedPropertyHandlerConfiguration member_config(
        member_getter,
        member_setter,
        member_query,
        nullptr,                                  // no deleter
        member_enumerator,
        mh_ext,
        v8::PropertyHandlerFlags::kNonMasking     // don't shadow prototype methods
    );
    tmpl->InstanceTemplate()->SetHandler(member_config);

    // Make the function now: V8 makes the functions of the ancestors that have none yet with a level of recursion for
    // each; here the parent has one
    if (tmpl->GetFunction(context).IsEmpty()) {
        return v8::Local<v8::FunctionTemplate>();
    }

    // Cache the template
    pgm->cacheClassTemplate(cls, isolate, tmpl);

    return tmpl;
}

void QoreV8ClassWrapper::constructor_callback(const v8::FunctionCallbackInfo<v8::Value>& info) {
    v8::Isolate* isolate = info.GetIsolate();

    // Must be called with 'new'
    if (!info.IsConstructCall()) {
        ExceptionSink xsink;
        xsink.raiseException("JAVASCRIPT-CONSTRUCTOR-ERROR", "Class constructor must be called with 'new'");
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }

    v8::Local<v8::Value> v = info.Data();
    if (!v->IsExternal()) {
        ExceptionSink xsink;
        xsink.raiseException("JAVASCRIPT-INTERNAL-ERROR", "Invalid constructor callback data");
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }
    QoreV8ClassData* cls_data = reinterpret_cast<QoreV8ClassData*>(
        v8::Local<v8::External>::Cast(v)->Value());

    QoreV8Program* pgm = cls_data->pgm;
    QoreV8CallbackTermination termination(isolate, pgm);
    ExceptionSink xsink;
    const QoreClass* cls = cls_data->cls;

    // Marshal arguments
    ReferenceHolder<QoreListNode> args(&xsink);
    int len = info.Length();
    if (len) {
        args = new QoreListNode(autoTypeInfo);
        QoreV8Program::ConversionHelper ch(*pgm);
        for (int i = 0; i < len; ++i) {
            ValueHolder arg(pgm->getQoreValue(&xsink, info[i]), &xsink);
            if (xsink) {
                QoreV8Program::raiseV8Exception(xsink, isolate);
                return;
            }
            args->push(arg.release(), &xsink);
            assert(!xsink);
        }
    }

    // a JavaScript object is passed as a hash where the constructor takes one (qoretechnologies/qore#9434)
    {
        const QoreMethod* ctor = cls->getConstructor();
        if (pgm->convertObjectArgs(&xsink, ctor ? ctor->getFunction() : nullptr, info, *args)) {
            QoreV8Program::raiseV8Exception(xsink, isolate);
            return;
        }
    }

    // Create the Qore object
    QoreObject* qobj = cls->execConstructor(*args, &xsink);
    if (xsink) {
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }
    if (!qobj) {
        xsink.raiseException("JAVASCRIPT-CONSTRUCTOR-ERROR", "Failed to create object of class '%s'",
            cls->getName());
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }

    // Store the QoreObject in the JS object's internal field
    v8::Local<v8::Object> js_obj = info.This();
    qobj->tRef();
    js_obj->SetAlignedPointerInInternalField(0, qobj);

    // Set up weak reference so the QoreObject is dereferenced when the JS object is GC'd
    QoreV8ObjectRef* obj_ref = new QoreV8ObjectRef(isolate, js_obj, qobj, pgm);
    obj_ref->persistent.SetWeak(obj_ref, weak_callback, v8::WeakCallbackType::kParameter);
    pgm->trackObjectRef(obj_ref);

    // Save the Qore reference so it's not collected prematurely (takes its own reference)
    pgm->saveQoreReference(qobj, xsink);
    // Release the original constructor reference; the save list holds its own ref,
    // and tRef() keeps the C++ memory alive for V8
    qobj->deref(&xsink);
    if (xsink) {
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }

    info.GetReturnValue().Set(js_obj);
}

void QoreV8ClassWrapper::method_callback(const v8::FunctionCallbackInfo<v8::Value>& info) {
    v8::Isolate* isolate = info.GetIsolate();
    v8::Local<v8::Value> v = info.Data();
    if (!v->IsExternal()) {
        ExceptionSink xsink;
        xsink.raiseException("JAVASCRIPT-INTERNAL-ERROR", "Invalid method callback data");
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }

    QoreV8MethodData* mdata = reinterpret_cast<QoreV8MethodData*>(
        v8::Local<v8::External>::Cast(v)->Value());

    QoreV8Program* pgm = mdata->pgm;
    QoreV8CallbackTermination termination(isolate, pgm);
    ExceptionSink xsink;

    // Extract QoreObject from 'this'
    v8::Local<v8::Object> js_this = info.This();

    // Get the QoreObject from the internal field
    QoreObject* qobj = nullptr;
    if (js_this->InternalFieldCount() > 0) {
        qobj = reinterpret_cast<QoreObject*>(js_this->GetAlignedPointerFromInternalField(0));
    }

    if (!qobj) {
        xsink.raiseException("JAVASCRIPT-METHOD-ERROR",
            "Cannot call method '%s': no Qore object associated with this JavaScript object",
            mdata->method_name.c_str());
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }

    // Marshal arguments
    ReferenceHolder<QoreListNode> args(&xsink);
    int len = info.Length();
    if (len) {
        args = new QoreListNode(autoTypeInfo);
        QoreV8Program::ConversionHelper ch(*pgm);
        for (int i = 0; i < len; ++i) {
            ValueHolder arg(pgm->getQoreValue(&xsink, info[i]), &xsink);
            if (xsink) {
                QoreV8Program::raiseV8Exception(xsink, isolate);
                return;
            }
            args->push(arg.release(), &xsink);
            assert(!xsink);
        }
    }

    // a JavaScript object is passed as a hash where the method takes one (qoretechnologies/qore#9434)
    if (pgm->convertMethodArgs(&xsink, *qobj->getClass(), mdata->method_name.c_str(), false, info, *args)) {
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }

    // Call the method
    ValueHolder rv(qobj->evalMethod(mdata->method_name.c_str(), *args, &xsink), &xsink);
    if (xsink) {
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }

    // Marshal return value
    v8::Local<v8::Value> v8rv = pgm->getV8Value(*rv, &xsink);
    if (xsink) {
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }
    info.GetReturnValue().Set(v8rv);
}

void QoreV8ClassWrapper::static_method_callback(const v8::FunctionCallbackInfo<v8::Value>& info) {
    v8::Isolate* isolate = info.GetIsolate();
    v8::Local<v8::Value> v = info.Data();
    if (!v->IsExternal()) {
        ExceptionSink xsink;
        xsink.raiseException("JAVASCRIPT-INTERNAL-ERROR", "Invalid static method callback data");
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }

    QoreV8MethodData* mdata = reinterpret_cast<QoreV8MethodData*>(
        v8::Local<v8::External>::Cast(v)->Value());

    QoreV8Program* pgm = mdata->pgm;
    QoreV8CallbackTermination termination(isolate, pgm);
    ExceptionSink xsink;
    const QoreClass* cls = mdata->cls;

    // Find the static method
    const QoreMethod* m = cls->findStaticMethod(mdata->method_name.c_str());
    if (!m) {
        xsink.raiseException("JAVASCRIPT-METHOD-ERROR", "Static method '%s' not found in class '%s'",
            mdata->method_name.c_str(), cls->getName());
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }

    // Marshal arguments
    ReferenceHolder<QoreListNode> args(&xsink);
    int len = info.Length();
    if (len) {
        args = new QoreListNode(autoTypeInfo);
        QoreV8Program::ConversionHelper ch(*pgm);
        for (int i = 0; i < len; ++i) {
            ValueHolder arg(pgm->getQoreValue(&xsink, info[i]), &xsink);
            if (xsink) {
                QoreV8Program::raiseV8Exception(xsink, isolate);
                return;
            }
            args->push(arg.release(), &xsink);
            assert(!xsink);
        }
    }

    // a JavaScript object is passed as a hash where the method takes one (qoretechnologies/qore#9434)
    if (pgm->convertMethodArgs(&xsink, *cls, mdata->method_name.c_str(), true, info, *args)) {
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }

    // Call the static method
    ValueHolder rv(QoreObject::evalStaticMethod(*m, *args, &xsink), &xsink);
    if (xsink) {
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }

    // Marshal return value
    v8::Local<v8::Value> v8rv = pgm->getV8Value(*rv, &xsink);
    if (xsink) {
        QoreV8Program::raiseV8Exception(xsink, isolate);
        return;
    }
    info.GetReturnValue().Set(v8rv);
}

v8::Local<v8::Object> QoreV8ClassWrapper::wrapExistingObject(v8::Isolate* isolate,
        v8::Local<v8::Context> context, QoreV8Program* pgm, QoreObject* qobj, ExceptionSink* xsink) {
    const QoreClass* cls = qobj->getClass();

    // Get or create the FunctionTemplate for this class
    v8::Local<v8::FunctionTemplate> tmpl = getOrCreateTemplate(isolate, context, pgm, *cls, xsink);
    if (tmpl.IsEmpty()) {
        return v8::Local<v8::Object>();
    }

    // Create an instance from the template without calling the constructor
    v8::MaybeLocal<v8::Object> maybe_obj = tmpl->InstanceTemplate()->NewInstance(context);
    if (maybe_obj.IsEmpty()) {
        return v8::Local<v8::Object>();
    }

    v8::Local<v8::Object> js_obj = maybe_obj.ToLocalChecked();

    // Store the QoreObject in the internal field
    qobj->tRef();
    js_obj->SetAlignedPointerInInternalField(0, qobj);

    // Set up weak reference for GC cleanup
    QoreV8ObjectRef* obj_ref = new QoreV8ObjectRef(isolate, js_obj, qobj, pgm);
    obj_ref->persistent.SetWeak(obj_ref, weak_callback, v8::WeakCallbackType::kParameter);
    pgm->trackObjectRef(obj_ref);

    // Save the Qore reference; an exception is left in xsink for the caller, which raises it as a Qore exception or
    // as a JavaScript exception, depending on where the value is converted (qoretechnologies/qore#7961)
    if (pgm->saveQoreReference(qobj, *xsink)) {
        return v8::Local<v8::Object>();
    }

    return js_obj;
}

void QoreV8ClassWrapper::weak_callback(const v8::WeakCallbackInfo<QoreV8ObjectRef>& data) {
    QoreV8ObjectRef* ref = data.GetParameter();
    // untrack before releasing qobj and deleting ref so getValuesForCheck() never sees a freed QoreV8ObjectRef
    ref->pgm->untrackObjectRef(ref);
    if (ref->qobj) {
        ref->qobj->tDeref();
    }
    ref->persistent.Reset();
    delete ref;
}

#if V8_MAJOR_VERSION >= 12
v8::Intercepted QoreV8ClassWrapper::member_getter(v8::Local<v8::Name> property,
        const v8::PropertyCallbackInfo<v8::Value>& info) {
#else
void QoreV8ClassWrapper::member_getter(v8::Local<v8::Name> property,
        const v8::PropertyCallbackInfo<v8::Value>& info) {
#endif
    if (!property->IsString()) {
#if V8_MAJOR_VERSION >= 12
        return v8::Intercepted::kNo;
#else
        return;
#endif
    }

    v8::Isolate* isolate = info.GetIsolate();
    v8::String::Utf8Value prop_name(isolate, property);
    const char* name = *prop_name;

    v8::Local<v8::Object> holder = info.Holder();
    if (holder->InternalFieldCount() < 1) {
#if V8_MAJOR_VERSION >= 12
        return v8::Intercepted::kNo;
#else
        return;
#endif
    }

    QoreObject* qobj = reinterpret_cast<QoreObject*>(
        holder->GetAlignedPointerFromInternalField(0));
    if (!qobj) {
#if V8_MAJOR_VERSION >= 12
        return v8::Intercepted::kNo;
#else
        return;
#endif
    }

    // Get cached member metadata from the handler data (O(1) lookup)
    v8::Local<v8::Value> data = info.Data();
    QoreV8MemberHandlerData* mhdata = nullptr;
    if (!data->IsExternal()
        || !(mhdata = reinterpret_cast<QoreV8MemberHandlerData*>(
            v8::Local<v8::External>::Cast(data)->Value()))) {
#if V8_MAJOR_VERSION >= 12
        return v8::Intercepted::kNo;
#else
        return;
#endif
    }

    auto it = mhdata->members.find(name);
    if (it == mhdata->members.end()) {
        // Not a declared member — let V8 handle normally
#if V8_MAJOR_VERSION >= 12
        return v8::Intercepted::kNo;
#else
        return;
#endif
    }

    if (it->second != Public) {
        ExceptionSink xsink;
        xsink.raiseException("JAVASCRIPT-MEMBER-ACCESS-ERROR",
            "cannot access private/internal member '%s' of class '%s'", name,
            qobj->getClassName());
        QoreV8Program::raiseV8Exception(xsink, isolate);
#if V8_MAJOR_VERSION >= 12
        // V8 12+ requires a return value when returning kYes; set placeholder since exception is pending
        info.GetReturnValue().Set(v8::Null(isolate));
        return v8::Intercepted::kYes;
#else
        return;
#endif
    }

    // Get the member value
    ExceptionSink xsink;
    ValueHolder val(qobj->getReferencedMemberNoMethod(name, &xsink), &xsink);
    if (xsink) {
        QoreV8Program::raiseV8Exception(xsink, isolate);
#if V8_MAJOR_VERSION >= 12
        info.GetReturnValue().Set(v8::Null(isolate));
        return v8::Intercepted::kYes;
#else
        return;
#endif
    }

    v8::Local<v8::Value> v8val = mhdata->pgm->getV8Value(*val, &xsink);
    if (xsink) {
        QoreV8Program::raiseV8Exception(xsink, isolate);
#if V8_MAJOR_VERSION >= 12
        info.GetReturnValue().Set(v8::Null(isolate));
        return v8::Intercepted::kYes;
#else
        return;
#endif
    }

    info.GetReturnValue().Set(v8val);
#if V8_MAJOR_VERSION >= 12
    return v8::Intercepted::kYes;
#endif
}

#if V8_MAJOR_VERSION >= 12
v8::Intercepted QoreV8ClassWrapper::member_setter(v8::Local<v8::Name> property,
        v8::Local<v8::Value> value, const v8::PropertyCallbackInfo<void>& info) {
#else
void QoreV8ClassWrapper::member_setter(v8::Local<v8::Name> property,
        v8::Local<v8::Value> value, const v8::PropertyCallbackInfo<v8::Value>& info) {
#endif
    if (!property->IsString()) {
#if V8_MAJOR_VERSION >= 12
        return v8::Intercepted::kNo;
#else
        return;
#endif
    }

    v8::Isolate* isolate = info.GetIsolate();
    v8::String::Utf8Value prop_name(isolate, property);
    const char* name = *prop_name;

    v8::Local<v8::Object> holder = info.Holder();
    if (holder->InternalFieldCount() < 1) {
#if V8_MAJOR_VERSION >= 12
        return v8::Intercepted::kNo;
#else
        return;
#endif
    }

    QoreObject* qobj = reinterpret_cast<QoreObject*>(
        holder->GetAlignedPointerFromInternalField(0));
    if (!qobj) {
#if V8_MAJOR_VERSION >= 12
        return v8::Intercepted::kNo;
#else
        return;
#endif
    }

    // Get cached member metadata from the handler data (O(1) lookup)
    v8::Local<v8::Value> data = info.Data();
    QoreV8MemberHandlerData* mhdata = nullptr;
    if (!data->IsExternal()
        || !(mhdata = reinterpret_cast<QoreV8MemberHandlerData*>(
            v8::Local<v8::External>::Cast(data)->Value()))) {
#if V8_MAJOR_VERSION >= 12
        return v8::Intercepted::kNo;
#else
        return;
#endif
    }

    auto it = mhdata->members.find(name);
    if (it == mhdata->members.end()) {
        // Not a declared member — let V8 handle normally (allows JS-only properties)
#if V8_MAJOR_VERSION >= 12
        return v8::Intercepted::kNo;
#else
        return;
#endif
    }

    if (it->second != Public) {
        ExceptionSink xsink;
        xsink.raiseException("JAVASCRIPT-MEMBER-ACCESS-ERROR",
            "cannot set private/internal member '%s' of class '%s'", name,
            qobj->getClassName());
        QoreV8Program::raiseV8Exception(xsink, isolate);
#if V8_MAJOR_VERSION >= 12
        return v8::Intercepted::kYes;
#else
        return;
#endif
    }

    // Convert V8 value to QoreValue
    QoreV8CallbackTermination termination(isolate, mhdata->pgm);
    ExceptionSink xsink;
    ValueHolder qval(mhdata->pgm->getQoreValue(&xsink, value), &xsink);
    if (xsink) {
        QoreV8Program::raiseV8Exception(xsink, isolate);
#if V8_MAJOR_VERSION >= 12
        return v8::Intercepted::kYes;
#else
        return;
#endif
    }

    // Set the member value
    qobj->setValue(name, qval.release(), &xsink);
    if (xsink) {
        QoreV8Program::raiseV8Exception(xsink, isolate);
#if V8_MAJOR_VERSION >= 12
        return v8::Intercepted::kYes;
#else
        return;
#endif
    }

#if V8_MAJOR_VERSION >= 12
    return v8::Intercepted::kYes;
#endif
}

#if V8_MAJOR_VERSION >= 12
v8::Intercepted QoreV8ClassWrapper::member_query(v8::Local<v8::Name> property,
        const v8::PropertyCallbackInfo<v8::Integer>& info) {
#else
void QoreV8ClassWrapper::member_query(v8::Local<v8::Name> property,
        const v8::PropertyCallbackInfo<v8::Integer>& info) {
#endif
    if (!property->IsString()) {
#if V8_MAJOR_VERSION >= 12
        return v8::Intercepted::kNo;
#else
        return;
#endif
    }

    v8::Isolate* isolate = info.GetIsolate();
    v8::String::Utf8Value prop_name(isolate, property);
    const char* name = *prop_name;

    v8::Local<v8::Object> holder = info.Holder();
    if (holder->InternalFieldCount() < 1) {
#if V8_MAJOR_VERSION >= 12
        return v8::Intercepted::kNo;
#else
        return;
#endif
    }

    // Get cached member metadata from the handler data (O(1) lookup)
    v8::Local<v8::Value> data = info.Data();
    QoreV8MemberHandlerData* mhdata = nullptr;
    if (!data->IsExternal()
        || !(mhdata = reinterpret_cast<QoreV8MemberHandlerData*>(
            v8::Local<v8::External>::Cast(data)->Value()))) {
#if V8_MAJOR_VERSION >= 12
        return v8::Intercepted::kNo;
#else
        return;
#endif
    }

    auto it = mhdata->members.find(name);
    if (it != mhdata->members.end() && it->second == Public) {
        // Public member: writable, enumerable, non-deletable
        info.GetReturnValue().Set(v8::Integer::New(isolate, v8::DontDelete));
#if V8_MAJOR_VERSION >= 12
        return v8::Intercepted::kYes;
#else
        return;
#endif
    }

#if V8_MAJOR_VERSION >= 12
    return v8::Intercepted::kNo;
#endif
}

void QoreV8ClassWrapper::member_enumerator(const v8::PropertyCallbackInfo<v8::Array>& info) {
    v8::Isolate* isolate = info.GetIsolate();

    // Get cached member metadata from the handler data
    v8::Local<v8::Value> data = info.Data();
    QoreV8MemberHandlerData* mhdata = nullptr;
    if (!data->IsExternal()
        || !(mhdata = reinterpret_cast<QoreV8MemberHandlerData*>(
            v8::Local<v8::External>::Cast(data)->Value()))) {
        info.GetReturnValue().Set(v8::Array::New(isolate));
        return;
    }

    std::vector<v8::Local<v8::Value>> names;
    names.reserve(mhdata->public_member_names.size());
    for (const std::string& mname : mhdata->public_member_names) {
        v8::MaybeLocal<v8::String> s = v8::String::NewFromUtf8(isolate, mname.c_str());
        if (!s.IsEmpty()) {
            names.push_back(s.ToLocalChecked());
        }
    }

    v8::Local<v8::Array> result = v8::Array::New(isolate, names.data(), names.size());
    info.GetReturnValue().Set(result);
}
