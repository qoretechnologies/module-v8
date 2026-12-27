# -*- mode: qore; indent-tabs-mode: nil -*-
#! Qore TypeScriptActionInterface module definition

/*  TypeScriptActionRootDataProvider.qc Copyright 2024 - 2026 Qore Technologies, s.r.o.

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
#! Root data provider for TypeScript apps
class TypeScriptActionRootDataProvider inherits AbstractDataProvider {
    public {
        #! Provider info
        const ProviderInfo = <DataProviderInfo>{
            "name": Root,
            "type": "TypeScriptActionRootDataProvider",
            "supports_children": True,
            "children_can_support_apis": True,
            "children_can_support_observers": True,
            #"children_can_support_records": True,
        };

        #! Provider summary info
        const ProviderSummaryInfo = cast<hash<DataProviderSummaryInfo>>(ProviderInfo{
            AbstractDataProvider::DataProviderSummaryInfoKeys
        });

        #! Root of the typescript action data providers
        const Root = "ts-root";
    }

    private {
        #! Dynamic child data providers
        static hash<string, TypeScriptActionAppDataProvider> childMap = {};

        #! Gives the unchecked implementations of the checked methods to the module's own code
        static bool internal_set = TsaiProcessState::setInternal({
            "rootRegisterChild": \TypeScriptActionRootDataProvider::registerChildInternal(),
            "rootDeregisterChild": \TypeScriptActionRootDataProvider::deregisterChildInternal(),
            "rootGetShared": \TypeScriptActionRootDataProvider::getSharedInternal(),
        });
    }

    #! Creates the data provider
    constructor(*hash<auto> options) {
        checkOptions("CONSTRUCTOR-ERROR", NOTHING, options);
    }

    #! Returns the data provider name
    string getName() {
        return Root;
    }

    #! Register a new child data provider
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the children are
        process-wide
    */
    registerChild(string pathname, TypeScriptActionAppDataProvider prov) {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register an app in the root TypeScript app provider");
        TypeScriptActionRootDataProvider::registerChildInternal(pathname, prov);
    }

    #! Deregister a child data provider
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the children are
        process-wide
    */
    deregisterChild(string pathname) {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("deregister an app in the root TypeScript app provider");
        remove childMap{pathname};
    }

    #! Registers a child for the module's own code
    private:internal static registerChildInternal(string pathname, TypeScriptActionAppDataProvider prov) {
        if (childMap{pathname}) {
            throw "TYPESCRIPT-CHILD-ERROR", sprintf("child %y already registered", pathname);
        }
        childMap{pathname} = prov;
    }

    #! Deregisters a child for the module's own code
    private:internal static *AbstractDataProvider deregisterChildInternal(string pathname) {
        return remove childMap{pathname};
    }

    #! Returns the process-wide provider of an app, for the module's own code
    private:internal static TypeScriptActionAppDataProvider getSharedInternal(string name) {
        TsaiProcessState::Internal.initApp(name);
        *TypeScriptActionAppDataProvider rv = childMap{name};
        if (!rv) {
            throw "INVALID-CHILD-PROVIDER", sprintf("app %y has no data provider", name);
        }
        return rv;
    }

    #! Return data provider summary info
    *list<hash<DataProviderSummaryInfo>> getChildProviderSummaryInfo() {
        # Return info from already-initialized apps
        # the complete information of an app has the names of its actions, which restricted code gets only from the
        # apps that it may use; the summary has none
        *list<hash<DataProviderSummaryInfo>> rv = SandboxManager::isRestricted()
            ? (map $1.getSummaryInfo(), childMap.iterator())
            : (map cast<hash<DataProviderSummaryInfo>>($1.getInfo(){DataProviderSummaryInfoKeys}),
                childMap.iterator());
        # Also return summary info for pending (not-yet-initialized) apps from metadata
        rv += TsaiProcessState::Internal.getPendingAppSummaryInfo();
        return rv;
    }

    #! Returns a list of child data provider names, if any
    /** @return a list of child data provider names, if any
    */
    private *list<string> getChildProviderNamesImpl() {
        *list<string> rv = keys childMap;
        rv += TsaiProcessState::Internal.getPendingApps();
        return rv;
    }

    #! Returns the given child provider or @ref nothing if the given child is unknown
    /** Every caller gets the provider of an app here: from @ref TypeScriptActionInterface::getAppDataProvider(), from
        @ref TypeScriptActionInterface::getDataProvider(), from a connection of the app or from the factories.  The
        module's own code uses getSharedInternal()

        @return the given child provider or @ref nothing if the given child is unknown

        @throw APP-SANDBOX-ACCESS-DENIED the caller is restricted and may not use the app

        @see getChildProviderEx()
    */
    private *TypeScriptActionAppDataProvider getChildProviderImpl(string name) {
        TsaiProcessState::Internal.initApp(name);
        *TypeScriptActionAppDataProvider rv = childMap{name};
        if (rv && SandboxManager::isRestricted()) {
            # this call can have started the app, or waited for its start: its declarations are known only now
            TsaiProcessState::Internal.checkAppAccess(name);
        }
        # the provider of an app is process-wide: every caller gets a copy, as the caller can set a connection
        # (qoretechnologies/qore#6749)
        return rv ? rv.copyForCaller() : NOTHING;
    }

    #! Returns data provider static info
    private hash<DataProviderInfo> getStaticInfoImpl() {
        return ProviderInfo;
    }
}
}