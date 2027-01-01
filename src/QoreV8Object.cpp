/* -*- mode: c++; indent-tabs-mode: nil -*- */
/*
    QoreV8Object.cpp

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

#include "QoreV8Object.h"
#include "QoreV8CallReference.h"

#include <climits>

QoreV8Object::QoreV8Object(QoreV8Program* pgm, v8::Local<v8::Object> obj) : pgm(pgm) {
    pgm->weakRef();
    this->obj.Reset(pgm->getIsolate(), obj);
}

QoreV8Object::~QoreV8Object() {
    pgm->resetObject(obj);
}

QoreObject* QoreV8Object::getReferencedProgram() {
    return pgm->getReferencedObject();
}

QoreListNode* QoreV8Object::getValuesForCheck() const {
    if (qore_v8_forked_child()) {
        return nullptr;
    }
    try {
        ReferenceHolder<QoreListNode> rv(new QoreListNode(autoTypeInfo), nullptr);
        if (!pgm) {
            return rv.release();
        }
        QoreObject* pgm_obj = nullptr;
        bool pgm_has_object = false;
        bool pgm_destroying = false;
        pushReferenced(**rv, [&]() -> QoreValue {
            pgm->getObjectForCheck(pgm_obj, pgm_has_object, pgm_destroying);
            return pgm_obj;
        });
        if (pgm_destroying) {
            return nullptr;
        }
        if (pgm_obj) {
            return rv.release();
        }
        if (pgm_has_object) {
            // the program's object is being destroyed, and the program still holds its values: fail closed
            return nullptr;
        }
        // the program's object has been deleted: the program runs no more code, and the deletion releases the Qore
        // values that the program held (the program's own visitor reports them until they are released)
        return rv.release();
    } catch (std::bad_alloc&) {
        return nullptr;
    }
}

#ifdef QORE_HAVE_PRIVATE_DATA_VALUE_CHECK
QoreListNode* qore_v8_object_check_values(AbstractPrivateData* pd) {
    return static_cast<QoreV8Object*>(pd)->getValuesForCheck();
}
#endif

static constexpr uint32_t max_array_element = 50000000;

bool qore_v8_check_array_length(uint32_t length, ExceptionSink* xsink) {
    if (length <= max_array_element + 1) {
        return true;
    }
    xsink->raiseException("JAVASCRIPT-ARRAY-ERROR", "JavaScript array length %u exceeds the supported maximum of %u",
        length, max_array_element + 1);
    return false;
}

static bool is_negative_index(v8::Isolate* isolate, v8::Local<v8::Value> key) {
    v8::String::Utf8Value name(isolate, key);
    if (name.length() < 2 || (*name)[0] != '-' || (*name)[1] < '1' || (*name)[1] > '9') {
        return false;
    }
    for (size_t i = 2; i < static_cast<size_t>(name.length()); ++i) {
        if ((*name)[i] < '0' || (*name)[i] > '9') {
            return false;
        }
    }
    return true;
}

//! Raises the exception of a step of a conversion; returns -1 if there was one
/** A stop of the program can end V8's own code in each step, also if the value runs no JavaScript code: the caught
    termination has no value, and the conversion ends with the error of a terminated program
*/
static int check_conversion(QoreV8ProgramHelper& v8h) {
    return v8h.getProgram()->raiseTerminated(v8h.getExceptionSink()) ? -1 : v8h.checkException();
}

// Convert own enumerable array indices. Named properties are not Qore list entries;
// in particular, do not run getters on names that will be ignored.
template <typename Convert>
static QoreListNode* toList(QoreV8ProgramHelper& v8h, v8::Local<v8::Array> array, Convert convert) {
    ExceptionSink* xsink = v8h.getExceptionSink();
    if (!qore_v8_check_array_length(array->Length(), xsink)) {
        return nullptr;
    }
    QoreV8Program* pgm = v8h.getProgram();
    // before the names of the elements are made; the length counts also for an array with holes, as in getQoreValue()
    if (!pgm->checkConversion(xsink,
        QORE_V8_CONTAINER_SIZE + static_cast<int64>(array->Length()) * QORE_V8_ELEMENT_SIZE)) {
        return nullptr;
    }
    auto context = v8h.getContext();
    v8::Local<v8::Array> props;
    if (!array->GetOwnPropertyNames(context, static_cast<v8::PropertyFilter>(v8::ONLY_ENUMERABLE | v8::SKIP_SYMBOLS),
            v8::KeyConversionMode::kKeepNumbers).ToLocal(&props)) {
        check_conversion(v8h);
        return nullptr;
    }
    if (!pgm->chargeConversion(xsink, QORE_V8_CONTAINER_SIZE)) {
        return nullptr;
    }
    ReferenceHolder<QoreListNode> list(new QoreListNode(autoTypeInfo), xsink);
    // the elements counted so far: those before the highest index, also the holes, which the list has too
    uint32_t counted = 0;
    for (uint32_t i = 0, n = props->Length(); i < n; ++i) {
        v8::Local<v8::Value> key;
        if (!props->Get(context, i).ToLocal(&key)) {
            check_conversion(v8h);
            return nullptr;
        }
        if (!key->IsUint32()) {
            // the name is copied to check it
            if (key->IsString() && !pgm->checkConversionString(xsink, key.As<v8::String>())) {
                return nullptr;
            }
            if (key->IsString() && is_negative_index(v8h.getIsolate(), key)) {
                xsink->raiseException("JAVASCRIPT-ARRAY-ERROR", "Negative array indices cannot be converted to a Qore list");
                return nullptr;
            }
            continue;
        }
        // the conversion ends with the program, also that of data whose elements run no code: a list that is in many
        // others is converted for each of them
        if (v8h.getProgram()->raiseTerminated(xsink)) {
            return nullptr;
        }
        uint32_t index = key.As<v8::Uint32>()->Value();
        if (index > max_array_element) {
            xsink->raiseException("JAVASCRIPT-ARRAY-ERROR", "JavaScript array index %u exceeds the supported maximum of %u",
                index, max_array_element);
            return nullptr;
        }
        if (index >= counted) {
            if (!pgm->chargeConversion(xsink, static_cast<int64>(index + 1 - counted) * QORE_V8_ELEMENT_SIZE)) {
                return nullptr;
            }
            counted = index + 1;
        }
        v8::Local<v8::Value> value;
        if (!array->Get(context, key).ToLocal(&value)) {
            check_conversion(v8h);
            return nullptr;
        }
        ValueHolder item(convert(value), xsink);
        if (*xsink || list->setEntry(index, item.release(), xsink)) {
            return nullptr;
        }
    }
    return list.release();
}

#ifdef DEBUG
// The current deep converter produces plain data and native JS call references. Exercise
// its actual writer with a scannable converted leaf without changing the public conversion.
QoreListNode* qore_v8_dbg_array_with_leaf(QoreV8ProgramHelper& v8h, QoreValue leaf) {
    v8::Local<v8::Value> value = v8::True(v8h.getIsolate());
    return toList(v8h, v8::Array::New(v8h.getIsolate(), &value, 1),
        [&](v8::Local<v8::Value>) { return leaf.refSelf(); });
}
#endif

AbstractQoreNode* QoreV8Object::toData(QoreV8ProgramHelper& v8h, bool plain) const {
    // check for valid helper to avoid crashes with null isolate
    if (!v8h) {
        return nullptr;
    }
    QoreV8Program::ConversionHelper ch(*v8h.getProgram());
    // the set is to ensure that we only report each object once
    v8::Local<v8::Set> objset = v8::Set::New(v8h.getIsolate());
    return toData(v8h, v8::Null(v8h.getIsolate()), **objset, plain);
}

AbstractQoreNode* QoreV8Object::toData(QoreV8ProgramHelper& v8h, v8::Local<v8::Value> parent,
        v8::Set& objset, bool plain) const {
    // check for valid helper to avoid crashes with null isolate
    if (!v8h) {
        return nullptr;
    }
    // a value nested too deeply is refused before each level
    QoreV8ValueDepthHelper depth_helper(v8h.getExceptionSink());
    if (!depth_helper) {
        return nullptr;
    }
    v8::Local<v8::Object> obj = get();
    {
        v8::Maybe<bool> b = objset.Has(v8h.getContext(), obj);
        if (b.IsNothing()) {
            check_conversion(v8h);
            return nullptr;
        }
        if (b.ToChecked()) {
            return nullptr;
        }
    }
    // the variables of the environment are never put in a Qore exception
    if (v8h.getProgram()->isRedactedEnv(obj)) {
        return new QoreStringNode("<process.env>");
    }
    if (obj->IsCallable()) {
        // plain data has no code
        if (plain) {
            return nullptr;
        }
        if (!v8h.getProgram()->chargeConversion(v8h.getExceptionSink(), QORE_V8_OBJECT_SIZE)) {
            return nullptr;
        }
        return new QoreV8CallReference(this, parent);
    }
    // a Date is a point in time and has no properties of its own (qoretechnologies/qore#8376)
    if (obj->IsDate()) {
        if (!v8h.getProgram()->chargeConversion(v8h.getExceptionSink(), QORE_V8_SCALAR_SIZE)) {
            return nullptr;
        }
        return QoreV8Program::getQoreDate(v8h.getExceptionSink(), obj.As<v8::Date>());
    }

    v8::Isolate* isolate = v8h.getIsolate();
    v8::EscapableHandleScope handle_scope(isolate);

    {
        v8::MaybeLocal<v8::Set> v = objset.Add(v8h.getContext(), obj);
        if (v.IsEmpty()) {
            check_conversion(v8h);
            return nullptr;
        }
    }

    ReferenceHolder<AbstractQoreNode> rv(v8h.getExceptionSink());

    if (obj->IsArray()) {
        rv = toList(v8h, obj.As<v8::Array>(), [&](v8::Local<v8::Value> value) -> QoreValue {
            if (value->IsObject()) {
                ReferenceHolder<QoreV8Object> tmp(new QoreV8Object(v8h.getProgram(), value.As<v8::Object>()),
                    v8h.getExceptionSink());
                return tmp->toData(v8h, parent, objset, plain);
            }
            return v8h.getProgram()->getQoreValue(v8h.getExceptionSink(), value);
        });
    } else {
        v8::Local<v8::Array> props;
        if (v8h.getProgram()->getConversionNames(v8h.getExceptionSink(), v8h.getContext(), obj).ToLocal(&props)) {
            rv = toHash(v8h, parent, objset, props, props->Length(), plain);
        } else if (*v8h.getExceptionSink()) {
            // over the limit
            return nullptr;
        } else if (!check_conversion(v8h)) {
            rv = new QoreHashNode(autoTypeInfo);
        }
    }

    {
        v8::Maybe<bool> v = objset.Delete(v8h.getContext(), obj);
        if (v.IsNothing()) {
            check_conversion(v8h);
            return nullptr;
        }
    }

    return rv.release();
}

QoreStringNode* QoreV8Object::toString(QoreV8ProgramHelper& v8h) const {
    v8::Local<v8::Object> obj = get();
    v8::MaybeLocal<v8::String> s = obj->ToString(v8h.getContext());
    if (s.IsEmpty()) {
        if (!v8h.checkException()) {
            v8h.getExceptionSink()->raiseException("OBJECT-TOSTRING-ERROR", "Unknown error retrieving string value "
                "of object");
        }
        return nullptr;
    }
    QoreV8Program::ConversionHelper ch(*pgm);
    return pgm->getQoreString(v8h.getExceptionSink(), s.ToLocalChecked());
}

QoreListNode* QoreV8Object::getPropertyList(QoreV8ProgramHelper& v8h) {
    v8::Local<v8::Object> obj = get();

    v8::Isolate* isolate = v8h.getIsolate();
    v8::EscapableHandleScope handle_scope(isolate);
    QoreV8Program::ConversionHelper ch(*pgm);

    v8::MaybeLocal<v8::Array> maybe_props = pgm->getConversionNames(v8h.getExceptionSink(), v8h.getContext(), obj);
    if (maybe_props.IsEmpty()) {
        if (!*v8h.getExceptionSink()) {
            v8h.checkException();
        }
        return nullptr;
    }

    v8::Local<v8::Array> props = maybe_props.ToLocalChecked();
    // check the first prop; if it's an integer, then it's an array
    uint32_t len = props->Length();
    if (!len) {
        return nullptr;
    }
    ExceptionSink* xsink = v8h.getExceptionSink();
    v8::MaybeLocal<v8::Value> first_prop = props->Get(v8h.getContext(), 0);
    if (first_prop.IsEmpty()) {
        if (v8h.checkException()) {
            return nullptr;
        }
        xsink->raiseException("OBJECT-GET-PROPERTIES-ERROR", "Initial property value is missing");
        return nullptr;
    }
    v8::Local<v8::Value> first = first_prop.ToLocalChecked();
    if (!first->IsString()) {
        return nullptr;
    }

    if (!pgm->chargeConversion(xsink, QORE_V8_CONTAINER_SIZE + static_cast<int64>(len) * QORE_V8_ELEMENT_SIZE)) {
        return nullptr;
    }
    ReferenceHolder<QoreListNode> rv(new QoreListNode(stringTypeInfo), xsink);

    for (uint32_t i = 0, e = len; i < e; ++i) {
        v8::MaybeLocal<v8::Value> key = props->Get(v8h.getContext(), i);
        if (key.IsEmpty()) {
            if (v8h.checkException()) {
                return nullptr;
            }
            continue;
        }
        v8::Local<v8::Value> k = key.ToLocalChecked();
        ValueHolder qk(v8h.getProgram()->getQoreValue(xsink, k), xsink);
        if (*xsink) {
            if (v8h.checkException()) {
                return nullptr;
            }
            continue;
        }
        QoreStringNodeValueHelper kstr(*qk);
        rv->push(kstr.getReferencedValue(), xsink);
        assert(!*xsink);
    }

    return rv.release();
}

QoreValue QoreV8Object::methodGate(ExceptionSink* xsink, QoreObject* self, const QoreStringNode* m,
        const QoreListNode* args) {
    QoreV8ProgramHelper v8h(xsink, getProgram());
    if (*xsink) {
        return QoreValue();
    }

    v8::Local<v8::Value> attr = getV8KeyValue(v8h, m->c_str());
    if (*xsink) {
        return QoreValue();
    }

    if (!attr->IsObject()) {
        v8::Local<v8::String> str = attr->TypeOf(v8h.getIsolate());
        // Convert the result to an UTF8 string
        v8::String::Utf8Value utf8(v8h.getIsolate(), str);
        xsink->raiseException("JAVASCRIPT-METHODCALL-ERROR", "Object key '%s' is v8 type '%s'; must be a callable "
            "object to make a method call", m->c_str(), *utf8);
        return QoreValue();
    }

    v8::MaybeLocal<v8::Object> maybe_attrobj = attr->ToObject(v8h.getContext());
    if (maybe_attrobj.IsEmpty()) {
        v8h.checkException();
        return QoreValue();
    }

    ReferenceHolder<QoreV8Object> meth(new QoreV8Object(getProgram(), maybe_attrobj.ToLocalChecked()), xsink);
    return meth->callAsFunction(v8h, self, 1, args);
}

QoreValue QoreV8Object::memberGate(ExceptionSink* xsink, const QoreStringNode* m) {
    QoreV8ProgramHelper v8h(xsink, getProgram());
    if (*xsink) {
        return QoreValue();
    }

    v8::Local<v8::Value> attr = getV8KeyValue(v8h, m->c_str());
    if (*xsink) {
        return QoreValue();
    }

    return v8h.getProgram()->getQoreValue(xsink, attr);
}

QoreHashNode* QoreV8Object::toHash(QoreV8ProgramHelper& v8h, v8::Local<v8::Value> parent, v8::Set& objset,
        v8::Local<v8::Array> props, uint32_t len, bool plain) const {
    ExceptionSink* xsink = v8h.getExceptionSink();
    v8::Local<v8::Object> obj = get();

    if (!pgm->chargeConversion(xsink, QORE_V8_CONTAINER_SIZE)) {
        return nullptr;
    }
    ReferenceHolder<QoreHashNode> h(new QoreHashNode(autoTypeInfo), xsink);

    for (uint32_t i = 0, e = len; i < e; ++i) {
        v8::MaybeLocal<v8::Value> key = props->Get(v8h.getContext(), i);
        if (key.IsEmpty()) {
            if (check_conversion(v8h)) {
                return nullptr;
            }
            continue;
        }
        v8::Local<v8::Value> k = key.ToLocalChecked();
        if (!pgm->chargeConversion(xsink, QORE_V8_KEY_SIZE)) {
            return nullptr;
        }
        ValueHolder qk(k->IsString()
            ? QoreValue(pgm->getQoreString(xsink, k.As<v8::String>(), 0))
            : pgm->getQoreValue(xsink, k), xsink);
        if (*xsink) {
            if (pgm->isTerminated() || check_conversion(v8h)) {
                return nullptr;
            }
            continue;
        }
        // the conversion ends with the program (see toList())
        if (v8h.getProgram()->raiseTerminated(xsink)) {
            return nullptr;
        }
        QoreStringValueHelper kstr(*qk);
        // the digits of an index; the bytes of a string are counted above
        if (!k->IsString() && !pgm->chargeConversion(xsink, static_cast<int64>(kstr->size()))) {
            return nullptr;
        }
        v8::MaybeLocal<v8::Value> value = obj->Get(v8h.getContext(), k);
        if (value.IsEmpty()) {
            if (check_conversion(v8h)) {
                return nullptr;
            }
            h->setKeyValue(kstr->c_str(), QoreValue(), xsink);
            assert(!*xsink);
            continue;
        }
        v8::Local<v8::Value> v = value.ToLocalChecked();
        if (v->IsObject()) {
            v8::MaybeLocal<v8::Object> o = v->ToObject(v8h.getContext());
            if (o.IsEmpty()) {
                if (check_conversion(v8h)) {
                    return nullptr;
                }
                continue;
            }
            // the object holding the member is the parent ('this') of member functions
            ReferenceHolder<QoreV8Object> tmp(new QoreV8Object(v8h.getProgram(), o.ToLocalChecked()), xsink);
            ReferenceHolder<AbstractQoreNode> h0(tmp->toData(v8h, obj, objset, plain), xsink);
            if (*xsink) {
                return nullptr;
            }
            h->setKeyValue(kstr->c_str(), h0.release(), xsink);
            continue;
        }
        ValueHolder qv(v8h.getProgram()->getQoreValue(xsink, v), xsink);
        if (*xsink) {
            return nullptr;
        }
        h->setKeyValue(kstr->c_str(), qv.release(), xsink);
        assert(!*xsink);
    }
    return h.release();
}

bool QoreV8Object::isCallable(QoreV8ProgramHelper& v8h) const {
    return get()->IsCallable();
}

bool QoreV8Object::isConstructor(QoreV8ProgramHelper& v8h) const {
    return get()->IsConstructor();
}

bool QoreV8Object::isNativeError(QoreV8ProgramHelper& v8h) const {
    // the kind of the object as the engine made it: no property is read and no code of the program runs
    return get()->IsNativeError();
}

v8::Local<v8::Object> QoreV8Object::get() const {
    return obj.Get(pgm->getIsolate());
}

v8::Local<v8::Value> QoreV8Object::get(ExceptionSink* xsink, const QoreV8Program* target,
        v8::Isolate* isolate) const {
    // checked before the object's program is locked
    if (pgm != target) {
        xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "cannot use a JavaScript object in a JavaScriptProgram other "
            "than the one that it belongs to; convert the object to Qore data with JavaScriptObject::toData() and use "
            "the result instead");
        return v8::Null(isolate);
    }
    {
        QoreV8ProgramHelper ph(xsink, pgm);
        if (!ph) {
            return v8::Null(isolate);
        }
    }
    // made in the caller's handle scope: the helper has a scope of its own, which ends with it; the caller holds the
    // lock of the same program
    return obj.Get(isolate);
}

v8::Local<v8::Value> QoreV8Object::getV8KeyValue(QoreV8ProgramHelper& v8h, const char* key) const {
    v8::Isolate* isolate = pgm->getIsolate();

    v8::MaybeLocal<v8::String> m_prop = v8::String::NewFromUtf8(isolate, key, v8::NewStringType::kNormal);
    if (m_prop.IsEmpty()) {
        v8h.checkException();
        return v8::Null(isolate);
    }

    v8::EscapableHandleScope handle_scope(isolate);

    v8::MaybeLocal<v8::Value> m_val = get()->Get(v8h.getContext(), m_prop.ToLocalChecked());
    if (m_val.IsEmpty()) {
        v8h.checkException();
        return v8::Null(isolate);
    }

    return handle_scope.Escape(m_val.ToLocalChecked());
}

QoreValue QoreV8Object::getProperty(QoreV8ProgramHelper& v8h, const char* property) {
    v8::MaybeLocal<v8::String> m_prop = v8::String::NewFromUtf8(pgm->getIsolate(), property,
        v8::NewStringType::kNormal);
    if (m_prop.IsEmpty()) {
        v8h.checkException();
        return QoreValue();
    }
    v8::MaybeLocal<v8::Value> m_val = get()->Get(v8h.getContext(), m_prop.ToLocalChecked());
    if (m_val.IsEmpty()) {
        v8h.checkException();
        return QoreValue();
    }
    return pgm->getQoreValue(v8h.getExceptionSink(), m_val.ToLocalChecked());
}

int QoreV8Object::setProperty(QoreV8ProgramHelper& v8h, const char* property, const QoreValue value) {
    v8::MaybeLocal<v8::String> m_prop = v8::String::NewFromUtf8(pgm->getIsolate(), property,
        v8::NewStringType::kNormal);
    ExceptionSink* xsink = v8h.getExceptionSink();
    if (m_prop.IsEmpty()) {
        if (!v8h.checkException()) {
            xsink->raiseException("JAVASCRIPT-SET-PROPERTY-ERROR", "Unknown error processing property string");
        }
        return -1;
    }
    v8::Local<v8::Value> v = v8h.getProgram()->getV8Value(value, xsink);
    if (*xsink) {
        return -1;
    }
    v8::Maybe<bool> b = get()->Set(v8h.getContext(), m_prop.ToLocalChecked(), v);
    if (b.IsNothing()) {
        if (!v8h.checkException()) {
            xsink->raiseException("JAVASCRIPT-SET-PROPERTY-ERROR", "Unknown error setting property '%s'", property);
        }
        return -1;
    }
    return 0;
}

QoreValue QoreV8Object::getIndexValue(QoreV8ProgramHelper& v8h, int64 i) {
    ExceptionSink* xsink = v8h.getExceptionSink();
    if (i < 0 || i >= UINT_MAX) {
        xsink->raiseException("JAVASCRIPT-ERROR", "Invalid array offset passed: " QLLD, i);
        return QoreValue();
    }
    v8::MaybeLocal<v8::Value> m_val = get()->Get(v8h.getContext(), (uint32_t)i);
    if (m_val.IsEmpty()) {
        v8h.checkException();
        return QoreValue();
    }
    return pgm->getQoreValue(xsink, m_val.ToLocalChecked());
}

QoreValue QoreV8Object::callAsFunction(QoreV8ProgramHelper& v8h, const QoreValue js_this, size_t offset,
        const QoreListNode* args) {
    ExceptionSink* xsink = v8h.getExceptionSink();
    QoreV8Program* pgm = v8h.getProgram();

    v8::Local<v8::Value> recv = pgm->getV8Value(js_this, xsink);
    if (*xsink) {
        return QoreValue();
    }
    return callAsFunction(v8h, recv, offset, args);
}

QoreValue QoreV8Object::callAsFunction(QoreV8ProgramHelper& v8h, v8::Local<v8::Value> recv, size_t offset,
        const QoreListNode* args) {
    ExceptionSink* xsink = v8h.getExceptionSink();
    QoreV8Program* pgm = v8h.getProgram();

    // JavaScript "this" object
    v8::Local<v8::Object> self = get();
    if (!self->IsFunction()) {
        xsink->raiseException("JAVASCRIPT-ERROR", "This object cannot be called as a function");
        return QoreValue();
    }

    ssize_t size = (args ? args->size() : 0) - offset;
    if (size < 0) {
        size = 0;
    }
    std::unique_ptr<v8::Local<v8::Value>[]> argv(new v8::Local<v8::Value>[size]);
    v8::Local<v8::Value> v0;
    if (size) {
        ConstListIterator i(args, offset - 1);
        while (i.next()) {
            v0 = pgm->getV8Value(i.getValue(), xsink);
            if (*xsink) {
                return QoreValue();
            }
            argv[i.index() - offset] = v0;
            //printd(5, "QoreV8Object::callAsFunction() arg %d/%d: %s\n", (int)(i.index() - offset), (int)size,
            //    i.getValue().getFullTypeName());
        }
    }
    //printd(5, "QoreV8Object::callAsFunction() input args: %d offset: %d argc: %d recv: '%s'\n", (int)args->size(),
    //    (int)offset, (int)size, js_this.getFullTypeName());

    v8::Local<v8::Context> ctxt = v8h.getContext();

    if (pgm->ran_loop && !pgm->restricted && pgm->heap_check_depth == 1 && pgm->drainIdleSockets(xsink)) {
        return QoreValue();
    }
    v8::MaybeLocal<v8::Value> rv = self->CallAsFunction(ctxt, recv, (int)size, argv.get());
    if (rv.IsEmpty()) {
        v8h.checkException();
        return QoreValue();
    }
    return pgm->getQoreValue(xsink, rv.ToLocalChecked());
}
