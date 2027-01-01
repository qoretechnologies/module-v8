# -*- mode: qore; indent-tabs-mode: nil -*-
#! Qore TypeScriptActionInterface module definition

/*  TypeScriptActionApiWithSchemaDataProvider.qc Copyright 2024 - 2026 Qore Technologies, s.r.o.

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
#! Generic API data provider for TypeScript actions based on a REST schema (Swagger 2.0 or OpenAPI 3.0/3.1)
public class TypeScriptActionApiWithSchemaDataProvider inherits TypeScriptActionApiDataProvider {
    public {
        #! Provider info
        const ProviderInfo = <DataProviderInfo>{
            "type": "TypeScriptActionApiWithSchemaDataProvider",
            "supports_request": True,
        };

        #! Provider summary info
        const ProviderSummaryInfo = cast<hash<DataProviderSummaryInfo>>(ProviderInfo{
            AbstractDataProvider::DataProviderSummaryInfoKeys
        });
    }

    private {
        #! Optional REST schema label
        *string rest_schema;

        #! REST schema path
        string schema_path;


        #! Path vars
        *hash<string, bool> path_vars;

        #! Independent path vars
        *hash<string, bool> independent_path_vars;

        #! Path vars whose value is encoded twice if it begins with "/" or contains "//"
        *hash<string, bool> double_encoded_path_vars;

        #! Info on flattened response types: top-level key -> actual location
        #hash<string, list<string>> resmap;

        #! If the response only has a body key
        bool res_only_body;

        #! Whether to include response headers in the response (default: True for backwards compatibility)
        bool include_response_headers = True;

        #! The action's own time limit, if any
        *date request_timeout;

        #! Connection to REST schema path option map
        *hash<string, string> conn_opt_map;

        #! Query option set
        *hash<string, bool> query_set;

        #! Request type created? Set only when the type is complete, after everything that belongs to it
        bool request_type_done;

        #! Response type created? Set only when the type is complete, after everything that belongs to it
        bool response_type_done;

        #! Saved option override info
        *hash<auto> override_options_save;

        #! Saved ignore options list
        *list<auto> ignore_options_save;

        #! Saved action attributes
        *hash<auto> action_save;

        #! Request key for static request info
        string request_key;
    }

    # the provider of the schema is process-wide, and the type and request information that every caller shares is
    # not visible to a subclass, which could use the lock or read the information of other callers
    # (qoretechnologies/qore#7185)
    private:internal {
        #! API data provider
        RestSchemaRequestDataProvider prov;

        #! Global request type info per action for dynamic types: app-action -> type info
        static hash<string, hash<TypeProviderInfo>> grtmap = {};

        #! Held to change @ref grtmap, @ref reqmap and @ref rreqmap; no other lock is taken while it is held
        static Mutex type_map_lock();

        #! Info on flattened request types: request key -> top-level key -> actual location
        static hash<string, *hash<string, list<string>>> reqmap = {};

        #! Reverse map for flattened request types: request key -> dotted location -> top-level key
        static hash<string, *hash<string, string>> rreqmap = {};

        #! Mutex for global request type info; held while a request type is built
        /** A reader that comes while the type is built waits here.  The locks of the app's schema and @ref provlock
            can be taken while it is held, never the other way around
        */
        static Mutex gtlock();

        #! The state of this provider from before the request type is built; set only while it is built
        /** A build that fails is undone with it, and a copy that is made while the type is built starts from it
        */
        *hash<auto> before_request_type;

        #! The registration of the action, which all copies of the registered provider share
        ActionRegistration registration();

        #! The request-key maps of this provider: top-level key -> actual location
        /** The process-wide maps (@ref reqmap, @ref rreqmap) are set with the type, only by trusted code and the
            module's registration of the app (qoretechnologies/qore#7185)
        */
        *hash<string, list<string>> own_reqmap;

        #! The reverse request-key map of this provider: dotted location -> top-level key; see @ref own_reqmap
        *hash<string, string> own_rreqmap;

        #! True if @ref prov is this provider's own copy of the shared schema request provider
        /** The request provider of an API path is shared by every provider of the path; a provider that needs a
            setting of its own (the request type check) uses a copy, which shares the schema and its types
            (qoretechnologies/qore#7185)
        */
        bool own_prov = False;

        #! Lock for setting @ref prov the first time: host callers on several threads can share this provider
        /** Taken only to store the finished request provider; no other code is called while it is held
        */
        static Mutex provlock();

        #! Gives removeRequestType() to the module's own code
        static bool internal_set = TsaiProcessState::setInternal({
            "removeRequestType": \TypeScriptActionApiWithSchemaDataProvider::removeRequestType(),
        });
    }

    # the calls of the app are not readable by subclasses (qoretechnologies/qore#6749)
    private:internal {
        #! Code to convert the request data given by the user to the request data required by the API
        *hash<AsyncCallInfo> request_data_converter;

        #! Code to convert the response data provided by the API to the response data for the user
        *hash<AsyncCallInfo> response_data_converter;
    }

    private:internal {
        #! The builds that run, by "<app>-<action>"; see startRequestTypeBuild()
        static hash<string, Counter> request_type_builds;

        #! Held to look up, add or remove an entry of @ref request_type_builds, never during a build
        static Mutex request_type_build_lock();

        #! Runs startRequestTypeBuild() as the module's own code for any caller
        static code start_request_type_build
            = SandboxManager::createTrustedBuildCall(\TypeScriptActionApiWithSchemaDataProvider::startRequestTypeBuild());

        #! Runs buildRequestTypeIntern() as the module's own code for any caller
        static code build_request_type
            = SandboxManager::createTrustedBuildCall(\TypeScriptActionApiWithSchemaDataProvider::buildRequestTypeIntern());
    }

    #! Creates the object from the arguments
    constructor(reference<hash<auto>> action, string schema_path, *hash<AsyncCallInfo> api,
            *hash<string, bool> path_vars, *hash<string, bool> independent_path_vars,
            *hash<string, string> conn_opt_map, *hash<auto> override_options, *softlist<auto> ignore_options,
            ActionFunctionContext fctx, *hash<AsyncCallInfo> get_dynamic_request_type,
            *hash<AsyncCallInfo> get_dynamic_response_type, *hash<AsyncCallInfo> request_data_converter,
            *hash<AsyncCallInfo> response_data_converter, *AbstractDataProviderType request_type,
            *AbstractDataProviderType response_type, bool include_response_headers = True,
            *hash<string, bool> double_encoded_path_vars, *date request_timeout)
            : TypeScriptActionApiDataProvider(action.action, api, fctx, get_dynamic_request_type,
            get_dynamic_response_type) {
        self.include_response_headers = include_response_headers;
        self.rest_schema = remove action.openapi_schema;
        schema_path =~ s/^\///;
        self.schema_path = schema_path;
        self.path_vars = path_vars;
        self.double_encoded_path_vars = double_encoded_path_vars;
        self.request_timeout = request_timeout;
        self.conn_opt_map = conn_opt_map;
        self.request_data_converter = request_data_converter;
        self.response_data_converter = response_data_converter;
        if (conn_opt_map) {
            query_set = map {$1: True}, conn_opt_map.iterator();
        }
        # if we need to override options, we do it now, so that action options reflect the requested changes
        if (override_options) {
            action_save = action;
            override_options_save = override_options;
            # remove options, as they will be processed on demand
            action -= "options";
            action.get_dynamic_options = sub (reference<hash<DataProviderActionInfo>> info) {
                if (!request_type_done) {
                    NoIoHelper nih();
                    createRequestType();
                }
                info += action_save;
                if (request_type_info.type && (*hash<string, AbstractDataField> fields =
                    request_type_info.type.getFields())) {
                    info.options = DataProviderActionCatalog::getActionOptionFromFields(fields) - ignore_options;
                }
            };
        } else if (ignore_options) {
            ignore_options_save = ignore_options;
        }
        if (request_type) {
            if (override_options) {
                throw "ACTION-ERROR", sprintf("@%s/%s: Cannot provide a request type and override options in the "
                    "same action", action.app, action.action);
            }
            if (get_dynamic_request_type) {
                throw "ACTION-ERROR", sprintf("@%s/%s: Cannot provide a request type and a "
                    "`get_dynamic_request_type()` function in the same action", action.app, action.action);
            }
            request_type_done = True;
            # the global map is changed only by the module's registration of the app or by trusted code
            # (qoretechnologies/qore#7185)
            if (TsaiProcessState::canChangeProcessState()) {
                storeRequestType(sprintf("%s-%s", action.app, action.action), request_type);
            }
            request_type_info.type = request_type;
        } else if (!override_options && !action.options) {
            NoIoHelper nih();
            createRequestType();
            if (request_type_info.type && (*hash<string, AbstractDataField> fields =
                request_type_info.type.getFields())) {
                action.options = DataProviderActionCatalog::getActionOptionFromFields(fields);
            }
        }
        if (response_type) {
            if (get_dynamic_response_type) {
                throw "ACTION-ERROR", sprintf("@%s/%s: Cannot provide a response type and a "
                    "`get_dynamic_response_type()` function in the same action", action.app, action.action);
            }
            response_type_done = True;
            response_type_info.type = response_type;
        }
    }

    #! Copies the object
    /** A copy that is made while another thread builds the request type gets nothing of the unfinished build
    */
    copy() {
        if (!before_request_type) {
            return;
        }
        if (!request_type_done) {
            undoRequestType();
            # what is restored is the host's
            if (!SandboxManager::isProcessWideRegistrationAllowed()) {
                omap = TsaiProcessState::callsForCaller(omap);
                eomap = TsaiProcessState::callsForCaller(eomap);
                dmap = TsaiProcessState::callsForCaller(dmap);
                drmap = TsaiProcessState::callsForCaller(drmap);
                dtmap = TsaiProcessState::callsForCaller(dtmap);
                dvmap = TsaiProcessState::callsForCaller(dvmap);
                request_type_info.type = TsaiProcessState::typeForCaller(request_type_info.type);
                if (request_type_info.get_dynamic_type) {
                    request_type_info.get_dynamic_type.post_processing = NOTHING;
                }
            }
        }
        remove before_request_type;
    }

    #! Initialize data provider if necessary
    init() {
        if (override_options_save && !request_type_done) {
            NoIoHelper nih();
            createRequestType();
        }
    }

    # returns True if a dynamic type was generated
    static *bool overrideOptionType(string path, hash<auto> action, AbstractDataProviderType type, list<string> l,
            *hash<auto> type_hash, string k, *ActionFunctionContext fctx) {
        string key = shift l;
        HashDataType t;
        *hash<string, AbstractDataField> fields;
        ListDataType lt;
        if (type instanceof HashDataType) {
            t = cast<HashDataType>(type);
            fields = t.getFields();
        } else if ((type instanceof ListDataType) && (*AbstractDataProviderType et = type.getElementType())
            && (et instanceof HashDataType)) {
            lt = cast<ListDataType>(type);
            t = cast<HashDataType>(et);
            fields = et.getFields();
        }
        *AbstractDataField f = fields{key};
        if (!f) {
            f = new QoreDataField({
                "name": key,
                "type": new HashDataType(),
            });
            t.addField(f);
        } else if (!(f instanceof QoreDataField)) {
            throw "OPTION-OVERRIDE-ERROR", sprintf("App %y action %y cannot override field %y in %y of class %y; "
                "expecting \"QoreDataField\"", action.app, action.action, key, k, f.className());
        }
        if (l) {
            AbstractDataProviderType ftype = f.getType();
            *bool rv = overrideOptionType(path, action, ftype, l, type_hash, k, fctx);
            if (rv && !ftype.getTags().dynamic) {
                ftype.setDynamicTag();
            }
            return rv;
        }

        # update field
        QoreDataField qdf = cast<QoreDataField>(f);
        hash<auto> info += qdf.getConfigInfo();
        # make sure and save "attr"
        *hash<auto> attr = info.attr;

        AbstractDataProviderType field_type;

        *bool req = remove type_hash.required;
        if (exists (auto tdesc = remove type_hash.type)) {
            field_type = TypeScriptActionInterface::getType(path, tdesc,
                req ?? info.attr.required ?? qdf.isMandatory(), NOTHING, fctx);
        } else if (exists req) {
            field_type = qdf.getType();
            if (req) {
                if (field_type.isOrNothingType()) {
                    field_type = field_type.getMandatoryType();
                }
            } else {
                if (field_type.isMandatory()) {
                    field_type = field_type.getOrNothingType();
                }
            }
        }

        info += TypeScriptActionInterface::getFieldHash(path, info.name, field_type ?? qdf.getType(), \type_hash, req,
            fctx);
        if (attr) {
            info.attr += attr;
        }
        #printf("Editing %y -> %y\n", key, info);

        if (type_hash) {
            throw "OPTION-OVERRIDE-ERROR", sprintf("App %y action %y cannot override field %y in %y with unknown "
                "keys: %y", action.app, action.action, key, k, keys type_hash);
        }
        TypeScriptDataField new_field;
        {
            on_error rethrow $1.err, sprintf("%s (field: %y type: %y attributes: %y)", $1.desc, key,
                info.type.getName(), keys info);
            try {
                new_field = new TypeScriptDataField(info, fctx);
            } catch (hash<ExceptionInfo> ex) {
                TSAI::rethrowTypeError(ex);
            }
        }
        t.addOrReplaceField(new_field);
        #printf("Edited %y (%s) => %y mandatory: %y av: %y (parent %y)\n", key, t.getFields(){key}.uniqueHash(),
        #    t.getFields(){key}.getType().className(), t.getFields(){key}.isMandatory(),
        #    t.getFields(){key}.getAllowedValues(), t.className());
        if (info.attr.dynamic) {
            t.setDynamicTag();
        }
        return info.attr.dynamic;
    }

    #! "Normalizes" the request and response for testing if necessary
    auto makeNormalizedRequest(auto req, *hash<auto> request_options) {
        if (!request_type_done) {
            NoIoHelper nih();
            createRequestType();
        }
        if ((*hash<string, list<string>> rm = getReqMap()) && req) {
            hash<auto> req0;
            map req0{$1.key} = $1.value, (
                map findNormalizedValue(req, $1.value, $1.key), rm.pairIterator()
            ), $1;
            map remove req{$1[0]}, rm.iterator();
            map req0{$1.key} = $1.value, req.pairIterator(), !exists req0{$1.key};
            req = req0;
        }
        auto rv = doRequest(req, request_options);
        if (res_only_body) {
            rv.body = remove rv;
        }
        return rv;
    }

    #! Makes a request and returns the response
    /** @param req the request to serialize and make according to the request type
        @param request_options the request options; will be processed by validateRequestOptions()

        @return the response to the request

        @throw INVALID-OPERATION the data provider does not support the request API
        @throw INVALID-REQUEST the request argument provided do not match the expected request type
        @throw RESPONSE-CONVERSION-ERROR the service has answered a request that can have changed something, but the
        app's function that converts the answer failed or could not be run; the request must not be repeated without a
        check of the service. The argument has the keys \c status_code, \c id (the ID in the answer, if it is a number
        of at most 20 digits) and \c err (the code of the original error). After a request that only reads, such as
        \c GET, the original error is raised
    */
    auto doRequest(auto req, *hash<auto> request_options) {
        DataProviderContextHelper apch(self);
        return TypeScriptActionApiDataProvider::doRequest(req, request_options);
    }

    #! Returns action options corresponding to the request type with the given request data, if possible
    /** @param req sample request data that can be used to determine the final type

        @return action options corresponding to the request type

        @note This API is meant to provide information about request data types that can depend on the call data
    */
    *hash<string, hash<ActionOptionInfo>> tryGetActionOptionsFromRequestTypeWithData(auto req) {
        DataProviderContextHelper apch(self);
        return TypeScriptActionApiDataProvider::tryGetActionOptionsFromRequestTypeWithData(req);
    }

    #! Returns action options corresponding to the given option data
    *hash<string, hash<ActionOptionInfo>> tryGetActionOptionsWithOptions(hash<DataProviderActionInfo> action,
            *hash<auto> options) {
        TSAI::debug("TypeScriptActionApiWithSchemaDataProvider::tryGetActionOptionsWithOptions() @%s/%s conn: %y "
            "opts: %y", action.app, action.action, conn ? conn.getName() : "n/a",
            TypeScriptProxy::valueNames(options));
        DataProviderContextHelper apch(self);
        return TypeScriptActionApiDataProvider::tryGetActionOptionsWithOptions(action, options);
    }

    private *bool overrideOptions(HashDataType type) {
        *bool do_not_cache;
        *hash<string, AbstractDataField> fields = type.getFields();
        foreach hash<auto> i in (override_options_save.pairIterator()) {
            # find option to update
            string k = own_rreqmap{i.key} ?? rreqmap{request_key}{i.key} ?? i.key;
            list<string> l = k.split(".");
            string key = l[0];

            *AbstractDataField f = fields{key};
            if (!f) {
                on_error rethrow $1.err, sprintf("%s (while add new field %y in %y for type %y; existing fields: %y)",
                    $1.desc, key, i.key, type.getName(), keys fields);

                if (TsaiProcessState::Internal.getOptionFunctions(\action_save, self, i.key, \i.value, True)
                    && !do_not_cache) {
                    do_not_cache = True;
                }
                OverrideOptionHelper ooh(i.key);
                if (l.size() > 1) {
                    overrideOptionType("option", type, l, i.value, k);
                    continue;
                }

                type.addField(TypeScriptActionInterface::getField("option", key, i.value, self));
                if (i.value.depends_on) {
                    TypeScriptActionInterface::checkFieldDependencies(type);
                }
                if (i.value.depends_on) {
                    depmap{key} = map {$1: True}, i.value.depends_on;
                }
                if (prov.getName() != "GET") {
                    setReqMap(key, ("body",));
                } else {
                    setReqMap(key, ("query",));
                }
            } else {
                on_error rethrow $1.err, sprintf("%s (while overriding existing option %y in %y for type %y)",
                    $1.desc, key, i.key, type.getName());

                if (!(f instanceof QoreDataField)) {
                    throw "OPTION-OVERRIDE-ERROR", sprintf("App %y action %y option %y: cannot override %s; "
                        "expecting \"QoreDataField\"", action_save.app, action_save.action, key, f.className());
                }
                if (l.size() == 1) {
                    if (TsaiProcessState::Internal.getOptionFunctions(\action_save, self, i.key, \i.value, True)
                        && !do_not_cache) {
                        do_not_cache = True;
                    }
                }
                OverrideOptionHelper ooh(i.key);
                if (overrideOptionType("option", type, l, i.value, k) && !do_not_cache) {
                    do_not_cache = True;
                }
                if (l.size() == 1 && (*list<auto> dl = i.value.depends_on)) {
                    depmap{l[0]} = map {$1: True}, dl;
                }
            }
        }
    }

    private *bool overrideOptionType(string path, AbstractDataProviderType type, list<string> l, hash<auto> type_hash,
            string k) {
        return TypeScriptActionApiWithSchemaDataProvider::overrideOptionType(path, action_save, type, l, type_hash, k,
            self);
    }

    #! Returns the request type for this API
    /** @return the request type for this API
    */
    private *DataProvider::AbstractDataProviderType getRequestTypeImpl() {
        if (!request_type_done) {
            createRequestType();
        }
        return TsaiProcessState::typeForCaller(request_type_info.type);
    }

    #! Returns the response type for this API
    /** @return the response type for this API
    */
    private *DataProvider::AbstractDataProviderType getResponseTypeImpl() {
        if (!response_type_done) {
            createResponseType();
        }
        return TsaiProcessState::typeForCaller(response_type_info.type);
    }

    #! Creates the request type for this API
    /** If the type cannot be created, the exception is raised and the provider is left as it was, so that the next
        reader creates the type; a provider without a request type therefore means that the action has none
    */
    private createRequestType() {
        if (request_type_done) {
            return;
        }

        checkDataProviderIntern();

        # get type key
        request_key = sprintf("%s-%s", app, action);

        # the type is built once for every caller, as the module's own code, also when code in a sandbox reads it first
        # (qoretechnologies/qore#9872); when it cannot be built, the build below gives this caller the error.  A thread
        # that holds the lock must not wait for the thread of the build
        if (!getStoredType(request_key) && !TsaiProcessState::canChangeProcessState() && !gtlock.lockOwner()) {
            TypeScriptActionApiWithSchemaDataProvider::buildSharedRequestType(app, action);
        }

        # check global map unlocked
        if (!checkRequestType(request_key)) {
            # check again in the lock
            gtlock.lock();
            on_exit gtlock.unlock();

            # another thread may have built the type of this provider in the meantime
            if (!request_type_done && !checkRequestType(request_key)) {
                buildRequestType();
            }
        }
        request_type_done = True;
    }

    #! Builds the request type of an action in the action's process-wide provider, as the module's own code
    /** The caller gets nothing from the build: it uses the type as it does when trusted code read it first.  An error
        is not raised here: the caller then builds the type for itself, and gets its own error

        @param app the name of the app
        @param action the name of the action
    */
    private:internal static buildSharedRequestType(string app, string action) {
        # the wait is the caller's own, not part of the trusted call: whatever stops the caller ends it
        Counter done = call_function(start_request_type_build, app, action);
        done.waitForZero();
    }

    #! Starts the build in a thread of its own, or finds the one that runs
    /** Run only through @ref start_request_type_build.

        The build has a thread of its own so that it goes on for the other callers when the caller that started it is
        stopped, which ends only that caller's wait.  The names are the only data of the caller.

        One thread builds the type of an action: callers that come while it runs wait for the same build, so stopped
        callers leave at most one thread for each action

        @return a counter that is zero when the build has ended
    */
    private:internal static Counter startRequestTypeBuild(string app, string action) {
        string key = app + "-" + action;
        AutoLock al(request_type_build_lock);
        if (*Counter running = request_type_builds{key}) {
            return running;
        }
        Counter done(1);
        request_type_builds{key} = done;
        on_error remove request_type_builds{key};
        background sub () {
            on_exit {
                # not ended by a cancellation of this thread: the readers of the type wait for the build
                on_exit done.dec();
                defer_thread_cancel(sub () {
                    AutoLock al1(request_type_build_lock);
                    remove request_type_builds{key};
                });
            }
            try {
                # a thread that is started for a restricted caller is restricted too, but not the module's own code
                call_function(build_request_type, app, action);
            } catch (hash<ExceptionInfo> ex) {
                TSAI::debug("app %y action %y: cannot build the request type: %s", app, action, TSAI::getErrorLine(ex));
            }
        }();
        return done;
    }

    #! Builds the type; run only through @ref build_request_type
    private:internal static buildRequestTypeIntern(string app, string action) {
        TsaiProcessState::Internal.appBuildRequestType(app, action);
    }

    #! Returns the type that is kept for the process, if it was built for the same registration of the action
    /** An app can be removed and registered again under its name with another schema, while providers of the old
        one are still used
    */
    private:internal *hash<TypeProviderInfo> getStoredType(string key) {
        *hash<TypeProviderInfo> info = grtmap{key};
        return info && cast<TypeScriptActionApiWithSchemaDataProvider>(info.prov).registration == registration
            ? info
            : NOTHING;
    }

    #! Keeps the type and its request-key maps for the process, unless the action was removed in the meantime
    private:internal storeRequestType(string key, *AbstractDataProviderType type) {
        AutoLock al(type_map_lock);
        if (!registration.removed) {
            grtmap{key} = <TypeProviderInfo>{
                "type": type,
                "prov": self,
            };
            reqmap{key} = own_reqmap;
            rreqmap{key} = own_rreqmap;
        }
    }

    #! Removes what is kept for the process of the type of an action that is removed
    /** A build that runs, or a provider that is still used, does not store its type any more
    */
    private:internal static removeRequestType(TypeScriptActionApiWithSchemaDataProvider prov) {
        AutoLock al(type_map_lock);
        prov.registration.removed = True;
        foreach string key in (keys grtmap) {
            if (cast<TypeScriptActionApiWithSchemaDataProvider>(grtmap{key}.prov).registration
                == prov.registration) {
                remove grtmap{key};
                remove reqmap{key};
                remove rreqmap{key};
            }
        }
    }

    #! Builds the request type, or leaves the provider as it was; @ref gtlock is held
    private:internal buildRequestType() {
        before_request_type = {
            "request_type_info": request_type_info,
            "prov": prov,
            "own_prov": own_prov,
            "action_save": action_save,
            "omap": omap,
            "eomap": eomap,
            "dmap": dmap,
            "drmap": drmap,
            "dtmap": dtmap,
            "dvmap": dvmap,
            "romap": romap,
            "reomap": reomap,
            "depmap": depmap,
            "own_reqmap": own_reqmap,
            "own_rreqmap": own_rreqmap,
        };
        {
            on_error {
                undoRequestType();
                remove before_request_type;
            }
            createRequestTypeIntern();
        }
        request_type_done = True;
        remove before_request_type;
    }

    #! Restores the state from before the request type was built
    private:internal undoRequestType() {
        hash<auto> h = before_request_type;
        request_type_info = h.request_type_info;
        prov = h.prov;
        own_prov = h.own_prov;
        action_save = h.action_save;
        omap = h.omap;
        eomap = h.eomap;
        dmap = h.dmap;
        drmap = h.drmap;
        dtmap = h.dtmap;
        dvmap = h.dvmap;
        romap = h.romap;
        reomap = h.reomap;
        depmap = h.depmap;
        own_reqmap = h.own_reqmap;
        own_rreqmap = h.own_rreqmap;
    }

    #! Checks the request type and merges any reference data maps from the source provider if found
    private *bool checkRequestType(string key) {
        if (*hash<TypeProviderInfo> info = getStoredType(key)) {
            TypeScriptActionApiWithSchemaDataProvider source
                = cast<TypeScriptActionApiWithSchemaDataProvider>(info.prov);
            request_type_info.type = TsaiProcessState::typeForCaller(info.type);
            # the maps belong to the type
            own_reqmap = source.own_reqmap;
            own_rreqmap = source.own_rreqmap;
            # the request provider of the provider that created the type: with its request type check setting
            if (*RestSchemaRequestDataProvider p = source.prov) {
                prov = p;
            }
            # the declared functions; those of an answer belong to the provider that got it (see AnswerFunctionsHelper)
            code declared = bool sub (hash<AsyncCallInfo> call) {
                return !AnswerFunctionsHelper::isAnswerKey(call.key);
            };
            map omap{$1.key} = $1.value, source.omap.pairIterator(), !omap{$1.key} && declared($1.value);
            map romap{$1.key} = $1.value, source.romap.pairIterator(), !romap{$1.key};
            # the other functions of the options are found by the names of the options too
            map eomap{$1.key} = $1.value, source.eomap.pairIterator(), !eomap{$1.key} && declared($1.value);
            map reomap{$1.key} = $1.value, source.reomap.pairIterator(), !reomap{$1.key};
            map dvmap{$1.key} = $1.value, source.dvmap.pairIterator(), !dvmap{$1.key} && declared($1.value);
            map dmap{$1.key} = $1.value, source.dmap.pairIterator(), !dmap{$1.key} && declared($1.value);
            # without the options that an option depends on, its function would be called before they are given
            map depmap{$1.key} = $1.value, source.depmap.pairIterator(), !depmap{$1.key};
            return True;
        }
    }

    #! Creates the request type for this API
    private createRequestTypeIntern() {
        request_type_info.type = prov.getRequestType();

        *hash<string, AbstractDataField> fields;
        if (request_type_info.type && (fields = request_type_info.type.getFields())
            && fields{ignore_options_save}) {
            fields -= ignore_options_save;
            request_type_info.type = request_type_info.type.copyWithFields(fields);
            # disable the request type check
            disableRequestTypeCheck();
        }

        if (fields) {
            HashDataType newreq;
            code check = sub (hash<string, AbstractDataField> fields, string key) {
                list<string> l = (key,);
                while (fields.size() == 1
                    && (*hash<string, AbstractDataField> f = fields.firstValue().getType().getFields())) {
                    l += fields.firstKey();
                    fields = f;
                }
                if (!newreq) {
                    newreq = new HashDataType(request_type_info.type.isOrNothingType() ? AutoHashOrNothingType : AutoHashType,
                        request_type_info.type.getName(), fields);
                } else if (fields) {
                    map newreq.addField($1), (fields = fields - (keys newreq.getFields())).iterator();
                }
                map setReqMap($1, l), keys fields;
            };
            bool stop;
            # process body args
            if (fields.body) {
                if (*hash<string, AbstractDataField> bf = fields.body.getType().getFields()) {
                    # move args to the top level
                    check(bf, "body");
                } else {
                    stop = True;
                }
            }
            if (!stop && fields.formData) {
                if (*hash<string, AbstractDataField> bf = fields.formData.getType().getFields()) {
                    # move args to the top level
                    check(bf, "formData");
                } else {
                    stop = True;
                }
            }
            # move query args to
            if (!stop && fields.query && (*hash<string, AbstractDataField> qf = fields.query.getType().getFields())) {
                check(qf, "query");
            }
            if (!stop && fields.header && (*hash<string, AbstractDataField> hf =
                fields.header.getType().getFields())) {
                check(hf, "header");
            }
            if (newreq) {
                request_type_info.type = newreq;
                fields = request_type_info.type.getFields();
            }
        }

        if (path_vars) {
            hash<string, AbstractDataField> path_fields = map {$1: new TypeScriptDataField({
                "name": $1,
                "type": AbstractDataProviderTypeMap."softstring",
                "desc": sprintf("URI path variable %y", $1),
                "attr": {
                    "preselected": True,
                    "required": True,
                },
            })}, keys path_vars, !query_set{$1};

            hash<string, bool> dm;
            foreach string path in (keys path_vars) {
                if (!independent_path_vars{path}) {
                    if (dm) {
                        depmap{path} = dm;
                    }
                    dm{path} = True;
                }
            }

            if (request_type_info.type) {
                if (!(request_type_info.type instanceof HashDataType)) {
                    string fname = "data";
                    int i;
                    while (path_vars{fname}) {
                        fname = sprintf("data-%d", ++i);
                    }
                    path_fields{fname} = new TypeScriptDataField({
                        "name": fname,
                        "type": request_type_info.type,
                        "desc": "API request type",
                    });
                } else {
                    # NOTE: here we assume that any fields in the request type with the same name as a path var
                    # represent the same value
                    path_fields += request_type_info.type.getFields() - keys path_vars;
                }
            }
            request_type_info.type = new HashDataType(AutoHashType, "RestRequestType", path_fields);
        }

        # do not cache dynamic types (types with get_dynamic_type() functions)
        *bool do_not_cache;
        # allow options to be updated
        if (override_options_save) {
            if (!request_type_info.type) {
                bool required = True;
                foreach hash<auto> v in (override_options_save.iterator()) {
                    if (!v.required) {
                        required = False;
                        break;
                    }
                }
                request_type_info.type = new HashDataType(required ? AutoHashType : AutoHashOrNothingType);
            } else if (!(request_type_info.type instanceof HashDataType)) {
                throw "ACTION-ERROR", sprintf("Cannot override options of app %y action %y with non-hash "
                    "request type %y", action_save.app, action_save.action, request_type_info.type.getName());
            }
            # Flattening reuses the schema's fields, including nested hash and list types.  Apply the action's
            # overrides to a private graph so no field referring to the action is attached to the published schema.
            hash<string, AbstractDataProviderType> done = {};
            request_type_info.type = TsaiProcessState::copyType(request_type_info.type, \done);
            do_not_cache = overrideOptions(cast<HashDataType>(request_type_info.type));
            disableRequestTypeCheck();
        }

        if (request_type_info.type && (fields = request_type_info.type.getFields())) {
            NoIoHelper nih();
            action_save.options = DataProviderActionCatalog::getActionOptionFromFields(fields);
            TypeScriptActionInterface::sortOptions({"name": action_save.app}, action_save, \action_save.options);

            if (depmap) {
                foreach hash<auto> i in (action_save.options.pairIterator()) {
                    if (path_vars{i.key}) {
                        if (*hash<auto> deps = depmap{i.key}) {
                            action_save.options{i.key}.depends_on = keys deps;
                        }
                    } else {
                        *hash<string, bool> dp = map {$1: True}, keys path_vars;
                        map dp{$1} = True, action_save.options{i.key}.depends_on;
                        if (dp) {
                            action_save.options{i.key}.depends_on = keys dp;
                        }
                    }
                }
            }
        }

        # a type with option functions is kept for every caller too: it holds only the keys of the functions, not their
        # results.  The allowed values are requested with the caller's connection each time, and TypeScriptDataField
        # gets a dynamic type or a default value when it is read; nothing of a caller is in the type
        # the global map is changed only by the module's registration of the app or by trusted code: a sandboxed
        # caller's copy keeps its type (qoretechnologies/qore#7185)
        if (!do_not_cache && TsaiProcessState::canChangeProcessState()) {
            storeRequestType(request_key, request_type_info.type);
        }
    }

    #! Creates the response type for this API
    /** If the type cannot be created, the exception is raised and the provider is left as it was, so that the next
        reader creates the type; a provider without a response type therefore means that the action has none
    */
    private createResponseType() {
        if (response_type_done) {
            return;
        }
        checkDataProviderIntern();
        *AbstractDataProviderType type = prov.getResponseType();
        # If include_response_headers is False, unwrap the body even when headers field is present
        # This allows apps to opt-out of the {body, headers} wrapper when the OpenAPI schema defines response headers
        bool only_body = False;
        if (type && (*hash<string, AbstractDataField> fields = type.getFields())
            && fields.body && (fields.size() == 1 || !include_response_headers)) {
            only_body = True;
            type = fields.body.getType();
        }
        # threads that create the type at the same time store the same result
        response_type_info.type = type;
        res_only_body = only_body;
        response_type_done = True;
    }

    #! Returns the request provider of the API's REST schema
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the provider is
        that of the process-wide REST schema provider of the app
    */
    AbstractDataProvider checkDataProvider() [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("get the REST schema provider of a TypeScript action");
        return checkDataProviderIntern();
    }

    #! Returns the request provider of the API's REST schema, for the module's own code
    private:internal AbstractDataProvider checkDataProviderIntern() {
        if (!prov) {
            on_error rethrow $1.err, sprintf("Error setting data provider from app %y action %y: %s (REST schema "
                "path: %y)", app, action, $1.desc, schema_path);

            AbstractDataProvider p = TsaiProcessState::Internal.getSchemaDataProvider(app, rest_schema)
                .getChildProviderPath(schema_path);
            if (!(p instanceof RestSchemaRequestDataProvider)) {
                throw "ACTION-ERROR", sprintf("App %y action %y: REST schema path %y is not an API endpoint (%s -> %y)", app,
                    action, schema_path, p.className(), p.getChildProviderNames());
            }
            RestSchemaRequestDataProvider rp = cast<RestSchemaRequestDataProvider>(p);
            bool own = False;
            if (override_options_save && !rp.getConsumes()) {
                # An action may supply a body that its schema did not declare. Give just this action JSON
                # serialization. The published operation belongs to all actions and cannot be changed.
                AbstractRestSchemaValidator schema = rp.getSchema();
                object paths = schema instanceof SwaggerSchema ? cast<SwaggerSchema>(schema).paths
                    : cast<OpenApi3Schema>(schema).paths;
                rp = new OwnOperationRequestDataProvider(schema, rp.tryGetRestClient(), rp.uri_path,
                    paths.match(rp.uri_path), rp.getOperation().copy());
                rp.setConsumes(MimeTypeJson);
                own = True;
            }
            # the provider is stored only when it is complete, and once: another thread may have been faster, and may
            # already have changed the settings of its provider
            AutoLock al(provlock);
            if (!prov) {
                own_prov = own;
                prov = rp;
            }
        }
        return prov;
    }

    #! Moves a value in a normalized position to the top of the request hash
    private static *hash<auto> findNormalizedValue(hash<auto> req, list<string> p, string k, int offset = 0) {
        if (req.typeCode() == NT_HASH && (auto nr = req{p[0]}) && (nr.typeCode() == NT_HASH)) {
            int left = p.size() - offset;
            if (left == 1) {
                if (nr.hasKey(k)) {
                    return {
                        "key": k,
                        "value": nr{k},
                    };
                }
                return;
            }

            if (left == 2) {
                if (nr{p[offset + 1]}.hasKey(k)) {
                    return {
                        "key": k,
                        "value": nr{p[offset + 1]}{k},
                    };
                }
                return;
            }

            if (left == 3) {
                if (nr{p[offset + 1]}{p[offset + 2]}.hasKey(k)) {
                    return {
                        "key": k,
                        "value": nr{p[offset + 1]}{p[offset + 2]}{k},
                    };
                }
                return;
            }

            return findNormalizedValue(nr, p, k, offset + 1);
        }
    }

    #! Makes a request and returns the response
    /** @param req the request to serialize and make according to the request type
        @param request_options the request options; will be processed by validateRequestOptions()

        @return the response to the request
    */
    private auto doRequestImpl(auto req, *hash<auto> request_options) {
        on_error rethrow $1.err, sprintf("%s (req: %y request_options: %y)", $1.desc,
            TypeScriptProxy::valueNames(req), TypeScriptProxy::valueNames(request_options));
        if (!api) {
            return makeSchemaRequest(req, request_options);
        }
        if (path_vars) {
            request_options.path_vars = remove req{keys path_vars};
            if (conn_opt_map) {
                *hash<auto> opts = conn.getRealOptions();
                map request_options.path_vars{$1.value} = opts{$1.key}, conn_opt_map.pairIterator(),
                    path_vars{$1.value};
            }
        }
        map fixOptimizedValue(\req, $1.value, $1.key, remove req{$1.key}), getReqMap().pairIterator(),
            req.hasKey($1.key);
        return getAsyncValue(api, req, request_options, getCallContextInfo());
    }

    #! Makes a request and returns the response
    /** @param req the request to serialize and make according to the request type
        @param request_options the request options; will be processed by validateRequestOptions()

        The request, with the receipt of the answer, has the time limit of the caller's other calls: for the host's
        code, that of the action (\c io_timeout_secs) or else TypeScriptActionInterface::setCallTimeout(), and for a
        tenant's code, the end of its call or else TsTenantLimits::max_timeout.  A login of the connection before it has
        the limits of its client, and a function of the app that converts the request or the answer has the time limit
        of such a call

        @return the response to the request

        @throw REQUEST-TIMEOUT-ERROR the request reached its time limit; for a tenant's code, the error is
        \c TS-TENANT-TIMEOUT.  The argument has the keys \c timeout_ms and \c may_have_completed, which is @ref False
        only for a request that only reads, or that was not sent as no time was left for it: otherwise the service can
        have carried out the request
    */
    private auto makeSchemaRequest(auto req, *hash<auto> request_options) {
        TsaiProcessState::Internal.baseCheckCallerAccess(self);
        if ((request_data_converter || response_data_converter || hasConnectionUpdate(req))
            && !TsaiProcessState::Internal.runnerIsHostCaller()) {
            # code that may not run the app's code is refused before the login of the connection is renewed and before
            # the service acts, not when its answer is converted
            TenantActionRunner::checkDispatchAccess();
        }
        checkDataProviderIntern();
        # a new client of the connection for each call, as it can have outdated auth info; it is given to the
        # schema's request provider with the call, which is shared by every provider and connection of the API path
        # and is never changed for a call, so that concurrent calls cannot use each other's client and credentials
        # (qoretechnologies/qore#7185)
        #
        # the client, its address and the values of the request are for the same connection, also if the provider gets
        # another one meanwhile
        RestConnection conn = self.conn;
        RestClient client = cast<RestClient>(TenantActionRunner::getConnectionClient(conn, False, True, self));
        # it can have logged in: a function of the app that is refused from here on does not say that nothing happened
        TenantClientScope client_scope();
        on_exit delete client_scope;
        if (req && req.typeCode() == NT_HASH) {
            checkUpdateRestOptions(client, req, conn);
        }
        if (exists (*string base_path = conn.orig_opts.openapi_base_path ?? conn.orig_opts.swagger_base_path)) {
            request_options.base_path = base_path;
        }
        if (path_vars) {
            if (conn_opt_map) {
                *hash<auto> opts = conn.getRealOptions();
                map request_options.path_vars{$1.value} = opts{$1.key}, conn_opt_map.pairIterator(),
                    path_vars{$1.value};
            }
            if (*hash<auto> vars = req{keys path_vars}) {
                req -= keys path_vars;
                request_options.path_vars += vars;
            }
            # the schema's request provider encodes each value once when it sends the request
            map request_options.path_vars{$1} = encode_url(request_options.path_vars{$1}, True),
                keys double_encoded_path_vars, needsDoubleEncoding(request_options.path_vars{$1});
        }

        hash<auto> req0 = {};
        *hash<string, list<string>> rm = getReqMap();
        debug("Action options for action %y: %y reqmap: %y", getName(), TypeScriptProxy::valueNames(req), rm);
        map fixOptimizedValue(\req0, $1.value, $1.key, remove req{$1.key}), rm.pairIterator(), req.hasKey($1.key);
        map req0{$1.key} = $1.value, req.pairIterator(), !req0.hasKey($1.key);
        req = req0;
        debug("REST request for action %y: %y", getName(), TypeScriptProxy::valueNames(req));

        *hash<DataContextInfo> ctxinfo;
        if (request_data_converter) {
            ctxinfo = getConnectionContextInfo(conn);
            req = getAsyncValue(request_data_converter, req, ctxinfo);
            debug("REST request for action after conversion %y: %y", getName(), TypeScriptProxy::valueNames(req));
        }

        auto rv;
        {
            # The schema provider encodes path variables and query values. The request's freshly acquired
            # synchronous client must send those octets unchanged; restore its policy even on failure.
            bool encoded = client.setPreEncodedUrls(True);
            on_exit client.setPreEncodedUrls(encoded);
            # the time without data has a limit in the client; this is the one for the whole request
            int limit = TsaiProcessState::Internal.runnerGetRequestTime(request_timeout);
            if (limit <= 0) {
                throwRequestTimeout(limit, False);
            }
            CancellationScope scope(limit, "the request reached its time limit");
            try {
                rv = prov.doRequest(req, request_options + {"rest_client": client} +
                    (response_data_converter
                        ? {"include_response_headers": True}
                        : NOTHING
                    )
                );
                scope.release();
            } catch (hash<ExceptionInfo> ex) {
                # any other cancellation goes on as it is
                if (!scope.isOwn(ex)) {
                    rethrow;
                }
                scope.release();
                throwRequestTimeout(limit, True, !DataProviderReadOnlyHttpMethods{prov.getMethod().upr()});
            }
        }
        if (!response_data_converter) {
            return res_only_body ? rv.body : rv;
        }
        # the service has answered: from here to the return, no error of a request that can have changed something may
        # look like one of the request, which a caller could repeat
        auto answer = rv;
        try {
            if (!ctxinfo) {
                ctxinfo = getConnectionContextInfo(conn);
            }
            rv = getAsyncValue(response_data_converter, rv, ctxinfo);
            debug("REST response for action after conversion %y: %y", getName(), TypeScriptProxy::valueNames(rv));
            return res_only_body ? rv.body : rv;
        } catch (hash<ExceptionInfo> ex) {
            # a request that only reads can be repeated
            if (DataProviderReadOnlyHttpMethods{prov.getMethod().upr()}) {
                if (ex.err == TenantActionRunner::ErrorUnsupported) {
                    rethrow ex.err, ex.desc, countRequest(ex.err, ex.arg);
                }
                # the same error, as a CancellationScope of the caller knows its cancellation by it
                rethrow;
            }
            hash<auto> err = getAnsweredError(answer, ex);
            rethrow err.err, err.desc, err.arg;
        }
    }

    #! Raises the error of a request that reached its time limit
    /** @param limit the limit in milliseconds
        @param sent @ref False if the request was not sent, as no time was left for it
        @param writes @ref True if the request was sent and does not only read
    */
    private:internal throwRequestTimeout(int limit, bool sent, bool writes = False) {
        bool tenant = TenantActionRunner::isTenantCode() || exists _tenant_call;
        throw tenant ? TenantActionRunner::ErrorTimeout : "REQUEST-TIMEOUT-ERROR",
            sent
                ? sprintf("the request of app %y action %y was ended: it exceeded its time limit of %dms%s", app,
                    getName(), limit, writes
                        ? "; the service may have carried it out: check the service before the action is repeated"
                        : "")
                : sprintf("the request of app %y action %y was not sent: no time was left for it", app, getName()),
            {"timeout_ms": limit, "may_have_completed": writes} + (tenant ? {"binding": "module"} : {});
    }

    #! Returns the error for a request that the service has answered, when its answer cannot be given to the caller
    /** @param answer the answer of the service
        @param ex the error after the answer

        @return the keys \c err, \c desc and \c arg of the error to raise: the code is \c RESPONSE-CONVERSION-ERROR,
        except for an error that stops the running code and for the errors of the calls of tenants (\c TS-TENANT-*),
        which keep their code; the argument has no \c alterr key, and that of \c RESPONSE-CONVERSION-ERROR has the key
        \c may_have_completed with @ref True
    */
    private:internal static hash<auto> getAnsweredError(auto answer, hash<ExceptionInfo> ex) {
        # the text for a log: that of the caller can have the data of a response, and a log does not remove it from an
        # error with another code.  It is made without a deferral, as it can read an error object of the app; in a
        # stopped thread it can have the codes only
        string text = TSAI::getErrorLine(ex);
        # also when the thread is cancelled: the caller must learn that the service has answered
        return defer_thread_cancel(
            \TypeScriptActionApiWithSchemaDataProvider::makeAnsweredError(), answer, ex, text
        );
    }

    #! Makes the error of getAnsweredError() from plain data, without calling code of an app
    /** @param answer the answer of the service
        @param ex the error after the answer
        @param text the text of the error for a log

        @return see getAnsweredError()
    */
    private:internal static hash<auto> makeAnsweredError(auto answer, hash<ExceptionInfo> ex, string text) {
        *int status = answer.status_code;
        *string id = getAnswerId(answer);
        string desc = sprintf("the service has %s the request (HTTP status %s%s), but its answer could not be "
            "converted: %s", (status >= 200 && status < 300) ? "carried out" : "answered", status ?? "unknown",
            id ? sprintf(", ID %y", id) : "; no ID is shown", text);
        if (inlist(ex.err, TsaiProcessState::StopErrors) || ex.err =~ /^TS-TENANT-/) {
            auto arg = ex.arg;
            # the argument of a cancellation stays the same hash: a copy would hide from a CancellationScope of the
            # caller that the cancellation is its own (CancellationScope::isOwn())
            if (arg.typeCode() == NT_HASH && (arg.hasKey("alterr") || arg.hasKey("may_have_completed"))) {
                arg = cast<hash>(arg) - "alterr";
                if (arg.hasKey("may_have_completed")) {
                    # the key tells about the converter's call only; the request of the action was carried out
                    arg.may_have_completed = True;
                }
            }
            return {"err": ex.err, "desc": desc, "arg": countRequest(ex.err, arg)};
        }
        # the original argument is not given: it can have an "alterr" key, or data of the answer, and its
        # "may_have_completed" key would tell about the call of the converter
        return {
            "err": "RESPONSE-CONVERSION-ERROR",
            "desc": desc,
            "arg": {
                "status_code": status,
                "id": id,
                "err": ex.err,
                "may_have_completed": True,
            },
        };
    }

    #! Returns the argument of an error with the action's own request, which the service answered, in the count
    /** The converter's call knows its own requests only

        @param err the error code
        @param arg the argument of the error

        @return the argument; changed for a refusal of the converter (\c TS-TENANT-APP-UNSUPPORTED) only
    */
    private:internal static auto countRequest(string err, auto arg) {
        if (err != TenantActionRunner::ErrorUnsupported || arg.typeCode() != NT_HASH) {
            return arg;
        }
        return cast<hash>(arg) + {"started": True, "requests_sent": (arg.requests_sent ?? 0) + 1};
    }

    #! Returns the ID that the service gave with its answer, if it can be shown
    /** The \c id key of the body or the last part of the \c Location header, and only a number of at most 20 digits:
        another value can itself be a secret, such as the token of an invitation, an upload or a session.  A
        \c Location with a query or a fragment is not used
    */
    private:internal static *string getAnswerId(auto answer) {
        auto body_id = answer.body.typeCode() == NT_HASH && answer.body.hasKey("id") ? answer.body.id : NOTHING;
        auto location = answer.headers.typeCode() == NT_HASH ? answer.headers.location : NOTHING;
        *string location_id = location.typeCode() == NT_STRING
            ? (location =~ x/^[^?#]*\/([^\/?#]+)\/?\z/)[0]
            : NOTHING;
        foreach auto id in ((body_id, location_id)) {
            if ((id.typeCode() == NT_INT || id.typeCode() == NT_STRING) && id.toString() =~ /^[0-9]{1,20}\z/) {
                return id.toString();
            }
        }
    }

    #! Returns if a service that takes such a value only encoded twice needs it for this one
    private:internal static bool needsDoubleEncoding(auto value) {
        return value.typeCode() == NT_STRING && (value[0] == "/" || value.find("//") >= 0);
    }

    #! Returns the request-key map of the provider: its own, or the process-wide map of its request key
    private:internal *hash<string, list<string>> getReqMap() {
        return own_reqmap ?? reqmap{request_key};
    }

    #! Records where a top-level key of the request is: in the provider's own maps, and in the process-wide maps
    #! when trusted code or the module's registration of the app creates the request type (qoretechnologies/qore#7185)
    private:internal setReqMap(string key, list<string> l) {
        own_reqmap{key} = l;
        own_rreqmap{l.join(".") + "." + key} = key;
    }

    #! Disables the request type check of the provider's request provider, with a copy of its own
    /** The request provider of the API path is shared; the copy shares its schema and types
        (qoretechnologies/qore#7185)
    */
    private:internal disableRequestTypeCheck() {
        if (!own_prov) {
            prov = cast<RestSchemaRequestDataProvider>(prov.copy());
            own_prov = True;
        }
        prov.disableRequestTypeCheck();
    }

    #! Moves a value in an optimized position to the standard position of the request hash
    private static fixOptimizedValue(reference<auto> req, list<string> p, string k, auto val, int offset = 0) {
        int len = p.size() - offset - 1;
        if (offset == len) {
            req{p[offset]}{k} = val;
        } else if (offset == (len - 1)) {
            req{p[offset]}{p[offset + 1]}{k} = val;
        } else if (offset == (len - 2)) {
            req{p[offset]}{p[offset + 1]}{p[offset + 2]}{k} = val;
        } else if (offset == (len - 3)) {
            req{p[offset]}{p[offset + 1]}{p[offset + 2]}{p[offset + 3]}{k} = val;
        } else {
            fixOptimizedValue(\req{p[offset]}, p, k, val, offset + 1);
        }
    }

    #! Returns data provider static info
    private hash<DataProviderInfo> getStaticInfoImpl() {
        return ProviderInfo;
    }
}
}

namespace Priv {
class ActionProviderContextHelper {
    static *TypeScriptActionDataProviderBase get() {
        *AbstractDataProvider prov = DataProviderContextHelper::get();
        if (prov && (prov instanceof TypeScriptActionDataProviderBase)) {
            return cast<TypeScriptActionDataProviderBase>(prov);
        } else if (prov) {
            TSAI::warn("IGNORING %y", prov.className());
        }
    }
}

#! The registration of an action: its identity for the types that are kept for the process
class ActionRegistration {
    public {
        #! Set when the action is removed, and never cleared
        bool removed = False;
    }
}

#! A request provider with an operation of its own
/** The base class refers to its operation by a weak reference, as the operation belongs to the schema. This class keeps
    the operation, so that it lives as long as every provider and copy that uses it.
*/
class OwnOperationRequestDataProvider inherits RestSchemaRequestDataProvider {
    private:internal {
        #! The operation, which is not part of the schema
        AbstractOperationObject own_operation;
    }

    #! Creates the object; the other arguments are those of the base class
    constructor(AbstractRestSchemaValidator schema, *AbstractRestClient rest, string uri_path, object pio,
            AbstractOperationObject op) : RestSchemaRequestDataProvider(schema, rest, uri_path, pio, op) {
        own_operation = op;
    }
}

hashdecl TypeProviderInfo {
    AbstractDataProviderType type;
    TypeScriptActionDataProviderBase prov;
}
}
