# -*- mode: qore; indent-tabs-mode: nil -*-
#! Qore TypeScriptActionInterface module definition

/*  TypeScriptActionAppDataProvider.qc Copyright 2024 - 2026 Qore Technologies, s.r.o.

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
#! App data provider for TypeScript apps
class TypeScriptActionAppDataProvider inherits AbstractDataProvider {
    public {
        #! Provider info
        const ProviderInfo = <DataProviderInfo>{
            "type": "TypeScriptActionAppDataProvider",
            "supports_children": True,
            "children_can_support_apis": True,
        };

        #! Provider summary info
        const ProviderSummaryInfo = cast<hash<DataProviderSummaryInfo>>(ProviderInfo{
            AbstractDataProvider::DataProviderSummaryInfoKeys
        });
    }

    private {
        #! The name of this app
        string name;

        #! connection for the action: only a RestConnection is ever set (setConnectionIntern())
        RestConnection conn;

        #! Dynamic child data providers; only maintained in the parent
        hash<string, TypeScriptActionDataProviderBase> childMap;

        #! Held to check and change @ref childMap in one step; no other lock is taken and no code is called with it
        static Mutex child_lock();

        #! Original data provider object
        TypeScriptActionAppDataProvider parent;

        #! The name of the root data provider class for chilren if this an extension of an existing app
        *StaticMethod registerChildMethod;

        #! For Google APIs
        GoogleApiParentDataProvider google_api_provider;

        #! The constructor arguments of the Google provider after its REST client
        *list<auto> google_api_args;

        #! Children can support records
        bool children_can_support_records = False;

        #! Children can support observers
        bool children_can_support_observers = False;

        #! A tenant's code gave the provider a connection that has no owner of its own; a copy keeps the value
        transient bool tenant_provider = False;

        #! For Google APIs
        static Class GoogleApiParentDataProviderClass = Class::forName("GoogleApiParentDataProvider");

        #! Gives the unchecked implementations of the checked methods to the module's own code
        static bool internal_set = TsaiProcessState::setInternal({
            "appIsTenantProvider": \TypeScriptActionAppDataProvider::isTenantProviderInternal(),
            "appRegisterChild": \TypeScriptActionAppDataProvider::registerChildInternal(),
            "appDeregisterChild": \TypeScriptActionAppDataProvider::deregisterChildInternal(),
            "appRemoveRequestTypes": \TypeScriptActionAppDataProvider::removeRequestTypesInternal(),
            "appBuildRequestType": \TypeScriptActionAppDataProvider::buildRequestTypeInternal(),
            "appPrepareGoogleAppActions": \TypeScriptActionAppDataProvider::prepareGoogleAppActionsInternal(),
        });
    }

    #! Creates the object
    constructor(string name, *string root_data_provider) {
        self.name = name;
        if (root_data_provider) {
            registerChildMethod = Class::forName(root_data_provider).getStaticMethod("registerChild");
        }
    }

    #! Copies the object
    copy() {
        # the parent's childMap is the only one with data
        remove childMap;
    }

    TypeScriptActionAppDataProvider copyWithParent(TypeScriptActionAppDataProvider parent, RestConnection conn) {
        TypeScriptActionAppDataProvider rv = copy();
        # the parent is always the process-wide provider, which holds the children
        rv.parent = parent.parent ?? parent;
        if (!SandboxManager::isProcessWideRegistrationAllowed()) {
            # a sandboxed caller's copy logs with its own connection's logger, never with the host's
            # (qoretechnologies/qore#7185); the module's code clears the logger of the copy that it has just made
            # itself: the public setter refuses code that acts for sandboxed code an object that its sandbox did not
            # create, and a copy keeps the provenance of the shared provider (qoretechnologies/qore#6842)
            rv.logger = NOTHING;
        }
        rv.setConnectionIntern(conn);
        return rv;
    }

    #! Returns a copy for a caller, which does not change the process-wide provider (qoretechnologies/qore#6749)
    /** A copy for code that is sandboxed or acts for sandboxed code has no logger: the logger of the process-wide
        provider is the host's (qoretechnologies/qore#7185)
    */
    TypeScriptActionAppDataProvider copyForCaller() {
        TypeScriptActionAppDataProvider rv = copy();
        rv.parent = parent ?? self;
        if (!SandboxManager::isProcessWideRegistrationAllowed()) {
            # the copy, which no other code holds, is cleared by the module's code; see copyWithParent()
            rv.logger = NOTHING;
        }
        return rv;
    }

    #! Sets the parent data provider
    /** @throw TS-TENANT-ERROR the calling code is sandboxed
    */
    setParent(TypeScriptActionAppDataProvider parent) {
        TenantActionRunner::refuseSandboxed("the parent of an app provider");
        self.parent = parent;
    }

    #! Sets the connection
    /** @throw TS-TENANT-ERROR the calling code is sandboxed
    */
    setConnection(RestConnection conn) {
        TenantActionRunner::refuseSandboxed("the connection of an app provider");
        setConnectionIntern(conn);
    }

    #! Sets the connection
    /** Code that is sandboxed or acts for sandboxed code reaches it only for the copy that copyWithParent() has just
        made (setConnection() refuses such code), so the connection's logger is set without the owner check of the
        public setter, which refuses such code an object that its sandbox did not create (qoretechnologies/qore#6842)
    */
    private:internal setConnectionIntern(RestConnection conn) {
        self.conn = conn;
        if (!(conn instanceof TypeScriptAppRestConnection) && TenantActionRunner::isTenantCode()) {
            tenant_provider = True;
        }
        if (!logger && (*LoggerInterface clogger = conn.getLogger())) {
            logger = clogger;
        }
    }

    #! Returns @ref True if a tenant's code gave the provider a connection that has no owner of its own
    private:internal static bool isTenantProviderInternal(TypeScriptActionAppDataProvider prov) {
        return prov.tenant_provider;
    }

    #! Retrieves the current connection
    *RestConnection getConnection() {
        return conn;
    }

    #! Returns @ref True if this provider has the child provider for generic API calls
    /** The question is asked for each child that is retrieved, so it creates no client: the client is created, by the
        rules of the connection's owner, when the child for generic API calls itself is retrieved.  A restricted caller
        is refused a connection that it may not use, as it is when a client is created.  For code whose parse options
        refuse the network or files, and for restricted code if the connection names files, the connection decides this
        itself: it is asked for a client, which is not kept (see TenantActionRunner::checkCallerClient())

        @throw APP-SANDBOX-ACCESS-DENIED the caller is restricted and may not use the app or the connection
        @throw PERMISSION-DENIED the parse options of the caller refuse the network or files, and the connection gives
        such code no client
        @throw FILESYSTEM-ACCESS-DENIED the sandbox of the caller denies a file of the connection
        @throw ILLEGAL-FILESYSTEM-ACCESS the caller may not use files, and the connection has one
    */
    bool hasGenericApiCallChild() {
        *bool prior = _generic_call_question;
        _generic_call_question = True;
        on_exit _generic_call_question = prior;
        return AbstractDataProvider::hasGenericApiCallChild();
    }

    #! Preserves the app connection's authentication and request policies for generic API calls
    /** @return the app-specific synchronous client, or @ref NOTHING when no connection is set

        Creating the client does not connect. In particular, HubSpot's grant checks and AWS signing
        are implemented by this client and must also apply to the generic API action.
    */
    private *object getRestClientForGenericCallImpl() {
        checkCallerAccess();
        if (!conn || _generic_call_question) {
            # hasGenericApiCallChild() only needs to know if there is a connection; restricted code that may not use the
            # connection is refused here, as it is when a client is created
            if (conn) {
                if (!TenantActionRunner::checkCallerClient(conn) && SandboxManager::isRestricted()) {
                    conn.checkSandboxAccess(True);
                }
            }
            return conn;
        }
        return TenantActionRunner::getConnectionClient(conn, False, False, self);
    }

    #! Returns the data provider name
    string getName() {
        return name;
    }

    #! Register a new child (action) data provider
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the children of
        an app's provider are process-wide
    */
    registerChild(string pathname, DataProvider::AbstractDataProvider prov) {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register a child of the provider of a TypeScript app");
        # the children are only in the process-wide provider
        (parent ?? self).registerChildIntern(pathname, prov);
    }

    #! Registers a child for the module's own code
    private:internal static registerChildInternal(TypeScriptActionAppDataProvider p, string pathname,
            DataProvider::AbstractDataProvider prov) {
        p.registerChildIntern(pathname, prov);
    }

    #! Deregisters a child for the module's own code
    /** @param p the process-wide provider of the app
        @param child the name of the child
        @param own only this object is removed; another one that has the name stays
    */
    private:internal static *AbstractDataProvider deregisterChildInternal(TypeScriptActionAppDataProvider p,
            string child, *AbstractDataProvider own) {
        *AbstractDataProvider prov;
        {
            child_lock.lock();
            on_exit child_lock.unlock();
            if (exists own && p.childMap{child} != own) {
                return;
            }
            prov = remove p.childMap{child};
        }
        if (prov instanceof TypeScriptActionApiWithSchemaDataProvider) {
            TsaiProcessState::Internal.removeRequestType(prov);
        }
        return prov;
    }

    #! Removes the request types that are kept for the process of the app's actions, for the module's own code
    private:internal static removeRequestTypesInternal(TypeScriptActionAppDataProvider p) {
        map TsaiProcessState::Internal.removeRequestType($1), p.childMap.iterator(),
            $1 instanceof TypeScriptActionApiWithSchemaDataProvider;
    }

    #! Builds the request type of an action in its process-wide provider, for the module's own code
    private:internal static buildRequestTypeInternal(string app, string action) {
        TypeScriptActionAppDataProvider p = TsaiProcessState::Internal.getSharedAppDataProvider(app);
        if (*AbstractDataProvider prov = p.childMap{action}) {
            prov.getRequestType();
        }
    }

    #! Prepares the actions of a Google app for the module's own code, which registers them
    private:internal static list<hash<DataProviderActionInfo>> prepareGoogleAppActionsInternal(
            TypeScriptActionAppDataProvider p, string app, hash<GoogleAppInfo> google_app) {
        return p.prepareGoogleAppActionsIntern(app, google_app);
    }

    #! Register a new child (action) data provider
    private:internal registerChildIntern(string pathname, DataProvider::AbstractDataProvider prov) {
        if (!(prov instanceof TypeScriptActionDataProviderBase)) {
            throw "TYPESCRIPT-CHILD-ERROR", sprintf("Child must be an instance of "
                "\"TypeScriptActionDataProviderBase\"; class provider: %y", prov.className());
        }

        {
            child_lock.lock();
            on_exit child_lock.unlock();
            if (childMap{pathname}) {
                throw "TYPESCRIPT-CHILD-ERROR", sprintf("child %y already registered", pathname);
            }
            childMap{pathname} = prov;
        }

        # add children to the root data provider
        if (registerChildMethod) {
            registerChildMethod.call(pathname, AbstractDataProvider sub (string name, RestConnection conn) {
                TypeScriptActionDataProviderBase child = childMap{name}.copyForConnection(conn);
                # the host's logger is not given to sandboxed callers (qoretechnologies/qore#7185)
                if (!child.getLogger() && logger && SandboxManager::isProcessWideRegistrationAllowed()) {
                    child.setLogger(logger);
                }
                return child;
            });
        }
    }

    #! Deregister child data provider
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the children of
        an app's provider are process-wide
    */
    *AbstractDataProvider deregisterChild(string child) {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("deregister a child of the provider of a TypeScript app");
        # the children are only in the process-wide provider
        return deregisterChildInternal(parent ?? self, child);
    }

    #! Return data provider summary info
    *list<hash<DataProviderSummaryInfo>> getChildProviderSummaryInfo() {
        checkActionAccess();
        *hash<string, DataProvider::AbstractDataProvider> childMap = self.childMap ?? parent.childMap;
        *RestConnection conn_save = _thread_conn;
        _thread_conn = conn;
        on_exit _thread_conn = conn_save;
        # the summary needs no types: getInfo() would have the app's functions called for the types of a trigger, and the
        # children are the same for all callers and would keep the types of this connection
        *list<hash<DataProviderSummaryInfo>> rv = map $1.getSummaryInfo(), childMap.iterator();
        if (google_api_provider && (*list<hash<DataProviderSummaryInfo>> l =
            google_api_provider.getChildProviderSummaryInfo())) {
            rv += l;
        }
        return rv;
    }

    #! Register actions for the given Google app
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the actions are
        registered in the process-wide action catalog
    */
    registerGoogleAppActions(string app, hash<GoogleAppInfo> google_app) {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register the actions of a TypeScript Google app");
        DataProviderActionCatalog::registerActions((parent ?? self).prepareGoogleAppActionsIntern(app, google_app));
    }

    #! Sets the Google provider and returns the actions of the given Google app
    private:internal list<hash<DataProviderActionInfo>> prepareGoogleAppActionsIntern(string app,
            hash<GoogleAppInfo> google_app) {
        if (google_api_provider) {
            throw "TYPESCRIPT-CHILD-ERROR", sprintf("Google API provider %y already registered",
                google_api_provider.getDesc());
        }
        list<auto> args += (google_app.api, google_app.resource, google_app.path_args, google_app.path_prefix);
        if (google_app.subpaths) {
            args += google_app.subpaths;
        }
        google_api_args = args;
        google_api_provider = GoogleApiParentDataProviderClass.newObjectArgs(args);

        # set a dummy REST client
        google_api_provider.setRestClient(TypeScriptActionAppDataProvider::newDummyClient());

        list<hash<DataProviderActionInfo>> actions = ();
        addActions(\actions, app, google_api_provider);
        return actions;
    }

    #! Returns a client without a login, for a Google provider that has no connection
    private:internal static RestClientIo newDummyClient() {
        return new RestClientIo({"url": "https://www.googleapis.com"});
    }

    private:internal addActions(reference<list<hash<DataProviderActionInfo>>> actions, string app,
            GoogleApiParentDataProvider provider, *string parent_path) {
        foreach string child in (provider.getChildProviderNames()) {
            AbstractDataProvider p = provider.getChildProvider(child);
            hash<DataProviderInfo> info = p.getInfo();
            string path = parent_path ? parent_path + "/" + child : child;
            if (info.supports_request) {
                if (!children_can_support_observers
                    && (info.supports_observable || info.children_can_support_observers)) {
                    children_can_support_observers = True;
                }
                if (!children_can_support_records
                    && (info.has_record || info.children_can_support_records)) {
                    children_can_support_records = True;
                }
                string name = parent_path ? parent_path + "-" + child : child;
                hash<string, hash<ActionOptionInfo>> options;
                if ((*AbstractDataProviderType rt = p.getRequestType()) && (*hash<string, AbstractDataField> fields =
                    rt.getFields())) {
                    foreach AbstractDataField field in (fields.iterator()) {
                        AbstractDataProviderType ft = field.getType();
                        hash<ActionOptionInfo> opt = <ActionOptionInfo>{
                            "type": ft,
                            "desc": field.getDescription(),
                            "short_desc": field.getShortDescription(),
                            "required": ft.isMandatory(),
                            "default_value": field.getDefaultValue(),
                            "allowed_values": field.getAllowedValues(),
                            "element_allowed_values": field.getElementAllowedValues(),
                            "example_value": field.getExampleValue(),
                        };
                        map remove opt{$1.key}, opt.pairIterator(), !exists $1.value;
                        if (opt.allowed_values && field.getAllowedValuesCreatable()) {
                            opt.allowed_values_creatable = True;
                        }
                        if (opt.element_allowed_values && field.getElementAllowedValuesCreatable()) {
                            opt.element_allowed_values_creatable = True;
                        }
                        options{field.getName()} = opt;
                    }
                }
                hash<DataProviderActionInfo> action = <DataProviderActionInfo>{
                    "app": app,
                    "action": name,
                    "path": path,
                    "display_name": AbstractDataField::getDisplayName(info.name),
                    "short_desc": AbstractDataField::getShortDescription(info.desc),
                    "desc": info.desc,
                    "action_code": DPAT_API,
                    "mutates_state": info.mutates_state,
                    "options": options,
                };
                push actions, action;
            }
            if (info.supports_children) {
                addActions(\actions, app, p, path);
            }
        }
    }

    #! Prepares the app's actions for a caller
    /** Also a provider that the caller got from other code, or before the app was registered again, gives restricted
        code nothing of an app that it may not use

        @throw APP-SANDBOX-ACCESS-DENIED the caller is restricted and may not use the app
    */
    private:internal checkActionAccess() {
        checkCallerAccess();
        TsaiProcessState::Internal.checkAppActions(name);
    }

    #! Refuses a restricted caller an app that it may not use
    /** @throw APP-SANDBOX-ACCESS-DENIED the caller is restricted and may not use the app
    */
    private:internal checkCallerAccess() {
        if (SandboxManager::isRestricted()) {
            TsaiProcessState::Internal.checkAppAccess(name);
        }
    }

    #! Returns a list of child data provider names, if any
    /** @return a list of child data provider names, if any
    */
    private *list<string> getChildProviderNamesImpl() {
        checkActionAccess();
        *hash<string, DataProvider::AbstractDataProvider> childMap = self.childMap ?? parent.childMap;
        *list<string> rv = keys childMap;
        if (google_api_provider && (*list<string> l = google_api_provider.getChildProviderNames())) {
            rv += l;
        }
        return rv;
    }

    #! Returns the given child provider or @ref nothing if the given child is unknown
    /** @return the given child provider or @ref nothing if the given child is unknown

        @see getChildProviderEx()
    */
    private *AbstractDataProvider getChildProviderImpl(string name) {
        checkActionAccess();
        *hash<string, DataProvider::AbstractDataProvider> childMap = self.childMap ?? parent.childMap;
        if (*TypeScriptActionDataProviderBase prov = childMap{name}) {
            # always a copy: the child itself is the same for all callers, and a provider keeps the connection that it is
            # given and what it retrieves; a copy for a caller that gave no connection (see copyForCaller()) has none
            prov = prov.copyForConnection(conn);
            if (tenant_provider) {
                TsaiProcessState::Internal.baseSetTenantProvider(prov);
            }
            # the host's logger is not given to sandboxed callers (qoretechnologies/qore#7185)
            if (!prov.getLogger() && logger && SandboxManager::isProcessWideRegistrationAllowed()) {
                prov.setLogger(logger);
            }
            return prov;
        }
        if (!google_api_provider) {
            return;
        }
        # the client of a connection is given to the constructors: the client of an existing provider can be set only by
        # its owner; a sandboxed caller without a connection gets a client of its own too, as the provider returns it
        bool sandboxed = !SandboxManager::isProcessWideRegistrationAllowed();
        # code that may not use the network cannot create a client: it gets a provider without one
        bool no_client = !conn && sandboxed && SandboxManager::isLentToRestricted(DOM_NETWORK);
        *object client = conn
            ? TenantActionRunner::getConnectionClient(conn, True, True, self)
            : (sandboxed && !no_client ? TypeScriptActionAppDataProvider::newDummyClient() : NOTHING);
        GoogleApiParentDataProvider google = client
            ? GoogleApiParentDataProviderClass.newObjectArgs((client,) + google_api_args)
            : google_api_provider;
        if ((*AbstractDataProvider p = google.getChildProvider(name)) && (p instanceof GoogleDataProviderBase)) {
            if (no_client) {
                p = GoogleApiParentDataProviderWithoutClient::getWithoutClient(cast<GoogleDataProviderBase>(p));
            } else if (!conn) {
                p = p.copy();
            }
            # the child has no logger: the Google provider of the app, whose logger is all that getChildProvider()
            # gives a child, has none.  The host's logger is not given to sandboxed callers (qoretechnologies/qore#7185),
            # and neither is the connection's: the child is an object of the Google library, which the module cannot
            # give a logger without its public setter, and the setter refuses code that acts for sandboxed code an
            # object that its sandbox did not create, as the copy keeps the provenance of the child that it copies
            # (qoretechnologies/qore#6842)
            if (logger && SandboxManager::isProcessWideRegistrationAllowed()) {
                p.setLogger(logger);
            }
            return p;
        }
    }

    #! Returns data provider static info
    private hash<DataProviderInfo> getStaticInfoImpl() {
        hash<DataProviderInfo> rv = ProviderInfo;
        if (children_can_support_observers || TypeScriptActionInterface::appSupportsEvents(name)) {
            rv.children_can_support_observers = True;
        }
        if (children_can_support_records || TypeScriptActionInterface::appSupportsRecords(name)) {
            rv.children_can_support_records = True;
        }
        return rv;
    }
}

#! A Google action for sandboxed code without a connection that may not use the network
/** It has the description and the types of the action.  It has no client, so it makes no request
*/
class GoogleApiDataProviderWithoutClient inherits GoogleApiDataProvider {
    #! Creates the object with the description and the types of the given provider
    constructor(GoogleApiDataProvider from)
            : GoogleApiDataProvider(from.rest, from.api, from.resource_action, from.path_args) {
        # the base class needs a client for the description only
        remove rest;
    }

    #! Returns the client that the owner of the provider has set
    /** @throw PERMISSION-DENIED the provider has no client
    */
    RestClientIo::RestClientIo getRestClient() {
        GoogleApiDataProviderWithoutClient::checkClient(rest, getName());
        return rest;
    }

    #! Makes a request if the owner of the provider has set a client
    /** @throw PERMISSION-DENIED the provider has no client
    */
    private auto doRequestImpl(auto req, *hash<auto> request_options) {
        GoogleApiDataProviderWithoutClient::checkClient(rest, getName());
        return GoogleApiDataProvider::doRequestImpl(req, request_options);
    }

    #! Raises the error of a provider without a client
    static checkClient(*RestClientIo::RestClientIo rest, string name) {
        if (!rest) {
            throw "PERMISSION-DENIED", sprintf("Google data provider %y has no REST client and makes no requests: it "
                "was created without a connection for code that is restricted from the NETWORK functional domain",
                name);
        }
    }
}

#! A Google resource with child providers for sandboxed code without a connection that may not use the network
class GoogleApiParentDataProviderWithoutClient inherits GoogleApiParentDataProvider {
    private:internal {
        #! The provider of the module that has the children; no code of the caller can reach it
        transient GoogleApiParentDataProvider from;
    }

    #! Creates the object with the description and the children of the given provider
    constructor(GoogleApiParentDataProvider from)
            : GoogleApiParentDataProvider(from.api, from.resource_path.join("/"), from.path_args) {
        self.from = from;
        desc = from.desc;
        subpaths = from.subpaths;
    }

    #! Returns a provider without a client for the given one
    static GoogleDataProviderBase getWithoutClient(GoogleDataProviderBase prov) {
        if (prov instanceof GoogleApiParentDataProvider) {
            return new GoogleApiParentDataProviderWithoutClient(cast<GoogleApiParentDataProvider>(prov));
        }
        return new GoogleApiDataProviderWithoutClient(cast<GoogleApiDataProvider>(prov));
    }

    #! Returns the client that the owner of the provider has set
    /** @throw PERMISSION-DENIED the provider has no client
    */
    RestClientIo::RestClientIo getRestClient() {
        GoogleApiDataProviderWithoutClient::checkClient(rest, getName());
        return rest;
    }

    #! Returns the summary information of the children, as the given provider has it
    *list<hash<DataProviderSummaryInfo>> getChildProviderSummaryInfo() {
        return rest ? GoogleApiParentDataProvider::getChildProviderSummaryInfo() : from.getChildProviderSummaryInfo();
    }

    #! Returns the given child provider without a client, or @ref nothing if the given child is unknown
    private *DataProvider::AbstractDataProvider getChildProviderImpl(string name) {
        if (rest) {
            return GoogleApiParentDataProvider::getChildProviderImpl(name);
        }
        *AbstractDataProvider rv = from.getChildProvider(name);
        return rv ? GoogleApiParentDataProviderWithoutClient::getWithoutClient(cast<GoogleDataProviderBase>(rv))
            : NOTHING;
    }
}
}

namespace Priv {
thread_local *RestConnection _thread_conn;

# set while a provider is asked if it has the child for generic API calls
thread_local *bool _generic_call_question;
}
