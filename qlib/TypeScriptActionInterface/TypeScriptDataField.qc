# -*- mode: qore; indent-tabs-mode: nil -*-

/*  TypeScriptDataField.qc Copyright (C) 2023 - 2026 Qore Technologies s.r.o.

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
*/

#! Main namespace for the TypeScriptActionInterface module
public namespace TypeScriptActionInterface {
#! The TypeScript data field class
public class TypeScriptDataField inherits DataProvider::QoreDataField {
    # the provider that the field was created for, whose calls a lookup of the field's call keys finds; a weak
    # reference, as the provider holds the types that hold the field (qoretechnologies/qore#7185)
    # these members have a meaning only in this process: a helper process sends the field without them
    private:internal {
        transient *ActionFunctionContext fctx;

        #! The functions of the field that came with a retrieved type, which can exist longer than the provider
        transient *hash<string, hash<AsyncCallInfo>> own_calls;

        #! True if sandboxed code created the field or its provider is a tenant's: its functions are called only with
        #! the provider as the source, so none is called once the provider is gone
        transient bool tenant_field;

        #! Identifies these functions in the keys of the value cache: the same field of another answer has others
        transient *hash<auto> own_key;
    }

    #! Creates the field from the argument
    constructor(hash<auto> h, *ActionFunctionContext fctx) : QoreDataField(h) {
        # the maps of a provider are public, so a tenant's code can put a function of its own with the key of an
        # answer into them: the field of a tenant keeps no function longer than its provider
        tenant_field = TenantActionRunner::isTenantCode() || TsaiProcessState::Internal.baseIsTenantProvider(fctx);
        if (fctx) {
            self.fctx := fctx;
            foreach *string key in (tenant_field ? () : (attr.dynamic_type, attr.get_default_value)) {
                if (AnswerFunctionsHelper::isAnswerKey(key)) {
                    own_calls{key} = TsaiProcessState::findCall(fctx, key);
                }
            }
            if (own_calls) {
                own_key = {"answer": TsaiProcessState::answer_seq.next()};
            }
        }
    }

    #! Returns the type of the field
    AbstractDataProviderType getType() {
        # static metadata, such as the data provider index, never depends on a call context
        if (attr.dynamic_type && !DataProviderStaticMetadataHelper::get()) {
            *TypeScriptActionDataProviderBase prov = ActionProviderContextHelper::get();
            # the provider is read once through its weak reference: this strong reference holds it until the call
            # has ended, so the check and the call have the same source
            *TypeScriptActionDataProviderBase src = prov ? NOTHING : getSource();
            # a tenant's field whose provider is gone: no call can be made for it, and the declared type is left
            if (!prov && tenant_field && !src) {
                return QoreDataField::getType();
            }
            # the call of the provider in context or of the provider that the field was created for, as a call
            # registered for a sandboxed caller is kept in its own provider (qoretechnologies/qore#7185)
            hash<AsyncCallInfo> call = own_calls{attr.dynamic_type}
                ?? TsaiProcessState::findCall(prov ?? src ?? fctx, attr.dynamic_type);
            try {
                auto res;
                if (prov) {
                    res = prov.getAsyncValueWithCache(call, {
                        "prov": prov.uniqueHash(),
                        "key": sprintf("dynamic-type-%s", attr.dynamic_type),
                    } + own_key, prov.getCallContextInfo(TSAI::getDataContext()));
                } else {
                    res = TypeScriptActionDataProviderBase::getAsyncValueArgs(src, call, NOTHING, {
                        "key": sprintf("dynamic-type-%s", attr.dynamic_type),
                    } + own_key);
                }
                if (res) {
                    AnswerFunctionsHelper afh();
                    return TypeScriptActionInterface::getType(name, res, attr.required, NOTHING, prov);
                }
            } catch (hash<ExceptionInfo> ex) {
                TSAI::error("Failed to retrieve dynamic type for field %y: %y: %s", name, call.label,
                    TSAI::getExceptionText(ex));
            }
        }
        return QoreDataField::getType();
    }

    #! Returns the provider that the field was created for, as the source of a call made without a provider in context
    /** A call that a sandboxed caller's provider registered is kept in that provider (see
        TsaiProcessState::findCall()), so its call is made with the provider as its source: the provider of a tenant
        makes its calls for a tenant's connection or not at all (TenantActionRunner::dispatchTrusted()), and its
        answers are not kept in the cache
    */
    private:internal *TypeScriptActionDataProviderBase getSource() {
        # the weak reference is read once: the provider can be gone between a check and a cast of a second read
        *ActionFunctionContext ctx = fctx;
        if (ctx instanceof TypeScriptActionDataProviderBase) {
            return cast<TypeScriptActionDataProviderBase>(ctx);
        }
    }

    #! Returns the declared fallback type without invoking a context-dependent dynamic type callback
    /** Used by presentation catalog extraction, which must remain deterministic and connection-free.
        @return the static fallback type declared by the producer

        @par Example
        Inspect a field for a release catalog without invoking its dynamic type callback:
        @code{.py}
AbstractDataProviderType declared_type = field.getDeclaredType();
        @endcode

        @since %TypeScriptActionInterface 1.1
    */
    AbstractDataProviderType getDeclaredType() {
        return QoreDataField::getType();
    }

    #! Get default value, if any
    auto getDefaultValue() {
        # static metadata, such as the data provider index, never depends on a call context
        if (attr.get_default_value.val() && !DataProviderStaticMetadataHelper::get()) {
            *TypeScriptActionDataProviderBase prov = ActionProviderContextHelper::get();
            # see getType()
            *TypeScriptActionDataProviderBase src = prov ? NOTHING : getSource();
            if (!prov && tenant_field && !src) {
                return QoreDataField::getDefaultValue();
            }
            # see getType()
            hash<AsyncCallInfo> call = own_calls{attr.get_default_value}
                ?? TsaiProcessState::findCall(prov ?? src ?? fctx, attr.get_default_value);
            try {
                if (prov) {
                    return prov.getAsyncValueWithCache(call, {
                        "prov": prov.uniqueHash(),
                        "key": sprintf("default-value-%s", attr.get_default_value),
                    } + own_key, prov.getCallContextInfo(TSAI::getDataContext()));
                } else {
                    return TypeScriptActionDataProviderBase::getAsyncValueArgs(src, call, NOTHING, {
                        "key": sprintf("default-value-%s", attr.get_default_value),
                    } + own_key);
                }
            } catch (hash<ExceptionInfo> ex) {
                TSAI::error("Failed to retrieve default value for field %y: %y: %s", name, call.label,
                    TSAI::getExceptionText(ex));
            }
        }
        return QoreDataField::getDefaultValue();
    }
}
}
