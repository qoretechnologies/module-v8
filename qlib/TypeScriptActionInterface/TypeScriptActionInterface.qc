# -*- mode: qore; indent-tabs-mode: nil -*-
#! Qore TypeScriptActionInterface module definition

/*  TypeScriptActionInterface.qc Copyright 2024 - 2026 Qore Technologies, s.r.o.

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
#! Async call info
public hashdecl AsyncCallInfo {
    #! Unique key for the call
    string key;

    #! App name
    string app;

    #! Action name; only set for calls associated with an app action
    *string action;

    #! Type of call
    string type;

    #! Label for the call
    string label;

    #! Javascript program pool
    /** Not set by the module: the calls that it registers do not hold the pool of the catalogue that registered them,
        which is process-wide (qoretechnologies/qore#7185)
    */
    *JavaScriptProgramPool pool;

    #! Call to make
    code async_call;

    #! Time limit for the call
    /** If not set, the call time limit of the module applies when the call is made; see
        @ref TypeScriptActionInterface::TypeScriptActionInterface::setCallTimeout()
        "TypeScriptActionInterface::setCallTimeout()"
    */
    *date to;

    #! True if the call has no time limit
    /** Event functions have no time limit: they run until their events are stopped
    */
    bool unlimited = False;

    #! True if the call is the event function of a trigger that can run for single polls
    /** See @ref TypeScriptActionInterface::TenantActionRunner::startPoll() "TenantActionRunner::startPoll()"
    */
    bool single_poll = False;

    #! Post-processing of successful call results
    *code post_processing;

    #! Free-form extra info
    *hash<auto> info;
}

#! REST get allowed values config info
hashdecl RestGetAllowedValuesInfo {
    #! The HTTP method for the call
    string method;

    #! The REST request path
    string path;

    #! Any REST body
    *hash<auto> body;

    #! Any REST headers
    *hash<auto> headers;

    #! Location of the values in the result in dot notation (ex: 'body.envelopes.envelopeId')
    string values;

    #! Location of the display names in the result in dot notation (ex: 'body.envelopes.envelopeName')
    *string display_names;

    #! Location of "desc" in the result in dot notation (ex: 'body.envelopes.desc')
    *string descriptions;

    #! Location of "short_desc" in the result in dot notation (ex: 'body.envelopes.shortDesc')
    *string short_descs;
}

#! When defining Google apps
hashdecl GoogleAppInfo {
    #! The name of the Google API in the Discovery API
    string api;

    #! The resource path to the APIs under the app in the Discory API
    /** Only provided if the app should generate actions automatically
    */
    *string resource;

    #! Any path arguments to be automatically provided when making calls: key -> value
    *hash<auto> path_args;

    #! Any path prefix for the subpaths
    /** This option is only used with subpaths, which is only used if \a resource is set
    */
    *string path_prefix;

    #! A list of one or more subpaths to use to only expose the given paths in the app
    /** Ignored if \a resource is not set
    */
    *list<string> subpaths;
}

#! Required attributes for RestGetAllowedValuesInfo
const RestGetAllowedValuesRequiredKeys = {
    "method": True,
    "path": True,
    "values": True,
};

#! Interface class
public class TypeScriptActionInterface {
    private:internal {
        # the process-wide state of the module is not public, and is not readable by subclasses either: the code of
        # every Program shares it, also that of sandboxed tenants, so sandboxed code would get the host's
        # configuration and that of other tenants (qoretechnologies/qore#6749); the interfaces given to catalogues,
        # the process server and the async call map are kept in TypeScriptActionInterfacePriv::TsaiProcessState for
        # the module's own code, and the public API that gives them out refuses sandboxed code

        #! The root data provider of the apps; see getRoot()
        static TypeScriptActionRootDataProvider root;

        #! Set when init() has run: the module's static initialization runs once (qoretechnologies/qore#7185)
        static bool init_done;

        #! Guards @ref init_done
        static Mutex init_lock();

        #! The webhook creation API; see registerWebhookCreateDestroyApis()
        static code WebhookCreate;
        #! The webhook deletion API; see registerWebhookCreateDestroyApis()
        static code WebhookDelete;

        #! The actions an option names as the one that creates its values, by app (qorus#683)
        /** Recorded as each app's options are read; see @ref actionSucceeded()
        */
        static hash<string, hash<string, bool>> creating_actions;

        #! Guards @ref creating_actions
        static Mutex creating_actions_lock();

        #! Gives the unchecked implementations of the checked public methods to the module's own code
        static bool internal_set = TsaiProcessState::setInternal({
            "registerApp": \TypeScriptActionInterface::registerAppUnchecked(),
            "registerExistingApp": \TypeScriptActionInterface::registerExistingAppUnchecked(),
            "registerAction": \TypeScriptActionInterface::registerActionUnchecked(),
            "registerDiscoveryInventory": \TypeScriptActionInterface::registerDiscoveryInventoryUnchecked(),
            "registerPendingAppsFromIndex": \TypeScriptActionInterface::registerPendingAppsFromIndexUnchecked(),
            "initAllApps": \TypeScriptActionInterface::initAllAppsUnchecked(),
            "setAppBaseDir": \TypeScriptActionInterface::setAppBaseDirUnchecked(),
            "reportDiscoverySourceFailure": \TypeScriptActionInterface::reportDiscoverySourceFailureUnchecked(),
            "clearDiscoverySourceFailure": \TypeScriptActionInterface::clearDiscoverySourceFailureUnchecked(),
            "getInitializedRecordBasedAppInfo":
                \TypeScriptActionInterface::getInitializedRecordBasedAppInfoUnchecked(),
            "getOptionAllowedValuesFunction": \TypeScriptActionInterface::getOptionAllowedValuesFunctionUnchecked(),
            "getOptionElementAllowedValuesFunction":
                \TypeScriptActionInterface::getOptionElementAllowedValuesFunctionUnchecked(),
            "getOptionDefaultValueFunction": \TypeScriptActionInterface::getOptionDefaultValueFunctionUnchecked(),
            "getOptionFunctions": \TypeScriptActionInterface::getOptionFunctionsUnchecked(),
            "actionSucceeded": \TypeScriptActionInterface::actionSucceededUnchecked(),
            "getDynamicAppPath": \TypeScriptActionInterface::getDynamicAppPathUnchecked(),
            "init": \TypeScriptActionInterface::initUnchecked(),
            "getCallTimeout": \TypeScriptActionInterface::getCallTimeoutUnchecked(),
            "getChildIdleTimeout": \TypeScriptActionInterface::getChildIdleTimeoutUnchecked(),
            "getMaxEventSources": \TypeScriptActionInterface::getMaxEventSourcesUnchecked(),
            "getPendingApps": \TypeScriptActionInterface::getPendingAppsUnchecked(),
            "getPendingAppSummaryInfo": \TypeScriptActionInterface::getPendingAppSummaryInfoUnchecked(),
            "getDiscoveryInventory": \TypeScriptActionInterface::getDiscoveryInventoryUnchecked(),
            "initApp": \TypeScriptActionInterface::initAppUnchecked(),
            "getStartedAppRemovals": \TypeScriptActionInterface::getStartedAppRemovals(),
            "beginAppChange": \TypeScriptActionInterface::beginAppChange(),
            "endAppChange": \TypeScriptActionInterface::endAppChange(),
            "beginActionStore": \TypeScriptActionInterface::beginActionStore(),
            "endActionStore": \TypeScriptActionInterface::endActionStore(),
            "isHostAction": \TypeScriptActionInterface::isHostAction(),
            "checkAppAccess": \TypeScriptActionInterface::checkAppAccess(),
            "getSharedAppDataProvider": \TypeScriptActionInterface::getSharedAppDataProvider(),
            "checkAppActions": \TypeScriptActionInterface::checkAppActionsUnchecked(),
            "getSchemaDataProvider": \TypeScriptActionInterface::getSchemaDataProviderUnchecked(),
            "deregisterFailedDynamicApp": \TypeScriptActionInterface::deregisterFailedDynamicAppUnchecked(),
            "undoExistingApp": \TypeScriptActionInterface::undoExistingAppUnchecked(),
            "getModulePath": \TypeScriptActionInterface::getModulePath(),
            "restoreDynamicInventory": \TypeScriptActionInterface::restoreDynamicInventoryUnchecked(),
        });
    }

    public {
        const TypeKeys = (
            "name", "display_name", "short_desc", "desc", "example_value", "default_value",
            "type", "allowed_values", "allowed_values_creatable",
            "get_allowed_values",
            "element_type", "element_allowed_values", "element_allowed_values_creatable",
            "get_element_allowed_values",
            "attr", "required", "on_change", "preselected", "depends_on", "validation_regex",
            "validation_regex_desc",
        );

        #! The option of every app's connections that says that the app's post-auth functions are due
        /** Set by the module, never by a user: the answer of the last login without its access and refresh tokens,
            while the app's functions have not given their options for it, as the app was not registered when the
            answer arrived or a function failed; the functions are called with it before the next request (see
            @ref typescriptactioninterface_post_auth_due)
        */
        const PostAuthDueOption = <ConnectionOptionInfo>{
            "display_name": "Post-auth functions due",
            "short_desc": "Set by the module: the app's post-auth functions are due for the last login",
            "desc": "Set by the module, not by a user: the answer of the last login without its tokens, while the "
                "app's post-auth functions have not given their options for it; they are called with it before the "
                "next request",
            "type": "hash",
            "sensitive": True,
            "readonly": True,
        };

        const TypeScriptAppRestConnectionOptions = RestConnection::ConnectionScheme.options
            + {"post_auth_due": PostAuthDueOption};

        const TypeScriptAwsAppRestConnectionOptions = TypeScriptAwsAppRestConnection::ConnectionScheme.options
            + {"post_auth_due": PostAuthDueOption};

        #! This provides all supported REST connection option names
        const TypeScriptAppRestOptionKeys = (
            "content_encoding",
            "data",
            "disable_automatic_pings",
            "encode_chars",
            "headers",
            "oauth2_auth_args",
            "oauth2_auth_url",
            "oauth2_auto_refresh",
            "oauth2_client_id",
            "oauth2_client_secret",
            "oauth2_grant_type",
            "oauth2_redirect_url",
            "oauth2_refresh_token",
            "oauth2_scopes",
            "oauth2_token_args",
            "oauth2_token_url",
            "password",
            "ping_method",
            "ping_headers",
            "ping_body",
            "proxy",
            "ssl_cert_data",
            "ssl_key_data",
            "ssl_verify_cert",
            "token",
            "token_type",
            "username",
        );

        #! Default I/O timeout in seconds
        const DefaultIoTimeoutSecs = 30;

        #! Default post_auth I/O timeout in seconds
        const DefaultPostAuthIoTimeoutSecs = 30;

        #! Default time limit for a call of an app's or action's function, such as an action's API function
        /** @see setCallTimeout()
        */
        const DefaultCallTimeout = 30m;

        #! Environment variable that sets the call time limit in seconds when the module is loaded
        /** @see setCallTimeout()
        */
        const CallTimeoutEnv = "QORE_TYPESCRIPT_CALL_TIMEOUT_SECS";

        #! Default time without use after which a \c ts-proxy child process is ended
        /** @see setChildIdleTimeout()

            @since v8 2.6
        */
        const DefaultChildIdleTimeout = 10m;

        #! Environment variable that sets the idle time of the child processes in seconds when the module is loaded
        /** @see setChildIdleTimeout()

            @since v8 2.6
        */
        const ChildIdleTimeoutEnv = "QORE_TYPESCRIPT_PROXY_IDLE_TIMEOUT_SECS";

        #! Environment variable that sets the limit of the running event sources when the module is loaded
        /** @see setMaxEventSources()

            @since v8 2.6
        */
        const MaxEventSourcesEnv = "QORE_TYPESCRIPT_MAX_EVENT_SOURCES";

        #! Default time after the failed start of an app until the module starts it again
        const DefaultAppRetryDelay = 10m;

        #! The error that ends the first use of an action whose app was removed; see beginActionStore()
        const ActionOvertakenError = "ACTION-OVERTAKEN";

        #! Environment variable that sets the time until a failed app is started again, as a positive number of seconds
        const AppRetryDelayEnv = "QORE_TYPESCRIPT_APP_RETRY_SECS";

        #! Current canonical TypeScript provider-schema boundary version
        const ProviderSchemaVersion = 1;

        #! Catalogue protocol supporting retryable schema metadata, connection-only registration, single polls, and the
        #! trigger attributes webhook_single and webhook_find
        const CatalogueProtocolVersion = 4;

        #! Stable owner identity for qualified discovery inventory
        const DiscoveryInventoryProviderName = "TypeScriptActionInterface";

        #! Name of the directory <-> app-name map file (written next to the app dir during
        #! a full load; used to register apps pending from the data index at runtime)
        const AppDirMapFile = "ts-app-dirs.yaml";

        #! JavaScript event subtype for connections
        const AES_JS_EVENT = "javascript-event";

        #! Webhook event subtype for connections
        const AES_WH_EVENT = "webhook-event";

        #! Default event ID
        const DefaultEventId = "event";

        #! Default table path var
        const TablePathVar = <DataProviderPathVarInfo>{
            "display_name": "Table",
            "desc": "The table name",
            "short_desc": "The table name",
        };
    }

    private:internal {
        #! The base directory for apps currently being registered
        /** App definitions can refer to their resources with paths relative to the directory holding the app
            catalogue (ex: \c "schemas/asana.swagger.json"); those paths must be resolved relative to that
            directory and not to the current working directory of the process registering the apps, which is
            arbitrary (ex: \c "qctl update-index" run from any directory)
        */
        static *string app_base_dir;

        #! App map for delayed initialization: app -> info
        static hash<string, hash<AppInfo>> appmap = {};

        #! App map after app initialization: app -> info
        static hash<string, hash<AppInfo>> initialized_appmap = {};

        #! Apps whose identity and connection are registered, including those waiting for schemas
        static hash<string, bool> app_connection_registered = {};

        #! Last schema availability error; individual map operations are atomic in the Qore runtime
        static hash<string, hash<ExceptionInfo>> app_schema_error_map = {};

        const AppMetadataKeys = map $1.getName(), TypedHash::forName("DataProviderAppInfo").getMembers();

        #! An ISO-8601 date and time with a UTC offset, as \c billing.effective_date takes it (qoretechnologies/qore#8376)
        const DataTermsDateTimeRegex = "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\\.[0-9]{1,6})?)?"
            "(Z|[-+][0-9]{2}:[0-9]{2})$";

        #! Init map for apps already initialized
        static hash<string, bool> initmap = {};

        #! Action map for delayed initialization: app -> action -> info
        /** An entry is made and changed with @ref app_init_lock held; see enterAction(), claimAction() and
            endHandOver()
        */
        static hash<string, hash<string, hash<ActionInfo>>> actionmap = {};

        #! Lightweight producer inventory: app -> action -> True
        /** An app key with an empty action map still represents the app. This map is populated before schema
            materialization so failed action registration remains detectable by discovery qualification.
        */
        static hash<string, hash<string, bool>> discovery_inventory_map = {};

        #! Apps whose complete inventory batch is waiting for its matching app registration
        /** This distinguishes current catalogue batches from the per-record fallback used by older scripts, so a
            dynamic replacement preserves only a newly published complete batch.
        */
        static hash<string, bool> discovery_inventory_batch_map = {};

        #! Source-load failures that prevent a complete producer inventory from being published
        static hash<string, hash<ExceptionInfo>> discovery_inventory_failure_map = {};

        #! Action script sources that registered an app without publishing its identity batch first
        /** Such a script predates registerDiscoveryInventory() in this module; its apps still work, but
            qualified discovery has no exact inventory for them, which is otherwise silent.

            @see getIncompleteInventorySources()
        */
        static hash<string, bool> incomplete_inventory_source_map = {};

        #! Leaf lock guarding the lightweight producer inventory
        static Mutex discovery_inventory_lock();

        #! Maps from scheme names to apps
        static hash<string, string> samap = {};

        #! Maps from app names to REST getOptions
        static hash<string, hash<auto>> armap = {};

        #! Maps from app names to REST schemas (Swagger 2.0 or OpenAPI 3.0/3.1)
        static hash<string, AbstractRestSchemaValidator> app_schema_map = {};

        #! Maps from app names to RestSchemaDataProvider objects
        static hash<string, RestSchemaDataProvider> app_schema_dp = {};

        #! Maps from app and schema names to REST schemas (Swagger 2.0 or OpenAPI 3.0/3.1)
        static hash<string, hash<string, AbstractRestSchemaValidator>> app_schema_schema_map = {};

        #! Maps from app and schema names to RestSchemaDataProvider objects
        static hash<string, hash<string, RestSchemaDataProvider>> app_schema_schema_dp = {};

        #! Maps from lower-case app names to Google app definitions
        static hash<string, hash<GoogleAppInfo>> google_app_map = {};

        #! Maps from app names to REST template options; app -> option -> True
        static hash<string, hash<string, bool>> atmap = {};

        #! Maps from app names to default URL
        static hash<string, string> aumap = {};

        #! Maps from app names to connection -> REST schema path option maps
        static hash<string, hash<string, string>> app_conn_opt_map = {};

        #! Maps from app names to URL option names
        static hash<string, string> app_url_option_map = {};

        #! Maps from app names to secret URL path masking configuration (True or regex string)
        static hash<string, auto> app_secret_url_path_map = {};

        #! Maps from app names to the rules that fail a ping whose successful response reports an error
        static hash<string, list<hash<auto>>> app_ping_response_error_map = {};

        #! Flag AWS apps
        static hash<string, bool> aws_app_map = {};

        #! Maps from app names to include_response_headers flag (default: True)
        static hash<string, bool> app_include_response_headers_map = {};

        #! Connection map for testing
        static hash<string, TypeScriptAppRestConnection> cmap = {};

        #! Actions supporting events; app -> action -> subtype
        static hash<string, hash<string, string>> emap = {};

        #! Actions supporting record search; app -> action -> True
        static hash<string, hash<string, bool>> smap = {};

        #! Actions supporting record creation; app -> action -> True
        static hash<string, hash<string, bool>> crmap = {};

        #! Actions supporting record updates; app -> action -> True
        static hash<string, hash<string, bool>> updmap = {};

        #! Actions supporting record upserts; app -> action -> True
        static hash<string, hash<string, bool>> upsmap = {};

        #! Actions supporting record deletes; app -> action -> True
        static hash<string, hash<string, bool>> dmap = {};

        #! Maps lower-case app names to camel case names
        static hash<string, string> appcasemap = {};

        #! App-initialization in-progress markers: app name -> owning thread TID
        /** Serializes per-app initialization without holding any global lock across the module loads
            performed during app registration (see initApp()).  While an entry is present, that app is
            being initialized by the mapped TID; the entry is removed and @ref app_init_cond broadcast
            on completion (success or failure).
        */
        static hash<string, int> app_init_inprogress = {};

        #! What the marks of the apps belong to: \c start, \c removal or \c change -> app name -> object
        /** For @ref app_init_inprogress, @ref app_removals and @ref app_changes; guarded by @ref app_init_lock.  The
            references are weak: the object ends with the call that set the mark, however the call ends.  A mark whose
            object is gone counts no more, whatever thread it names; see dropEndedMarks().  The reference stays when
            the object is gone, but no member of it can be read then
        */
        static hash<string, hash<auto>> app_mark_owners = {
            "start": {},
            "removal": {},
            "change": {},
        };

        #! The loads of pending apps that have not ended: app name -> \c info: the pending entry, and \c removals
        /** The start that has the app's marker makes the entry before the load and removes it after it.  If the load
            was stopped or failed, the end of the start makes the app pending again, or else the next start; see
            restorePendingApp()
        */
        static hash<string, hash<auto>> app_loads = {};

        #! Lock guarding @ref app_init_inprogress and @ref app_init_cond (a short-held leaf lock)
        static Mutex app_init_lock();

        #! Condition used to wait for a concurrent initialization of the same app to complete
        static Condition app_init_cond();

        #! The apps whose own start failed: app name -> the error; guarded by @ref app_init_lock
        /** Restricted code is refused such an app by name.  An entry is removed only when the app has started: the
            host starts it again with initApp() at any time, and the module itself after a time (see appRetryMain() and
            initAppUnchecked())
        */
        static hash<string, string> app_start_failures = {};

        #! The time after the failed start of an app until the module starts it again
        static date app_retry_delay
            = TypeScriptActionInterfacePriv::getEnvTimeout(AppRetryDelayEnv, DefaultAppRetryDelay);

        #! When the module starts an app itself: app name -> monotonic time in microseconds
        /** Guarded by @ref app_init_lock; see requestAppStart() */
        static hash<string, int> app_retry_times = {};

        #! The app that the module's own thread starts now; guarded by @ref app_init_lock
        static *string app_retry_current;

        #! The module's own thread that starts apps: its TID, 0 until it runs, or @ref NOTHING if there is none
        /** Guarded by @ref app_init_lock */
        static *int app_retry_tid;

        #! The process that loaded the module; see endAppRetries()
        static int app_retry_owner_pid = getpid();

        #! The child process created with \c fork() that started a thread of its own for failed apps
        /** Set and read with @ref app_retry_child_lock held; see endAppRetries() */
        static int app_retry_pid = 0;

        #! Orders the start of such a thread and the end of a child process created with \c fork()
        /** Taken only in a child process, so that no child gets it from the process that loaded the module while a
            thread of that process has it
        */
        static Mutex app_retry_child_lock();

        #! Wakes the module's own thread; used with @ref app_init_lock
        static Condition app_retry_cond();

        #! Starts appRetryMain() in a thread that no sandbox governs, or @ref NOTHING; removed when the process ends
        static *code app_retry_start = TypeScriptActionInterface::initAppRetry();

        #! The apps that are being taken out of the catalogue after a failed start: app name -> thread TID
        /** Guarded by @ref app_init_lock; no thread starts an app that has an entry here (see initAppUnchecked())
        */
        static hash<string, int> app_removals = {};

        #! The number of times that an app was removed: app name -> number; guarded by @ref app_init_lock
        /** A start remembers the number when it begins: if it is another one later, the app that is registered then is
            not the one that the start began with (see checkCurrentStart())
        */
        static hash<string, int> app_removal_counts = {};

        #! The entries of the catalogue that this module registered: app name -> \c app: the app, if it is registered
        /** An app that the catalogue initializes on demand has an entry without \c app.  Only an entry that this module
            registered is removed after a failed start; see ownsCatalogueEntry()
        */
        static hash<string, hash<auto>> app_catalogue_entries = {};

        #! If the catalogue can keep what belongs to an app whose start failed (DataProvider 3.79)
        static bool failed_app_method = (select Class::forName("DataProvider::DataProviderActionCatalog")
            .getStaticMethods(), $1.getName() == "deregisterFailedApp").val();

        #! The apps whose registration a thread changes in one step: app name -> thread TID
        /** Guarded by @ref app_init_lock; see AppChangeHelper */
        static hash<string, int> app_changes = {};

        #! The threads that are about to store an action in the catalogue: app name -> number -> thread TID
        /** Guarded by @ref app_init_lock; only a removal of the app waits for them.  An entry goes away when the
            catalogue has the action, before it calls its listeners.  See ActionStoreHelper */
        static hash<string, hash<string, int>> action_stores = {};

        #! The number of the last store of an action; guarded by @ref app_init_lock
        static int action_store_count = 0;

        #! The number of the last call that gave an action to the catalogue; guarded by @ref app_init_lock
        static int action_hand_overs = 0;

        #! The registered actions that the host's own code registered: app name -> action name -> True
        /** Guarded by @ref app_init_lock; the programs of tenants have only the functions of the app's own code (see
            isHostAction())
        */
        static hash<string, hash<string, bool>> host_actions = {};

        #! The failed apps that are taken out of the catalogue later; see removeLateApp()
        /** app name -> \c removals and \c failure: the arguments of removeFailedApp(); guarded by @ref app_init_lock
        */
        static hash<string, hash<auto>> app_late_removals = {};

        #! The last reason in the log for an app that could not start: app name -> reason
        /** Guarded by @ref app_init_lock; a reason that does not change is logged once, however often restricted code
            uses the app
        */
        static hash<string, string> app_logged_failures = {};

        #! The apps that are registered in the catalogue: app name -> True
        static hash<string, bool> app_registered = {};

        #! If the app declares I/O that a sandbox does not control: app name -> True or False (see checkAppAccess())
        /** There is no entry until the declarations of the app are known
        */
        static hash<string, bool> app_uncontrolled = {};

        #! The initializations of the pending connection schemes: app name -> closure (see initScheme())
        static hash<string, code> app_scheme_inits = {};

        #! Runs initAppRegistration() as the module's own code for any caller
        /** An app is registered for every caller of the process, whoever uses it first: what the registration creates
            must not record a sandbox or the restrictions of that caller (qoretechnologies/qore#9872)
        */
        static code init_app_registration
            = SandboxManager::createTrustedBuildCall(\TypeScriptActionInterface::initAppRegistration());

        #! Runs initActionRegistration() as the module's own code for any caller, as @ref init_app_registration does
        static code init_action_registration
            = SandboxManager::createTrustedBuildCall(\TypeScriptActionInterface::initActionRegistration());

        #! Creates the root provider as the module's own code, whoever needs it first; see createRoot()
        static code create_root = SandboxManager::createTrustedBuildCall(\TypeScriptActionInterface::createRoot());

        #! Time limit for calls of app and action functions; see setCallTimeout()
        static date call_timeout = TypeScriptActionInterfacePriv::getEnvTimeout(CallTimeoutEnv, DefaultCallTimeout);

        #! Time without use after which a child process is ended, or 0 for never; see setChildIdleTimeout()
        static date child_idle_timeout = seconds(TypeScriptActionInterfacePriv::getEnvNumber(ChildIdleTimeoutEnv,
            DefaultChildIdleTimeout.durationSeconds()));

        #! The number of event sources that can run in child processes, or 0 for no limit; see setMaxEventSources()
        static int max_event_sources = TypeScriptActionInterfacePriv::getEnvNumber(MaxEventSourcesEnv, 0);
    }

    #! Sets the time limit for calls of app and action functions
    /** The limit applies to each call of an app's or action's function, such as an action's API function, a
        record operation, or a webhook registration, and to the request of an action with a REST schema, unless the app
        or action sets its own limit with \c io_timeout_secs.  A call that has not completed when the limit is reached
        fails with an error.  Each call for a block of the records of a search has the limit; see
        @ref typescriptactioninterface_time_limits.  Event functions have no limit; they run until their events are
        stopped.

        The limit applies to calls made after it is set, including calls run in \c ts-proxy child processes that
        are started afterwards.  When the module is loaded, the limit is taken from the
        \c QORE_TYPESCRIPT_CALL_TIMEOUT_SECS environment variable (a number of seconds) if it is set, and is
        @ref DefaultCallTimeout (30 minutes) otherwise.

        @param limit the time limit; must be at least one second

        @throw CALL-TIMEOUT-ERROR the limit is less than one second
        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the limit is
        process-wide and applies to the calls of every caller

        @par Example:
        @code{.py}
# allow long AI actions up to one hour
TypeScriptActionInterface::setCallTimeout(1h);
        @endcode
    */
    static setCallTimeout(date limit) [dom=PROCESS_CONTROL] {
        # process-wide: it applies to the calls of every caller (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("set the call time limit of the TypeScript action interface");
        if (limit < 1s) {
            throw "CALL-TIMEOUT-ERROR", sprintf("the call time limit must be at least one second; got %y", limit);
        }
        call_timeout = limit;
    }

    #! Returns the time limit for calls of app and action functions
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the limit is the
        host's configuration

        @see setCallTimeout()
    */
    static date getCallTimeout() [dom=PROCESS_CONTROL] {
        # the host's configuration (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("get the call time limit of the TypeScript action interface");
        return call_timeout;
    }

    #! The unchecked implementation of getCallTimeout(), for the module's own code
    private:internal static date getCallTimeoutUnchecked() {
        return call_timeout;
    }

    #! Sets the time without use after which a \c ts-proxy child process of the process server is ended
    /** A child process is unused when no call, no search and no event source has it.  An event source has its process
        until it is stopped, also if it gets no events.  The unused process that was used last stays, so that the next
        call does not wait for the start of a process.  See @ref typescriptactioninterface_child_processes.

        The setting applies to the processes that run already as well.  When the module is loaded, it is taken from the
        \c QORE_TYPESCRIPT_PROXY_IDLE_TIMEOUT_SECS environment variable (a number of seconds, 0 for no end) if it is
        set, and is @ref DefaultChildIdleTimeout (10 minutes) otherwise.

        @param timeout the time without use; 0 means that unused processes run until the server is shut down

        @throw CHILD-IDLE-TIMEOUT-ERROR the time is negative or not a relative time
        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the setting is
        process-wide

        @par Example:
        @code{.py}
# give the memory of unused processes back after a minute
TypeScriptActionInterface::setChildIdleTimeout(1m);
        @endcode

        @since v8 2.6
    */
    static setChildIdleTimeout(date timeout) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the idle time of the TypeScript action child processes");
        if (timeout.absolute() || timeout.durationMicroseconds() < 0) {
            throw "CHILD-IDLE-TIMEOUT-ERROR", sprintf("the idle time must be a relative time that is not negative; "
                "got %y", timeout);
        }
        child_idle_timeout = timeout;
        # the threads that end unused processes wait until the end of the old time
        IdleProxies::wakeAll();
    }

    #! Returns the time without use after which a \c ts-proxy child process of the process server is ended
    /** @return the time, or 0 if unused processes run until the server is shut down

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the setting is the
        host's configuration

        @see setChildIdleTimeout()

        @since v8 2.6
    */
    static date getChildIdleTimeout() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("get the idle time of the TypeScript action child processes");
        return child_idle_timeout;
    }

    #! The unchecked implementation of getChildIdleTimeout(), for the module's own code
    private:internal static date getChildIdleTimeoutUnchecked() {
        return child_idle_timeout;
    }

    #! Sets the number of event sources that can run in \c ts-proxy child processes at the same time
    /** Each running event source (a started
        @ref TypeScriptActionInterface::TypeScriptActionEventDataProvider "TypeScriptActionEventDataProvider") has a
        child process of its own.  The start of another one is refused with \c EVENT-SOURCE-LIMIT-ERROR when the limit
        is reached, before anything is started.  See @ref typescriptactioninterface_child_processes for how to choose
        the number.

        An event source counts from its start until its stop has returned.  A child process that is started again, and
        an event source that is started again because its connection was updated, keep their place.  Calls and searches
        are not counted and never refused, so more processes than the limit can run.  A limit below the number of event
        sources that run stops none of them; it applies to the next start.

        When the module is loaded, the limit is taken from the \c QORE_TYPESCRIPT_MAX_EVENT_SOURCES environment
        variable if it is set; otherwise there is no limit.

        @param limit the number of event sources; 0 means no limit

        @throw EVENT-SOURCE-LIMIT-ERROR the number is negative
        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the setting is
        process-wide

        @par Example:
        @code{.py}
TypeScriptActionInterface::setMaxEventSources(20);
        @endcode

        @since v8 2.6
    */
    static setMaxEventSources(int limit) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the limit of the TypeScript action event sources");
        if (limit < 0) {
            throw "EVENT-SOURCE-LIMIT-ERROR", sprintf("the limit must not be negative; got %d", limit);
        }
        max_event_sources = limit;
    }

    #! Returns the number of event sources that can run in \c ts-proxy child processes at the same time
    /** @return the limit, or 0 if there is none

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the setting is the
        host's configuration

        @see setMaxEventSources()

        @since v8 2.6
    */
    static int getMaxEventSources() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("get the limit of the TypeScript action event sources");
        return max_event_sources;
    }

    #! The unchecked implementation of getMaxEventSources(), for the module's own code
    private:internal static int getMaxEventSourcesUnchecked() {
        return max_event_sources;
    }

    #! Returns the time limit of a call of a function of an app or action with the given \c io_timeout_secs value
    /** @param io_timeout_secs the app's or action's \c io_timeout_secs value, if any
        @param name the name of the app or action for error messages

        @return the app's or action's own limit, or @ref nothing if it has none, in which case the module's call
        time limit applies when the call is made

        @throw TYPESCRIPT-ACTION-ERROR \c io_timeout_secs is not a positive number of seconds
    */
    private:internal static *date getCallTimeoutFor(auto io_timeout_secs, string name) {
        if (!exists io_timeout_secs) {
            return;
        }
        if ((io_timeout_secs.typeCode() != NT_INT && io_timeout_secs.typeCode() != NT_FLOAT
                && io_timeout_secs.typeCode() != NT_NUMBER) || io_timeout_secs < 1) {
            throw "TYPESCRIPT-ACTION-ERROR", sprintf("%s has an invalid \"io_timeout_secs\" value %y; expecting a "
                "positive number of seconds", name, io_timeout_secs);
        }
        return seconds(io_timeout_secs);
    }

    #! Performs static initialization of the module
    /** The module registers the unchecked initialization as its static initializer, which DataProvider runs on the
        calling thread when the module is loaded, also by code that a sandbox governs; it runs once, so a further
        call by trusted code does not apply the DataProvider options to the servers' on-demand settings again
        (undoing disableServerOnDemand() or disableInProcessServerOnDemand()) or initialize every app again
        (qoretechnologies/qore#7185).  A failed initialization runs again at the next call.

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the
        initialization starts the process-wide servers on demand and initializes every app
    */
    static init() [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("initialize the TypeScript action interface");
        TypeScriptActionInterface::initUnchecked();
    }

    #! The unchecked implementation of init(), for the module's own code: the module's static initializer
    private:internal static initUnchecked() {
        {
            init_lock.lock();
            on_exit init_lock.unlock();
            if (init_done) {
                return;
            }
            init_done = True;
        }
        # DataProvider keeps a failed initializer for its next check, so a failed initialization runs again
        on_error {
            init_lock.lock();
            on_exit init_lock.unlock();
            init_done = False;
        }
        TypeScriptActionInterface::checkRootUnchecked();

        int opts = DataProvider::getOptions();
        if (opts & DPO_EnableServers) {
            TsaiProcessState::on_demand = True;
        } else if (opts & DPO_EnableInProcessServers) {
            TsaiProcessState::in_process_on_demand = True;
        }
        if (opts & DPO_DisableOnDemandInitialization) {
            TypeScriptActionInterface::initAllAppsUnchecked(opts & DPO_EnableOnDemandActions ? False : True);
        }
    }

    #! Register one or more dynamic apps from a JavaScript file
    /** The JavaScript source is written to a new directory below \a base_dir, which is renamed after the app that it
        registers.  The host must trust the script: its code runs with full access while it loads.

        The app is registered and initialized. The registration is complete or has no effect: if it fails, also after
        the app was registered (for example, when one of its actions cannot be converted or the app cannot be
        initialized), the app is deregistered, its new directory is removed and the failure is not retained in the
        catalog before the error is raised; with \a replace, the version of the app that was registered before is
        registered again from its directory, which is kept until the replacement succeeds, as a pending app that is
        initialized when it is first used, and the discovery inventory of the app is restored.

        @param base_dir the custom apps directory, which the app's files are written to
        @param fdata the JavaScript source of the app
        @param replace if @ref True, an app of the same name is replaced

        @return the names of the apps registered

        @throw APP-REGISTRATION-ERROR the registration failed; if it could not be undone completely, the description
        says what is left
        @throw PERMISSION-DENIED the calling code, or the code that a host-created object whose method calls this
        method was lent to, is restricted from the \c FILESYSTEM functional domain (see
        @ref typescriptactioninterface_caller_paths)
        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static *list<string> registerDynamicAppsFromJavaScript(string base_dir, data fdata, *bool replace)
            [dom=PROCESS_CONTROL,FILESYSTEM] {
        # the directory is the caller's input, also for the code that a host-created object was lent to: refused
        # before anything is written if that code is restricted (issue #290)
        TypeScriptActionInterface::checkCallerPath("base_dir", base_dir);
        return TypeScriptActionInterface::registerDynamicAppsFromJavaScriptIntern(base_dir, fdata, replace);
    }

    #! Registers dynamic apps from a JavaScript file in a directory that the module's own code chose
    /** The module loads a dynamic app on demand from the directory that the host configured for it
        (getDynamicAppPath()), also for a caller restricted from the file system; a caller restricted from the
        \c PROCESS_CONTROL functional domain is refused as by registerDynamicAppsFromJavaScript()
    */
    private:internal static *list<string> registerDynamicAppsFromJavaScriptIntern(string base_dir, data fdata,
            *bool replace) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register dynamic apps in the TypeScript action interface");
        # the apps are initialized in the registration (qore#8389)
        return TypeScriptActionInterfacePriv::processDynamicJavaScriptAppFile(base_dir, fdata, replace);
    }

    #! Deregister a dynamic app given the app name
    /** The app's directory is removed, also when the app is still pending initialization

        @throw PERMISSION-DENIED the code that a host-created object whose method calls this method was lent to is
        restricted from the \c FILESYSTEM functional domain (see @ref typescriptactioninterface_caller_paths)
    */
    static deregisterDynamicApp(string name) [dom=PROCESS_CONTROL,FILESYSTEM] {
        # the app's directory is removed for the caller (issue #290)
        if (SandboxManager::isLentToRestricted(DOM_FILESYSTEM)) {
            throw "PERMISSION-DENIED", "a dynamic app cannot be deregistered, as its directory is removed: the "
                "calling code is restricted from the FILESYSTEM functional domain";
        }
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("deregister a dynamic app of the TypeScript action interface");
        TypeScriptActionInterface::deregisterDynamicAppIntern(name);
    }

    #! Deregisters runtime state while optionally retaining an already-published replacement inventory batch
    /** @param name the name of the app
        @param preserve_discovery_inventory if @ref True, the app's discovery inventory is kept
        @param keep_dir if @ref True, the app's directory is kept; it is returned

        @return @ref nothing if no app of the name was registered, else a hash with key \c path: the directory
        of the dynamic app, if any (qore#8389)
    */
    private:internal static *hash<auto> deregisterDynamicAppIntern(string name,
            bool preserve_discovery_inventory = False, bool keep_dir = False) {
        # the directory of an app that is registered pending, without a catalog record yet; only a dynamic app
        # has one
        *string pending_path = appmap{name}.app.dynamic ? appmap{name}.app.info.path : NOTHING;
        # a start of the app that runs registers it before this, or not at all
        AppChangeHelper ach(name);
        *hash<DataProviderAppInfo> app = DataProviderActionCatalog::deregisterDynamicApp(name);
        remove app_catalogue_entries{name};
        TypeScriptActionInterface::countRemoval(name, app || exists appcasemap{name.lwr()});
        bool inventory_changed = False;
        if (!preserve_discovery_inventory) {
            AutoLock al(discovery_inventory_lock);
            TypeScriptActionInterface::noteDynamicInventory(name);
            inventory_changed = exists discovery_inventory_map{name};
            remove discovery_inventory_map{name};
            remove discovery_inventory_batch_map{name};
            if (inventory_changed) {
                # Keep the producer mutation and catalog-revision bump under
                # one lock interval. A concurrent qualification callback can
                # therefore observe either the old inventory/revision pair or
                # the new pair, never a mixed snapshot.
                DataProviderActionCatalog::markDiscoveryInventoryChanged(
                    DiscoveryInventoryProviderName);
            }
        }
        # Failed initialization never creates a catalog app; clear the producer's pending/failed
        # registration too, so explicit replacement can retry with a now-available local resource.
        if (!app && !exists appcasemap{name.lwr()}) {
            return;
        }
        *string path = app.info.path ?? pending_path;
        on_success if (!keep_dir && path.val()) {
            remove_path(path);
        }

        string appname = name.lwr();

        remove appcasemap{appname};
        remove initmap{name};
        remove appmap{name};
        remove initialized_appmap{name};
        remove TsaiProcessState::app_pools{name};
        TenantAppStatuses::forget(name);
        remove app_connection_registered{name};
        remove app_registered{name};
        remove app_uncontrolled{name};
        remove app_scheme_inits{name};
        TypeScriptActionInterface::forgetStartFailure(name);
        remove app_schema_error_map{name};
        if (*AbstractDataProvider prov = TsaiProcessState::Internal.rootDeregisterChild(appname)) {
            TsaiProcessState::Internal.appRemoveRequestTypes(prov);
        }

        string sname = "tsrest-" + appname;
        TypeScriptActionInterface::setConnectionMaps(name, <AppConnectionInfo>{});
        remove app_include_response_headers_map{appname};
        remove app_schema_map{appname};
        remove app_schema_schema_map{appname};
        remove app_schema_dp{appname};
        remove app_schema_schema_dp{appname};
        remove google_app_map{appname};
        ConnectionSchemeCache::deregisterScheme(sname);
        return {"path": path};
    }

    #! Records the discovery inventory of an app before a dynamic registration changes it (qore#8389)
    /** Called with @ref discovery_inventory_lock held before the inventory of \a app is changed; in a dynamic
        registration (see DynamicAppContextHelper), the inventory that the app had before the registration changed it
        first is recorded, so that it can be restored if the registration fails
    */
    private:internal static noteDynamicInventory(string app) {
        if (DynamicAppContextHelper::active() && !DynamicAppContextHelper::hasInventory(app)) {
            DynamicAppContextHelper::addInventory(app, {
                "exists": exists discovery_inventory_map{app},
                "actions": discovery_inventory_map{app},
                "batch": exists discovery_inventory_batch_map{app},
            });
        }
    }

    #! Restores the discovery inventory of apps that a failed dynamic registration changed (qore#8389)
    /** @param inventory app name -> the inventory recorded by noteDynamicInventory()
    */
    private:internal static restoreDynamicInventoryUnchecked(hash<string, hash<auto>> inventory) {
        AutoLock al(discovery_inventory_lock);
        bool changed;
        foreach hash<auto> i in (inventory.pairIterator()) {
            if (i.value."exists") {
                if (!exists discovery_inventory_map{i.key} || discovery_inventory_map{i.key} != i.value.actions) {
                    discovery_inventory_map{i.key} = i.value.actions;
                    changed = True;
                }
            } else if (exists discovery_inventory_map{i.key}) {
                remove discovery_inventory_map{i.key};
                changed = True;
            }
            if (i.value.batch) {
                discovery_inventory_batch_map{i.key} = True;
            } else {
                remove discovery_inventory_batch_map{i.key};
            }
        }
        if (changed) {
            # as for a new batch: the producer mutation and the catalog revision change under one lock interval
            DataProviderActionCatalog::markDiscoveryInventoryChanged(DiscoveryInventoryProviderName);
        }
    }

    #! Deregisters an app that a failed dynamic registration registered; its directory is kept (qore#8389)
    private:internal static deregisterFailedDynamicAppUnchecked(string name) {
        TypeScriptActionInterface::deregisterDynamicAppIntern(name, True, True);
    }

    #! Takes back the registration of an app that another module provides, if the app did not start (qore#10091)
    /** Only what this module keeps of the app is removed: the app's own module registers it in the catalogue, where an
        entry that it made stays (see removeFailedApp()).  The name is free then, and the module does not try to start the
        app again.  A failure that was reported stays in the catalogue

        @param name the name of an app that registerExistingApp() registered

        @return @ref False if the app has started: it stays, as its error is one of an action
    */
    private:internal static bool undoExistingAppUnchecked(string name) {
        AppChangeHelper ach(name);
        if (TypeScriptActionInterface::hasStarted(name)) {
            return False;
        }
        # the waiting actions of the app go with it
        TypeScriptActionInterface::countRemoval(name, True);
        remove appcasemap{name.lwr()};
        remove appmap{name};
        TypeScriptActionInterface::forgetStartFailure(name);
        return True;
    }

    #! Reports the failure of a registration; in a dynamic registration, only if the registration succeeds
    /** A dynamic registration (see DynamicAppContextHelper) that fails is undone and its error is raised to the
        caller, so a failure that it reports is retained in the catalog only when the registration succeeds; see
        TypeScriptActionInterfacePriv::processDynamicJavaScriptAppFile() (qore#8389)
    */
    private:internal static reportRegistrationFailure(string kind, string app, *string action,
            hash<ExceptionInfo> ex) {
        if (DynamicAppContextHelper::active()) {
            DynamicAppContextHelper::addFailure({
                "kind": kind,
                "app": app,
                "action": action,
                "ex": ex,
                "module_context": TypeScriptActionInterface::getModulePath(),
            });
            return;
        }
        DataProviderActionCatalog::reportInitializationFailure(kind, app, action, ex,
            TypeScriptActionInterface::getModulePath());
    }

    #! Initialize all pending apps
    /** Failures are retained in DataProviderActionCatalog::getInitializationFailures() while remaining apps
        continue to initialize. Failed apps retain their pending metadata for a later retry.
        @param do_actions also initialize each app's actions if True
        @note Direct calls to initApp() and initAppAction() still propagate initialization errors.
        @par Example
        @code{.py}
        TypeScriptActionInterface::initAllApps(False);
        auto failures = DataProviderActionCatalog::getInitializationFailures();
        @endcode
    */
    static initAllApps(bool do_actions = True) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("initialize all apps of the TypeScript action interface");
        TypeScriptActionInterface::initAllAppsUnchecked(do_actions);
    }

    #! The unchecked implementation of initAllApps(), for the module's own code
    private:internal static initAllAppsUnchecked(bool do_actions = True) {
        foreach string app in (keys appmap) {
            try {
                TypeScriptActionInterface::initAppUnchecked(app, do_actions);
            } catch (hash<ExceptionInfo> ex) {
                # Action initialization already retains the exact action failure; do not mark a successfully
                # initialized app as failed. Also cover errors before publishApp(), such as lazy loads.  A stop of this
                # thread is no failure of the app: the loop raises it again
                if (!initmap{app} && !TypeScriptActionInterface::isStopError(ex)) {
                    DataProviderActionCatalog::reportInitializationFailure("app", app, NOTHING,
                        TypeScriptActionInterface::getPublicStartError(app, ex),
                        TypeScriptActionInterface::getModulePath());
                }
            }
        }
    }

    #! Returns a list of all pending apps
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the apps are those
        that the host's catalogues registered; the module's root data provider lists them for every caller
    */
    static *list<string> getPendingApps() [dom=PROCESS_CONTROL] {
        # the host's catalogue (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("get the pending apps of the TypeScript action interface");
        return TypeScriptActionInterface::getPendingAppsUnchecked();
    }

    #! The unchecked implementation of getPendingApps(), for the module's own code
    private:internal static *list<string> getPendingAppsUnchecked() {
        return map $1.lwr(), keys appmap;
    }

    #! Returns exact app/action identities discovered at the TypeScript producer boundary
    /** The result contains no action schema data and is safe to collect during ProviderIndex qualification.
        @return a snapshot of exact app and app/action identities

        @par Example
        Verify that an installed TypeScript catalogue published identities before generating a release index:
        @code{.py}
list<hash<DataProviderDiscoveryExpectedIdentityInfo>> inventory
    = TypeScriptActionInterface::getDiscoveryInventory();
if (!inventory) {
    throw "EMPTY-INVENTORY", "The TypeScript provider catalogue is empty";
}
        @endcode

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the inventory and
        its source failures are those of the host's catalogues

        @since %TypeScriptActionInterface 1.1
    */
    static list<hash<DataProviderDiscoveryExpectedIdentityInfo>>
            getDiscoveryInventory() [dom=PROCESS_CONTROL] {
        # the host's catalogues (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("get the discovery inventory of the TypeScript action interface");
        return TypeScriptActionInterface::getDiscoveryInventoryUnchecked();
    }

    #! The unchecked implementation of getDiscoveryInventory(), for the module's own code
    private:internal static list<hash<DataProviderDiscoveryExpectedIdentityInfo>> getDiscoveryInventoryUnchecked() {
        list<hash<DataProviderDiscoveryExpectedIdentityInfo>> rv
            = new list<hash<DataProviderDiscoveryExpectedIdentityInfo>>();
        AutoLock al(discovery_inventory_lock);
        if (discovery_inventory_failure_map) {
            # the sources are the files of the server's settings, and their errors can show their paths: only the host
            # gets them; the catalogue calls this provider for any caller (see
            # DataProviderActionCatalog::getDiscoveryInventoryFailures()), and the host's log has them
            bool host = SandboxManager::isProcessWideRegistrationAllowed();
            list<hash<auto>> failures = new list<hash<auto>>();
            foreach string source in (sort(keys
                    discovery_inventory_failure_map)) {
                hash<ExceptionInfo> ex
                    = discovery_inventory_failure_map{source};
                failures += host
                    ? {
                        "source": source,
                        "error": ex.err,
                        "description": ex.desc,
                        "argument": ex.arg,
                    }
                    : {
                        "error": ex.err,
                    };
            }
            throw "TYPESCRIPT-PROVIDER-INVENTORY-SOURCE-ERROR", sprintf(
                "%d TypeScript provider source%s failed before publishing a complete inventory",
                failures.size(), failures.size() == 1 ? "" : "s"), {
                    "failures": failures,
                };
        }
        foreach string app in (sort(keys discovery_inventory_map)) {
            rv += <DataProviderDiscoveryExpectedIdentityInfo>{
                "app": app,
            };
            foreach string action in (sort(keys
                    discovery_inventory_map{app})) {
                rv += <DataProviderDiscoveryExpectedIdentityInfo>{
                    "app": app,
                    "action": action,
                };
            }
        }
        return rv;
    }

    #! Retains a source-level failure that prevents complete producer inventory discovery
    /** This boundary is used when loading or invoking a TypeScript catalogue fails before a valid app/action
        identity reaches the per-record registration methods. The inventory callback then fails qualification
        structurally instead of leaving the error only in diagnostic output.

        @param source stable source path or identity
        @param ex original exception

        @par Example
        Preserve a catalogue load error so release qualification cannot mistake it for an empty source:
        @code{.py}
try {
    loadTypeScriptCatalogue(source);
} catch (hash<ExceptionInfo> ex) {
    TypeScriptActionInterface::reportDiscoverySourceFailure(source, ex);
}
        @endcode

        @since %TypeScriptActionInterface 1.1
    */
    static reportDiscoverySourceFailure(string source,
            hash<ExceptionInfo> ex) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("report a discovery source failure of the TypeScript action "
            "interface");
        TypeScriptActionInterface::reportDiscoverySourceFailureUnchecked(source, ex);
    }

    #! The unchecked implementation of reportDiscoverySourceFailure(), for the module's own code
    private:internal static reportDiscoverySourceFailureUnchecked(string source,
            hash<ExceptionInfo> ex) {
        if (!source.val()) {
            source = "<unknown TypeScript provider source>";
        }
        AutoLock al(discovery_inventory_lock);
        discovery_inventory_failure_map{source} = ex;
        DataProviderActionCatalog::markDiscoveryInventoryChanged(
            DiscoveryInventoryProviderName);
    }

    #! Clears a retained source-level failure after the exact source succeeds
    /** @param source stable source path or identity

        @par Example
        Clear only the matching failure after a successful retry:
        @code{.py}
loadTypeScriptCatalogue(source);
TypeScriptActionInterface::clearDiscoverySourceFailure(source);
        @endcode

        @since %TypeScriptActionInterface 1.1
    */
    static clearDiscoverySourceFailure(string source) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("clear a discovery source failure of the TypeScript action "
            "interface");
        TypeScriptActionInterface::clearDiscoverySourceFailureUnchecked(source);
    }

    #! The unchecked implementation of clearDiscoverySourceFailure(), for the module's own code
    private:internal static clearDiscoverySourceFailureUnchecked(string source) {
        AutoLock al(discovery_inventory_lock);
        if (!exists discovery_inventory_failure_map{source}) {
            return;
        }
        remove discovery_inventory_failure_map{source};
        DataProviderActionCatalog::markDiscoveryInventoryChanged(
            DiscoveryInventoryProviderName);
    }

    #! Returns action script sources that register apps without publishing identity batches
    /** A script built before registerDiscoveryInventory() existed never publishes a complete identity batch,
        so its apps register and work normally while qualified discovery has no exact inventory to check them
        against.  That combination -- a module newer than the action script it loads -- is otherwise silent, so
        each such source is reported once as a warning and retained here for diagnostics.

        The opposite skew (a script newer than the module) is not silent: the script asserts the registration
        API it needs before registering anything and names what the module does not provide.

        @return the action script paths seen registering an app without a complete identity batch, sorted; an
            empty list when every registration observed the current producer contract

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code: the sources are paths of
        the host (qoretechnologies/qore#7185)

        @since %TypeScriptActionInterface 1.1
    */
    static list<string> getIncompleteInventorySources() [dom=PROCESS_CONTROL] {
        # the host's paths (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("get the incomplete inventory sources of the TypeScript action interface");
        AutoLock al(discovery_inventory_lock);
        return sort(keys incomplete_inventory_source_map);
    }

    #! Publishes a complete lightweight producer identity batch before schema materialization
    /** The TypeScript catalogue calls this once for one app and all of its actions before invoking the first
        registration callback. A malformed earlier record therefore cannot hide later action identities from
        qualified discovery. A later batch for the same app replaces its inventory exactly.

        @param identities exact app and optional action identities

        @throw TYPESCRIPT-PROVIDER-INVENTORY-ERROR if an identity is malformed

        @par Example
        Publish one app and its complete action set before converting any action schemas:
        @code{.py}
TypeScriptActionInterface::registerDiscoveryInventory((
    {"app": "Example"},
    {"app": "Example", "action": "create-record"},
));
        @endcode

        @since %TypeScriptActionInterface 1.1
    */
    static registerDiscoveryInventory(list<auto> identities) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register the discovery inventory of the TypeScript action "
            "interface");
        TypeScriptActionInterface::registerDiscoveryInventoryUnchecked(identities);
    }

    #! The unchecked implementation of registerDiscoveryInventory(), for the module's own code
    private:internal static registerDiscoveryInventoryUnchecked(list<auto> identities) {
        if (_pool_clone_mode) {
            return;
        }
        *string app;
        bool has_app_identity;
        # explicitly empty: declared values are not auto-initialized, and an app with no actions
        # publishes an app-only batch, which must record an empty action set rather than no value
        hash<string, bool> actions = {};
        foreach auto identity_value in (identities) {
            hash<auto> identity;
            if (identity_value instanceof JavaScriptObject) {
                identity = cast<JavaScriptObject>(identity_value).toData();
            } else if (identity_value.typeCode() == NT_HASH) {
                identity = identity_value;
            } else {
                throw "TYPESCRIPT-PROVIDER-INVENTORY-ERROR", sprintf(
                    "invalid TypeScript provider inventory identity: %y",
                    identity_value);
            }
            if (identity.app.typeCode() != NT_STRING
                    || !identity.app.val()
                    || (identity.hasKey("action")
                        && (identity.action.typeCode() != NT_STRING
                            || !identity.action.val()))
                    || identity - ("app", "action")) {
                throw "TYPESCRIPT-PROVIDER-INVENTORY-ERROR", sprintf(
                    "invalid TypeScript provider inventory identity: %y",
                    identity);
            }
            if (app && app != identity.app) {
                throw "TYPESCRIPT-PROVIDER-INVENTORY-ERROR", sprintf(
                    "a complete TypeScript provider inventory batch must describe one app; got %y and %y",
                    app, identity.app);
            }
            app = identity.app;
            if (identity.hasKey("action")) {
                actions{identity.action} = True;
            } else {
                has_app_identity = True;
            }
        }
        if (!app || !has_app_identity) {
            throw "TYPESCRIPT-PROVIDER-INVENTORY-ERROR",
                "a complete TypeScript provider inventory batch must contain one app identity";
        }
        bool changed;
        {
            AutoLock al(discovery_inventory_lock);
            TypeScriptActionInterface::noteDynamicInventory(app);
            changed = !exists discovery_inventory_map{app}
                || discovery_inventory_map{app} != actions;
            if (changed) {
                discovery_inventory_map{app} = actions;
                # Linearize producer inventory replacement with the Qore
                # catalog revision while readers are excluded by this lock.
                DataProviderActionCatalog::markDiscoveryInventoryChanged(
                    DiscoveryInventoryProviderName);
            }
            discovery_inventory_batch_map{app} = True;
        }
    }

    #! Returns this module's path for data-provider catalog indexing
    private:internal static *string getModulePath() {
        return get_module_hash().TypeScriptActionInterface.path;
    }

    #! Returns summary info for pending (not-yet-initialized) apps from metadata
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the apps are those
        that the host's catalogues registered; the module's root data provider lists them for every caller
    */
    static *list<hash<DataProviderSummaryInfo>> getPendingAppSummaryInfo() [dom=PROCESS_CONTROL] {
        # the host's catalogue (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("get the pending apps of the TypeScript action interface");
        return TypeScriptActionInterface::getPendingAppSummaryInfoUnchecked();
    }

    #! The unchecked implementation of getPendingAppSummaryInfo(), for the module's own code
    private:internal static *list<hash<DataProviderSummaryInfo>> getPendingAppSummaryInfoUnchecked() {
        return map <DataProviderSummaryInfo>{
            "name": $1.value.app.name.lwr(),
            "display_name": $1.value.app.display_name,
            "short_desc": $1.value.app.short_desc,
            "desc": $1.value.app.desc,
            "type": "TypeScriptActionAppDataProvider",
            "supports_children": True,
        }, appmap.pairIterator();
    }

    #! Sets the base directory used to resolve paths in app definitions relative to the app catalogue
    /** @param dir the directory holding the app catalogue; @ref nothing to resolve relative paths against the
        current working directory of the process
    */
    static setAppBaseDir(*string dir) [dom=PROCESS_CONTROL] {
        # the directory is the caller's input: the module resolves the paths of the apps registered later against it
        # (issue #290)
        TypeScriptActionInterface::checkCallerPath("dir", dir);
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("set the app base directory of the TypeScript action interface");
        TypeScriptActionInterface::setAppBaseDirUnchecked(dir);
    }

    #! The unchecked implementation of setAppBaseDir(), for the module's own code
    private:internal static setAppBaseDirUnchecked(*string dir) {
        app_base_dir = exists dir && !absolute_path(dir) ? getcwd() + DirSep + dir : dir;
    }

    #! Returns the base directory used to resolve paths in app definitions relative to the app catalogue
    /** @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code: the directory is a path
        of the host
    */
    static string getAppBaseDir() [dom=PROCESS_CONTROL] {
        # the host's configuration (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("get the app base directory of the TypeScript action interface");
        return TypeScriptActionInterface::getAppBaseDirUnchecked();
    }

    #! The unchecked implementation of getAppBaseDir(), for the module's own code
    private:internal static string getAppBaseDirUnchecked() {
        return _app_script_dir ?? app_base_dir ?? getcwd();
    }

    #! Returns the directory that the paths in the definition of an app that is being registered are relative to
    /** The app base directory (see setAppBaseDir()), which the full load of the app catalogue sets; but an app that
        was registered pending from the index and is being completed on first use (see initAppIntern()) keeps the
        catalogue directory that its pending entry recorded: the completed entry replaces the pending one, and the
        process that completes it is not the one that loaded the catalogue, nor does its working directory have to
        be the catalogue's (the paths of the app were resolved against the arbitrary working directory
        and the app failed to initialize with FILE-OPEN2-ERROR)
    */
    private:internal static string getRegistrationDir() {
        return CompletingPendingAppHelper::getDir() ?? TypeScriptActionInterface::getAppBaseDirUnchecked();
    }

    #! Registers the module's apps as pending from the data index, loaded on demand
    /** Reads the generated directory<->app-name map (\c ts-app-dirs.yaml, written next
        to \a apps_dir by a previous full load) rather than scanning the filesystem,
        and for each mapped app that the data index (ProviderIndexUtil) exposes as a
        \c "tsrest-" app, registers it pending through the standard registerPendingApp()
        / registerPendingScheme() primitives — exactly the closures the catalogue and
        connection layers already use to trigger on-demand init.  The app
        implementation and its SDK are NOT loaded here; each app's JS is loaded from
        its directory only on first use (see initAppIntern()).

        Invalid cached app names are logged and skipped. Each pending scheme is built from the validated
        app name, even if the cached scheme is stale.

        @param apps_dir the directory holding the per-app subdirectories (its parent
        holds the \c ts-app-dirs.yaml map)
        @return the number of apps registered pending (0 if the map is missing/empty,
        e.g. before the index has ever been built — the caller then falls back to a
        full load); a map that cannot be used is logged and counts as missing

        @throw PERMISSION-DENIED the calling code, or the code that a host-created object whose method calls this
        method was lent to, is restricted from the \c FILESYSTEM functional domain (see
        @ref typescriptactioninterface_caller_paths)
    */
    static int registerPendingAppsFromIndex(string apps_dir) [dom=PROCESS_CONTROL,FILESYSTEM] {
        # the directory is the caller's input, also for the code that a host-created object was lent to: refused
        # before anything is read if that code is restricted (issue #290)
        TypeScriptActionInterface::checkCallerPath("apps_dir", apps_dir);
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register the pending apps of the TypeScript action interface");
        return TypeScriptActionInterface::registerPendingAppsFromIndexUnchecked(apps_dir);
    }

    #! The unchecked implementation of registerPendingAppsFromIndex(), for the module's own code
    private:internal static int registerPendingAppsFromIndexUnchecked(string apps_dir) {
        if (!absolute_path(apps_dir)) {
            apps_dir = getcwd() + DirSep + apps_dir;
        }
        # The app directory name is not derivable from the app name (e.g. dir
        # "active-directory" -> app "AzureActiveDirectory", "esignature" ->
        # "DocuSignESignature"), so use the directory <-> app-name map written by a
        # previous full load (loadAllAppsFromDir, run during `qctl update-index`).
        *hash<string, string> dirmap = TypeScriptActionInterfacePriv::readAppDirMap(
            dirname(apps_dir) + DirSep + AppDirMapFile);
        if (!dirmap) {
            return 0;
        }
        # index app info keyed by name (tsrest apps only)
        hash<string, hash<auto>> by_name;
        foreach hash<auto> ai in (ProviderIndexUtil::getCachedApps() ?? ()) {
            if (ai.name.val() && ai.scheme.val() && ai.scheme =~ /^tsrest-/) {
                by_name{ai.name} = ai;
            }
        }
        int count = 0;
        foreach hash<auto> i in (dirmap.pairIterator()) {
            string dname = i.key;
            string name = i.value;
            *hash<auto> info = by_name{name};
            if (!info) {
                # not a tsrest app in the index (e.g. an "existing" app provided by
                # another module); skip
                continue;
            }
            try {
                TypeScriptActionInterface::checkDynamicAppName(name);
            } catch (hash<ExceptionInfo> ex) {
                if (ex.err != "APP-ERROR") {
                    rethrow;
                }
                TSAI::warn("Skipping cached TypeScript app: %s", ex.desc);
                continue;
            }
            string appname = name.lwr();
            if (exists appcasemap{appname} || initmap{name}) {
                continue;
            }
            appmap{name} = <AppInfo>{
                "app": {
                    "name": name,
                    "presentation_source_locale": info.presentation_source_locale,
                    "display_name": info.display_name,
                    "short_desc": info.short_desc,
                    "desc": info.desc,
                },
                # app definitions refer to their resources relative to the app catalogue directory
                "cwd": dirname(apps_dir),
                "pending_path": apps_dir + DirSep + dname,
            };
            bool moved = TsaiProcessState::app_load_paths{name} != apps_dir + DirSep + dname;
            TsaiProcessState::app_load_paths{name} = apps_dir + DirSep + dname;
            TenantAppStatuses::note(name, dname, moved);
            appcasemap{appname} = name;
            TypeScriptActionInterface::registerPendingAppScheme(name);
            TypeScriptActionInterface::registerPendingCatalogueApp(name);
            ++count;
        }
        return count;
    }

    #! Sets the server to start on demand
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the server is
        process-wide and runs the calls of every caller
    */
    static startServerOnDemand() [dom=PROCESS_CONTROL] {
        # the server is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("start the TypeScript action process server on demand");
        TsaiProcessState::sm.lock();
        on_exit TsaiProcessState::sm.unlock();

        TsaiProcessState::on_demand = True;
    }

    #! Disables starting the server on demand
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the server is
        process-wide and runs the calls of every caller
    */
    static disableServerOnDemand() [dom=PROCESS_CONTROL] {
        # the server is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("disable the TypeScript action process server on demand");
        TsaiProcessState::sm.lock();
        on_exit TsaiProcessState::sm.unlock();

        TsaiProcessState::on_demand = False;
    }

    #! Starts the server if it has not been started
    /** @return True if the server is running

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the server is
        process-wide and runs the calls of every caller
        @throw TS-SERVER-ERROR the program has ended and the server was used: it started on demand, or it ran then;
        the server is not started again (see @ref typescriptactioninterface_process_server); or the server starts on
        demand and is being shut down (see shutdownServer())
    */
    static bool checkServer() [dom=PROCESS_CONTROL] {
        # the server is process-wide (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("start the TypeScript action process server");
        return TsaiProcessState::checkServer();
    }

    #! Start the process server to run JavaScript code in dedicated processes
    /** The server sets no signal handlers: the host is responsible for the signals of the process (see
        @ref typescriptactioninterface_process_server)

        @return True if the server was started

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the server is
        process-wide and runs the calls of every caller
        @throw TS-SERVER-START-ERROR the process is ending: the server is not started, also if the program ends while
        this call waits for the start
        @throw TS-SERVER-ERROR the server is being shut down (see shutdownServer())
    */
    static bool startServer() [dom=PROCESS_CONTROL] {
        # the server is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("start the TypeScript action process server");
        if (TsaiProcessState::server) {
            return False;
        }
        TsaiProcessState::waitForServer(True);
        return True;
    }


    #! Shuts the server down if it's running
    /** Does nothing if the server is not running.  Afterwards the calls of the host's code run in the host's own
        process, unless the server starts on demand, which starts it again at the next call; the calls of a tenant
        (workspace) run in the tenant's program in the host's own process with or without the server.  The module shuts
        the server down itself when the program ends; a host that ends the process on a signal can call this method
        from its own signal handler first (see @ref typescriptactioninterface_process_server)

        The method returns when the server's processes have ended, also when another thread is shutting the server down
        (it waits for that shutdown then).  Meanwhile, as an observer of an event of the server can make calls, a call
        of the host's code that would start the server on demand, and startServer(), are refused with
        \c TS-SERVER-ERROR, and, in an explicit shutdown, the other calls of the host's code run in the host's own
        process (at the end of the program, they are refused when the server ran then; see checkServer()).  An
        observer of an event of the server must not call this method, as the shutdown waits for the observer to
        return

        @param signal ignored; earlier versions of the module set the method up as their signal handler

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the server is
        process-wide and runs the calls of every caller
    */
    static shutdownServer(*int signal) [dom=PROCESS_CONTROL] {
        # the server is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("shut down the TypeScript action process server");
        TsaiProcessState::shutdownServer(signal);
    }

    #! Sets the code that shutdownServer() calls in debug mode each time before it waits for the deletion of the server
    #! in another thread (for tests)
    /** The hook is called with the server lock held; it must not use the server

        @param hook the code to call, or @ref nothing to remove it

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static setTestServerShutdownWaitHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action process server");
        TsaiProcessState::test_shutdown_wait_hook = hook;
    }

    #! Sets the code that the module's exit hook calls in debug mode when it has released the callers that wait for a
    #! start of the server, before it shuts the server down (for tests)
    /** @param hook the code to call, or @ref nothing to remove it

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static setTestServerEndHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action process server");
        TsaiProcessState::test_end_hook = hook;
    }

    #! Sets the code that a start of the TypeScript action process server and its callers call in debug mode (for tests)
    /** @param hook the code to call, or @ref nothing to remove it; its argument is the place:
        - \c "begun": in the module's thread that starts the server, before it takes the lock of the server
        - \c "ended": in the same thread, when the callers have been told the result of the start
        - \c "woken": in the thread of a caller that has waited for the start, before it reads the result

        No lock of the start is held during the call

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code
    */
    static setTestServerStartHook(*code hook) [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("set the test hook of the TypeScript action process server");
        TsaiProcessState::test_start_hook = hook;
    }

    #! Returns the first registered JavaScriptProgramPool, if any
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the pools hold the
        catalogues that trusted code loaded for the whole process
    */
    static *JavaScriptProgramPool getFirstPool() [dom=PROCESS_CONTROL] {
        # the pools of the catalogues are process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("get the first program pool of the TypeScript action interface");
        return TypeScriptActionInterfacePriv::getFirstPool();
    }

    #! Sets the in-process server to start on demand
    /** @param pool optional specific pool to use; if not provided, uses the first registered pool
        @param max_size optional maximum number of programs in the pool; NOTHING = unlimited

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the in-process
        server is process-wide and runs the calls of every caller
    */
    static startInProcessServerOnDemand(*JavaScriptProgramPool pool, *int max_size) [dom=PROCESS_CONTROL] {
        # the in-process server is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("start the TypeScript action in-process server on demand");
        TsaiProcessState::sm.lock();
        on_exit TsaiProcessState::sm.unlock();

        TsaiProcessState::in_process_on_demand = True;
        TsaiProcessState::in_process_on_demand_pool = pool;
        TsaiProcessState::in_process_max_size = max_size;
    }

    #! Sets the in-process server directly
    /** Replaces any existing in-process server with the given pool instance.
        The caller is responsible for creating the pool with the desired max_size.

        @param ip the in-process pool to use as the server

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the in-process
        server is process-wide and runs the calls of every caller

        @par Example:
        @code{.py}
        JavaScriptInProcessPool ip(pool, 8);
        TypeScriptActionInterface::setInProcessServer(ip);
        @endcode
    */
    static setInProcessServer(JavaScriptInProcessPool ip) [dom=PROCESS_CONTROL] {
        # the in-process server is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("set the TypeScript action in-process server");
        TsaiProcessState::sm.lock();
        on_exit TsaiProcessState::sm.unlock();

        TsaiProcessState::in_process_server = ip;
    }

    #! Disables on-demand in-process server creation and clears any stored pool/max_size configuration
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the in-process
        server is process-wide and runs the calls of every caller
    */
    static disableInProcessServerOnDemand() [dom=PROCESS_CONTROL] {
        # the in-process server is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("disable the TypeScript action in-process server on demand");
        TsaiProcessState::sm.lock();
        on_exit TsaiProcessState::sm.unlock();

        TsaiProcessState::in_process_on_demand = False;
        remove TsaiProcessState::in_process_on_demand_pool;
        remove TsaiProcessState::in_process_max_size;
    }

    #! Returns the in-process pool if active, starting it on demand if configured
    /** Uses double-checked locking: first checks without the mutex for the fast path,
        then acquires the mutex and checks again to avoid races during lazy creation.

        @return the in-process pool, or NOTHING if not active and on-demand is not configured

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the in-process
        server is process-wide and runs the calls of every caller
    */
    static *JavaScriptInProcessPool checkInProcessServer() [dom=PROCESS_CONTROL] {
        # the in-process server is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("get the TypeScript action in-process server");
        return TsaiProcessState::checkInProcessServer();
    }


    #! Shuts the in-process server down if it's running
    /** Calls shutdown() on the pool (which wakes waiting threads and sets the shutdown flag)
        rather than deleting the pool immediately, since concurrent threads may still be
        executing against the pool via checkInProcessServer()->execCall().

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the in-process
        server is process-wide and runs the calls of every caller
    */
    static shutdownInProcessServer(*int signal) [dom=PROCESS_CONTROL] {
        # the in-process server is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("shut down the TypeScript action in-process server");
        TsaiProcessState::shutdownInProcessServer(signal);
    }

    static string getCamelCaseAppName(string lc) {
        *string name = appcasemap{lc};
        if (!exists name) {
            # the registered apps are listed only for trusted code (qoretechnologies/qore#6749)
            if (!SandboxManager::isProcessWideRegistrationAllowed()) {
                throw "APP-ERROR", sprintf("No lower-case app %y has been registered", lc);
            }
            throw "APP-ERROR", sprintf("No lower-case app %y has been registered; known strings: %y", lc,
                keys appcasemap);
        }
        return name;
    }

    #! Registers a call of an app's or action's function in the module's process-wide call map
    /** The module registers the calls of each app and action as it registers them.

        @param ignore_dup if True, an \c ASYNC-CALL-ERROR raised while registering the call is ignored
        @param call the call; its \c key is set to the key of the call
        @param ... the elements of the key of the call

        @return the key of the call

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the call map is
        process-wide, and its calls are made for every caller
    */
    static string registerAsyncCall(*bool ignore_dup, reference<hash<AsyncCallInfo>> call, ...)
            [dom=PROCESS_CONTROL] {
        # the call map is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register a call in the TypeScript action call map");
        return TsaiProcessState::registerAsyncCallArgs(ignore_dup, \call, argv);
    }

    #! Registers a call of an app's or action's function in the module's process-wide call map
    /** @param call the call; its \c key is set to the key of the call
        @param ... the elements of the key of the call

        @return the key of the call

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the call map is
        process-wide, and its calls are made for every caller
    */
    static string registerAsyncCall(reference<hash<AsyncCallInfo>> call, ...) [dom=PROCESS_CONTROL] {
        # the call map is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register a call in the TypeScript action call map");
        return TsaiProcessState::registerAsyncCallArgs(False, \call, argv);
    }

    #! Registers a call of an app's or action's function in the module's process-wide call map
    /** @param call the call; its \c key is set to the key of the call
        @param args the elements of the key of the call

        @return the key of the call

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the call map is
        process-wide, and its calls are made for every caller
    */
    static string registerAsyncCallArgs(reference<hash<AsyncCallInfo>> call, list<auto> args)
            [dom=PROCESS_CONTROL] {
        # the call map is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register a call in the TypeScript action call map");
        return TsaiProcessState::registerAsyncCallArgs(False, \call, args);
    }

    #! Returns a registered call of an app's or action's function from the module's process-wide call map
    /** @param key the key of the call

        @return the call

        @throw ASYNC-CALL-ERROR no call with the given key is registered
        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the call map is
        process-wide and holds the calls of the apps that trusted code registered; the module's own data providers
        make the calls for sandboxed code
    */
    static hash<AsyncCallInfo> getCall(string key) [dom=PROCESS_CONTROL] {
        # the call map is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("get a call from the TypeScript action call map");
        return TsaiProcessState::getCall(key);
    }

    static registerApp(JavaScriptObject app) [dom=PROCESS_CONTROL] {
        # the paths and locations of the app are the caller's input (issue #290)
        *hash<auto> app_data = TypeScriptActionInterface::checkCallerApp(app);
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register an app in the TypeScript action interface");
        TypeScriptActionInterface::registerAppObject(app, app_data);
    }

    #! The unchecked implementation of registerApp(), for the module's own code
    private:internal static registerAppUnchecked(JavaScriptObject app) {
        TypeScriptActionInterface::registerAppObject(app);
    }

    #! Registers an app given as a JavaScript object
    /** @param app the app
        @param checked_data the data of the app that checkCallerApp() has checked, if the calling code is restricted
    */
    private:internal static registerAppObject(JavaScriptObject app, *hash<auto> checked_data) {
        JavaScriptProgram pgm = app.getProgram();
        JavaScriptProgramPool pool;
        bool first;
        # the error of a custom app that is left out is logged once, by registerOrSkipApp()
        on_error if (!DynamicAppContextHelper::optional()) {
            TSAI::error("TypeScriptActionInterface: error registering app %y: %s", app.name,
                TSAI::getExceptionText($1));
        }
        try {
            hash<auto> pool_info = TsaiProcessState::Internal.poolGetPoolInfo(pgm);
            pool = pool_info.pool;
            first = pool_info.first;
        } catch (hash<ExceptionInfo> ex) {
            TypeScriptActionInterface::reportProducerRegistrationFailure(
                "app", app.name, NOTHING, ex);
            throw "APP-ERROR", sprintf("Error registering app %y: %s",
                app.name, ex.desc), ex.arg;
        }
        if (first || _pool_clone_mode) {
            hash<auto> app_data;
            try {
                # what was checked is registered: another conversion could give other values
                app_data = checked_data ?? app.toData();
            } catch (hash<ExceptionInfo> ex) {
                TypeScriptActionInterface::reportProducerRegistrationFailure(
                    "app", app.name, NOTHING, ex);
                rethrow;
            }
            TypeScriptActionInterface::checkDiscoveryInventoryContract(app_data, pool, first);
            TypeScriptActionInterface::registerAppUnchecked(app_data, pool);
        }
    }

    static registerExistingApp(JavaScriptObject app) [dom=PROCESS_CONTROL] {
        # the paths and locations of the app are the caller's input (issue #290)
        *hash<auto> app_data = TypeScriptActionInterface::checkCallerApp(app);
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register an existing app in the TypeScript action interface");
        TypeScriptActionInterface::registerExistingAppObject(app, app_data);
    }

    #! The unchecked implementation of registerExistingApp(), for the module's own code
    private:internal static registerExistingAppUnchecked(JavaScriptObject app) {
        TypeScriptActionInterface::registerExistingAppObject(app);
    }

    #! Registers an existing app given as a JavaScript object
    /** @param app the app
        @param checked_data the data of the app that checkCallerApp() has checked, if the calling code is restricted
    */
    private:internal static registerExistingAppObject(JavaScriptObject app, *hash<auto> checked_data) {
        JavaScriptProgram pgm = app.getProgram();
        JavaScriptProgramPool pool;
        bool first;
        # the error of an app that is left out is logged once, by registerOrSkipExistingApp()
        on_error if (!DynamicAppContextHelper::optional()) {
            TSAI::error("TypeScriptActionInterface: error registering existing app %y: %s", app.name,
                TSAI::getExceptionText($1));
        }
        try {
            hash<auto> pool_info = TsaiProcessState::Internal.poolGetPoolInfo(pgm);
            pool = pool_info.pool;
            first = pool_info.first;
        } catch (hash<ExceptionInfo> ex) {
            TypeScriptActionInterface::reportProducerRegistrationFailure(
                "app", app.name, NOTHING, ex);
            throw "APP-ERROR", sprintf("Error registering existing app %y: %s",
                app.name, ex.desc), ex.arg;
        }
        if (first || _pool_clone_mode) {
            hash<auto> app_data;
            try {
                # what was checked is registered: another conversion could give other values
                app_data = checked_data ?? app.toData();
            } catch (hash<ExceptionInfo> ex) {
                TypeScriptActionInterface::reportProducerRegistrationFailure(
                    "app", app.name, NOTHING, ex);
                rethrow;
            }
            TypeScriptActionInterface::checkDiscoveryInventoryContract(app_data, pool, first);
            TypeScriptActionInterface::registerExistingAppUnchecked(app_data, pool);
        }
    }

    static registerAction(JavaScriptObject action) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register an action in the TypeScript action interface");
        TypeScriptActionInterface::registerActionObject(action, True);
    }

    #! The unchecked implementation of registerAction(), for the code of the apps
    private:internal static registerActionUnchecked(JavaScriptObject action) {
        TypeScriptActionInterface::registerActionObject(action, False);
    }

    #! Registers an action given as a JavaScript object
    /** @param action the action
        @param host the action is registered by the host's own code, not by the code of an app or a script
    */
    private:internal static registerActionObject(JavaScriptObject action, bool host) {
        JavaScriptProgram pgm = action.getProgram();
        JavaScriptProgramPool pool;
        bool first;
        # the error of a custom app that is left out is logged once, by registerOrSkipApp()
        on_error if (!DynamicAppContextHelper::optional()) {
            TSAI::error("TypeScriptActionInterface: error registering app %y action %y: %s", action.app,
                action.action, TSAI::getExceptionText($1));
        }
        try {
            hash<auto> pool_info = TsaiProcessState::Internal.poolGetPoolInfo(pgm);
            pool = pool_info.pool;
            first = pool_info.first;
        } catch (hash<ExceptionInfo> ex) {
            TypeScriptActionInterface::reportProducerRegistrationFailure(
                "action", action.app, action.action, ex);
            throw "ACTION-ERROR", sprintf("Error registering app %y action %y: %s",
                action.app, action.action, ex.desc), ex.arg;
        }
        if (first || _pool_clone_mode) {
            hash<auto> action_data;
            try {
                action_data = action.toData();
            } catch (hash<ExceptionInfo> ex) {
                TypeScriptActionInterface::reportProducerRegistrationFailure(
                    "action", action.app, action.action, ex);
                rethrow;
            }
            TypeScriptActionInterface::registerActionUnchecked(action_data, pool, host);
            TSAI::debug("Registered TypeScript app %y action %y: %s", action.app, action.action);
        }
    }

    #! Refuses a file-system path given by the calling code if that code is restricted from the file system
    /** The code of this module runs with its own %Program's options, so a path that the calling code gives is refused
        before it is used if that code is restricted from the \c FILESYSTEM functional domain (for example with
        \c PO_NO_FILESYSTEM), also when a host-created object whose method calls this module was lent to that code
        (see @ref Qore::SandboxManager::isLentToRestricted() "SandboxManager::isLentToRestricted()" and
        @ref typescriptactioninterface_caller_paths)

        @param arg the name of the argument, for the error message
        @param path the path; any value that is set is checked, also an empty string

        @throw PERMISSION-DENIED the calling code is restricted from the \c FILESYSTEM functional domain
    */
    private:internal static checkCallerPath(string arg, auto path) {
        if (exists path && SandboxManager::isLentToRestricted(DOM_FILESYSTEM)) {
            throw "PERMISSION-DENIED", sprintf("the %y argument cannot be used: the calling code is restricted from the "
                "FILESYSTEM functional domain", arg);
        }
    }

    #! Refuses a location given by the calling code if that code is restricted from a functional domain of its handler
    /** As checkCallerPath(), with the functional domains that the handler of the location's scheme uses (see
        @ref FileLocationHandler::AbstractFileLocationHandler::getCallerDomains()
        "AbstractFileLocationHandler::getCallerDomains()"); the handler of \c conn locations gives the options of the
        location to another handler, which it does not know here, so they are refused, whatever they are, if the
        calling code is restricted from the file system or the network

        @param arg the name of the argument, for the error message
        @param location the location; no check is made if it is not set
        @param used_later if @ref True, the location is used after the call: a location whose scheme has no handler is
        refused, as one could be registered until then; if @ref False, it is refused when the location is used

        @throw LOCATION-ERROR, PARSE-ERROR the options of the location cannot be parsed or are not literal values
        @throw PERMISSION-DENIED the calling code is restricted from a functional domain of the location's handler, or
        the scheme has no handler and the location is used later
    */
    private:internal static checkCallerLocation(string arg, auto location, bool used_later = False) {
        if (!exists location || !SandboxManager::isLentToRestricted(DOM_FILESYSTEM | DOM_NETWORK)) {
            return;
        }
        string loc = location;
        # the scheme as FileLocationHandler reads it
        string scheme = (loc =~ x/^([A-Za-z0-9_][A-Za-z0-9_+.-]*):\/\//)[0] ?? "file";
        AbstractFileLocationHandler handler;
        try {
            handler = FileLocationHandler::getHandler(scheme);
        } catch (hash<ExceptionInfo> ex) {
            if (ex.err != "SCHEME-ERROR") {
                rethrow;
            }
            if (used_later) {
                throw "PERMISSION-DENIED", sprintf("the %y argument cannot be used: the scheme of the location has no "
                    "handler, and the calling code is restricted from the FILESYSTEM or NETWORK functional domain",
                    arg);
            }
            # refused when the location is used
            return;
        }
        # the options at the end of the location, as FileLocationHandler takes them
        *hash<auto> opts = get_location_options(loc);
        int dom = handler.getCallerDomains(scheme, opts);
        # the domains of a conn location are only those of the options that name a file or a proxy; the caller is
        # restricted from the file system or the network here
        if ((dom && SandboxManager::isLentToRestricted(dom))
            || (opts && (scheme == "conn" || scheme == "connection"))) {
            throw "PERMISSION-DENIED", sprintf("the %y argument cannot be used: the calling code is restricted from a "
                "functional domain of the handler of %y locations", arg, scheme);
        }
    }

    #! Refuses the paths and locations of an app definition given by the calling code if that code is restricted
    /** The directory of a dynamic app (\c info.path, which deregisterDynamicApp() removes) and the locations of its
        schemas (\c openapi, \c swagger and those of \c openapi_schema_map and \c swagger_schema_map), which the
        module reads when the app is initialized, also for other callers

        @throw APP-ERROR see checkAppValues()
        @throw LOCATION-ERROR, PARSE-ERROR the options of a location cannot be parsed or are not literal values
        @throw PERMISSION-DENIED the calling code is restricted from the \c FILESYSTEM functional domain or from a
        functional domain of a location's handler, or the scheme of a location has no handler
    */
    private:internal static checkCallerAppPaths(hash<auto> app) {
        if (!SandboxManager::isLentToRestricted(DOM_FILESYSTEM | DOM_NETWORK)) {
            return;
        }
        TypeScriptActionInterface::checkAppValues(app);
        TypeScriptActionInterface::checkCallerPath("info.path", app.info.path);
        foreach string key in ("openapi", "swagger") {
            TypeScriptActionInterface::checkCallerLocation(key, app{key}, True);
        }
        foreach string key in ("openapi_schema_map", "swagger_schema_map") {
            *hash<auto> schema_map = app{key};
            if (!schema_map) {
                continue;
            }
            foreach hash<auto> i in (schema_map.pairIterator()) {
                foreach string k in ("openapi", "swagger") {
                    TypeScriptActionInterface::checkCallerLocation(sprintf("%s.%s.%s", key, i.key, k), i.value{k},
                        True);
                }
            }
        }
    }

    #! Checks an app given as a JavaScript object if the calling code is restricted
    /** @param app the app

        @return the data of the app that was checked, which must be what is registered, as the values of the object can
        change; @ref nothing if the calling code is not restricted from the file system or the network

        @throw APP-ERROR see checkAppValues()
        @throw LOCATION-ERROR, PARSE-ERROR, PERMISSION-DENIED see checkCallerAppPaths()
    */
    private:internal static *hash<auto> checkCallerApp(JavaScriptObject app) {
        if (!SandboxManager::isLentToRestricted(DOM_FILESYSTEM | DOM_NETWORK)) {
            return;
        }
        hash<auto> app_data = app.toData();
        TypeScriptActionInterface::checkCallerAppPaths(app_data);
        return app_data;
    }

    #! Checks that the values of an app definition that hold paths and locations are hashes
    /** \c info, \c openapi_schema_map and \c swagger_schema_map, if they are given, and each entry of the maps, for
        every caller: the module reads their members when the app is initialized or deregistered, and the members of an
        object could change until then

        @param app the app definition

        @throw APP-ERROR one of the values is not a hash
    */
    private:internal static checkAppValues(hash<auto> app) {
        foreach string key in ("info", "openapi_schema_map", "swagger_schema_map") {
            auto v = app{key};
            if (!exists v || v === NULL) {
                continue;
            }
            if (v.typeCode() != NT_HASH) {
                throw "APP-ERROR", sprintf("App %y: \"%s\" must be a hash; got type %y", app.name, key, v.type());
            }
            if (key == "info") {
                continue;
            }
            foreach hash<auto> i in (v.pairIterator()) {
                if (i.value.typeCode() != NT_HASH) {
                    throw "APP-ERROR", sprintf("App %y: entry %y of \"%s\" must be a hash; got type %y", app.name,
                        i.key, key, i.value.type());
                }
            }
        }
    }

    #! Checks that a dynamic app's name can be used as the name of its directory
    /** A dynamic app's files are stored in a directory named after the app below the custom apps directory, so the
        name must be a single path component.  It must also form a valid URL scheme after the \c tsrest- prefix.
        The characters common to the action catalogue and URL schemes are ASCII letters, digits and hyphens.

        @param name the app name to check

        @throw APP-ERROR the name is not a valid dynamic app name
    */
    static checkDynamicAppName(string name) {
        if (name =~ / /) {
            throw "APP-ERROR", sprintf("App name %y is invalid; it contains one or more spaces and must be "
                "a single path component valid in the tsrest- URL scheme", name);
        }
        if (name !~ /\A[A-Za-z0-9-]+\z/) {
            throw "APP-ERROR", sprintf("App name %y is invalid for the tsrest- URL scheme and catalogue; "
                "use a single path component containing only ASCII letters, digits and hyphens", name);
        }
    }

    static registerApp(hash<auto> app, JavaScriptProgramPool pool) [dom=PROCESS_CONTROL] {
        # the paths and locations of the app are the caller's input (issue #290)
        TypeScriptActionInterface::checkCallerAppPaths(app);
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register an app in the TypeScript action interface");
        TypeScriptActionInterface::registerAppUnchecked(app, pool);
    }

    #! The unchecked implementation of registerApp(), for the module's own code
    private:internal static registerAppUnchecked(hash<auto> app, JavaScriptProgramPool pool) {
        if (app.name.typeCode() != NT_STRING || !app.name.val()) {
            throw "APP-ERROR", sprintf(
                "App name %y is invalid; must be a non-empty string", app.name);
        }
        string appname = app.name.lwr();

        if (_pool_clone_mode) {
            TypeScriptActionInterface::normalizeProviderSchemaVersion(\app,
                "app", app.name);
        }

        if (!_pool_clone_mode) {
            if (DynamicAppContextHelper::optional()) {
                DynamicAppContextHelper::setName(app.name);
            }
            TypeScriptActionInterface::rememberDiscoveryIdentity(app.name);
            bool has_complete_inventory_batch
                = TypeScriptActionInterface::consumeDiscoveryInventoryBatch(
                    app.name);
            # in a dynamic registration, which is undone if it fails, the failure is retained only if the
            # registration succeeds (qore#8389)
            on_error TypeScriptActionInterface::reportRegistrationFailure(
                "app", app.name, NOTHING, $1);
            TypeScriptActionInterface::checkDynamicAppName(app.name);
            TypeScriptActionInterface::checkAppValues(app);
            *hash<auto> dynamic_info = DynamicAppContextHelper::get(app.name);
            if (dynamic_info && DynamicAppContextHelper::replacing()) {
                # The JavaScript caller has already published the complete
                # replacement batch. Preserve it while removing the old
                # runtime registration so an early replacement failure cannot
                # erase later expected action identities.
                # The directory of the previous version is kept: if the registration of the replacement fails,
                # the previous version is registered again from it (qore#8389)
                if (*hash<auto> prev = TypeScriptActionInterface::deregisterDynamicAppIntern(
                        app.name, has_complete_inventory_batch, True)) {
                    DynamicAppContextHelper::addReplaced(app.name, prev.path);
                }
                TypeScriptActionInterface::rememberDiscoveryIdentity(app.name);
            }
            if (exists appcasemap{appname}) {
                if (CompletingPendingAppHelper::get()) {
                    # completing an app registered pending from the index: fall through
                    # to register the full app; the pending scheme/catalogue already
                    # exist and are skipped below
                } else if (IgnoreDuplicateAppHelper::get()) {
                    return;
                } else {
                    throw "APP-ERROR", sprintf("App %y has already been registered and is pending "
                        "initialization", app.name);
                }
            }
            if (initmap{app.name}) {
                if (IgnoreDuplicateAppHelper::get()) {
                    return;
                }
                throw "APP-ERROR", sprintf("App %y has already been registered", app.name);
            }
            if (dynamic_info) {
                app += dynamic_info;
                DynamicAppContextHelper::addApp(app.name);
                TSAI::info("Registering dynamic app with info: %y", TypeScriptProxy::valueNames(dynamic_info));
            } else if (DynamicAppContextHelper::optional()) {
                # a custom app that is left out if its registration fails: it is recorded only here, as an app that
                # is refused above as a duplicate, or here as the app of another module, must not be removed
                if (inlist(app.name, DataProviderActionCatalog::getAppNamesNoInit())) {
                    throw "APP-ERROR", sprintf("App %y has already been registered by another module", app.name);
                }
                DynamicAppContextHelper::addApp(app.name);
            }
            TypeScriptActionInterface::normalizeProviderSchemaVersion(\app,
                "app", app.name);
        }

        if (_pool_clone_mode) {
            # In clone mode, extract all app-level closures via the shared tryGetAsyncAttribute path.
            # Also extract REST modifier closures that are normally registered in prepareAppConnection.
            captureAppClosures(app, pool);
            return;
        }

        hash<AsyncCallInfo> get_table_list;
        hash<AsyncCallInfo> begin_transaction;
        hash<AsyncCallInfo> commit;
        hash<AsyncCallInfo> rollback;
        hash<AsyncCallInfo> get_record_type;
        hash<AsyncCallInfo> search_records;
        hash<AsyncCallInfo> create_records;
        hash<AsyncCallInfo> update_records;
        hash<AsyncCallInfo> upsert_records;
        hash<AsyncCallInfo> delete_records;

        hash<auto> expressions;
        hash<auto> search_options;
        hash<auto> create_options;
        hash<auto> upsert_options;

        *date call_timeout = TypeScriptActionInterface::getCallTimeoutFor(remove app.io_timeout_secs,
            sprintf("app %y", app.name));
        if (app.get_table_list) {
            get_table_list = tryGetAsyncAttribute(\app, "get_table_list", "get table list", pool, call_timeout,
                app.name);
        }
        code check_record_based = sub () {
            if (!get_table_list) {
                throw "APP-ERROR", sprintf("App %y cannot define 'begin_transaction' without also defining "
                    "'get_table_list'", app.name);
            }
        };
# transaction management is disabled until we have a concrete use case
# and solve transaction persistence / thread-resource issues
%ifdef TransactionManagement
        if (app.begin_transaction) {
            check_record_based();
            begin_transaction = tryGetAsyncAttribute(\app, "begin_transaction", "begin transaction", pool, call_timeout,
                app.name);
        }
        if (app.commit) {
            check_record_based();
            commit = tryGetAsyncAttribute(\app, "commit", "commit transaction", pool, call_timeout,
                app.name);
        } else if (app.begin_transaction) {
            throw "APP-ERROR", sprintf("App %y cannot define 'begin_transaction' without also defining 'commit'",
                app.name);
        }
        if (app.rollback) {
            check_record_based();
            rollback = tryGetAsyncAttribute(\app, "rollback", "rollback transaction", pool, call_timeout,
                app.name);
        } else if (app.commit) {
            throw "APP-ERROR", sprintf("App %y cannot define 'commit' without also defining 'rollback'",
                app.name);
        }
%else
        app -= ("begin_transaction", "commit", "rollback");
%endif
        if (app.get_record_type) {
            check_record_based();
            get_record_type = tryGetAsyncAttribute(\app, "get_record_type", "get record type", pool, call_timeout,
                app.name);
        } else if (get_table_list) {
            throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y is missing its \"get_record_type\" attribute, but this "
                "attribute is required for apps supporting tables", app.name);
        }

        if (app.expressions) {
            check_record_based();
            expressions = remove app.expressions;
        }

        if (app.search_records) {
            check_record_based();
            search_records = tryGetAsyncAttribute(\app, "search_records", "search records", pool, call_timeout,
                app.name);
        }

        if (app.create_records) {
            check_record_based();
            create_records = tryGetAsyncAttribute(\app, "create_records", "create records", pool, call_timeout,
                app.name);

            if (app.create_options) {
                create_options = remove app.create_options;
            }
        } else if (app.create_options) {
            throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y cannot define \"get_create_options\" without also "
                "defining 'create_records()'", app.name);
        }

        if (app.update_records) {
            check_record_based();
            update_records = tryGetAsyncAttribute(\app, "update_records", "update records", pool, call_timeout,
                app.name);
        }

        if (app.upsert_records) {
            check_record_based();
            upsert_records = tryGetAsyncAttribute(\app, "upsert_records", "upsert records", pool, call_timeout,
                app.name);

            if (app.upsert_options) {
                upsert_options = remove app.upsert_options;
            }
        } else if (app.upsert_options) {
            throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y cannot define \"upsert_options\" without also "
                "defining 'upsert_records()'", app.name);
        }

        if (app.delete_records) {
            check_record_based();
            delete_records = tryGetAsyncAttribute(\app, "delete_records", "delete records", pool, call_timeout,
                app.name);
        }

        if (app.search_options) {
            if (!expressions) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y cannot define \"search_options\" when it "
                    "uses generic search functionality (missing 'expressions')", app.name);
            }
            if (!search_records && !update_records && !delete_records) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y cannot define \"search_options\" without also "
                    "defining at least one of 'search_records()', 'update_records()', or 'delete_records()'",
                    app.name);
            }
            search_options = remove app.search_options;
        }
        *code<auto()> schema_metadata = remove app.schema_metadata;
        # the pool is set with the app's registration, after the checks above: an app that is refused (for
        # example as a duplicate) does not change the pool of the app that is registered, and a replacement,
        # which deregisters the previous version above, keeps the pool (qore#8389)
        hash<AppInfo> info = <AppInfo>{
            "app": app,
            "schema_metadata": schema_metadata,
            "cwd": TypeScriptActionInterface::getRegistrationDir(),

            "get_table_list": get_table_list,
            "begin_transaction": begin_transaction,
            "commit": commit,
            "rollback": rollback,
            "get_record_type": get_record_type,
            "search_records": search_records,
            "create_records": create_records,
            "update_records": update_records,
            "upsert_records": upsert_records,
            "delete_records": delete_records,

            "expressions": expressions,
            "search_options": search_options,
            "create_options": create_options,
            "upsert_options": upsert_options,

            "pool": pool,
        };
        {
            AppChangeHelper ach(app.name);
            # the app that a start loads can have been removed meanwhile
            TypeScriptActionInterface::checkCurrentStart(app.name);
            TsaiProcessState::app_pools{app.name} = pool;
            # the first use of an app that is known from the index is no new registration of it
            if (CompletingPendingAppHelper::get()) {
                TenantAppStatuses::note(app.name);
            } else {
                TenantAppStatuses::register(app.name);
            }
            appmap{app.name} = info;
            appcasemap{appname} = app.name;
        }

        # When completing an app registered pending from the index, the pending
        # connection scheme + catalogue entry are already in place (pointing at the
        # same initApp() closure), so do not re-register them.
        if (!CompletingPendingAppHelper::get()) {
            if (app.rest) {
                TypeScriptActionInterface::registerPendingAppScheme(app.name);
            }
            TypeScriptActionInterface::registerPendingCatalogueApp(app.name);
        }
        TSAI::info("Registered TypeScript app %y -> %y", app.name, app.info);
        TSAI::debug("Registered TypeScript app %y", app.name);
    }

    static registerExistingApp(hash<auto> app, JavaScriptProgramPool pool) [dom=PROCESS_CONTROL] {
        # the paths and locations of the app are the caller's input (issue #290)
        TypeScriptActionInterface::checkCallerAppPaths(app);
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register an existing app in the TypeScript action interface");
        TypeScriptActionInterface::registerExistingAppUnchecked(app, pool);
    }

    #! The unchecked implementation of registerExistingApp(), for the module's own code
    private:internal static registerExistingAppUnchecked(hash<auto> app, JavaScriptProgramPool pool) {
        if (app.name.typeCode() != NT_STRING || !app.name.val()) {
            throw "APP-ERROR", sprintf("App name %y is invalid; must be a non-empty string", app.name);
        }
        if (_pool_clone_mode) {
            TypeScriptActionInterface::normalizeProviderSchemaVersion(\app,
                "existing app", app.name);
            # In clone mode, existing apps have no JS closures to capture; skip
            return;
        }
        if (DynamicAppContextHelper::optional()) {
            DynamicAppContextHelper::setName(app.name);
        }
        TypeScriptActionInterface::rememberDiscoveryIdentity(app.name);
        TypeScriptActionInterface::consumeDiscoveryInventoryBatch(app.name);
        on_error DataProviderActionCatalog::reportInitializationFailure(
            "app", app.name, NOTHING, $1,
            TypeScriptActionInterface::getModulePath());
        TypeScriptActionInterface::checkAppValues(app);
        TypeScriptActionInterface::normalizeProviderSchemaVersion(\app,
            "existing app", app.name);
        if (app."module".typeCode() != NT_STRING || !app."module".val()) {
            throw "APP-ERROR", sprintf("App module %y is invalid; must be a non-empty string", app."module");
        }
        string appname = app.name.lwr();
        if (exists appcasemap{appname}) {
            if (IgnoreDuplicateAppHelper::get()) {
                return;
            }
            throw "APP-ERROR", sprintf("App %y has already been registered and is pending initialization", app.name);
        }
        if (initmap{app.name}) {
            if (IgnoreDuplicateAppHelper::get()) {
                return;
            }
            throw "APP-ERROR", sprintf("App %y has already been registered", app.name);
        }

        if (DynamicAppContextHelper::optional()) {
            # recorded only here, as the app that has the name of one that is refused above must not be changed
            DynamicAppContextHelper::addApp(app.name);
        }

        # ModuleManager treats names containing a dot or a path separator as paths. Leave feature names
        # on the normal module search path and keep the original name for the provider.
        string dir = TypeScriptActionInterface::getRegistrationDir();
        string mod = app."module";
        if (!absolute_path(mod) && mod =~ /[.\/\\]/) {
            mod = dir + DirSep + mod;
        }
        load_module(mod);

        hash<AppInfo> info = <AppInfo>{
            "app": app,
            "cwd": dir,
            "pool": pool,
        };

        appcasemap{appname} = app.name;

        # must register the app immediately
        appmap{app.name} = info;
        TypeScriptActionInterface::initAppUnchecked(app.name);
        TSAI::debug("Registered existing app %y", app.name);
    }

    #! Initializes an action of an app
    /** @return True if the action was initialized here

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the action is
        registered in the process-wide registries; the module initializes it on demand for every caller
    */
    static bool initAppAction(string app, string action) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("initialize an action of the TypeScript action interface");
        return TypeScriptActionInterface::initAppActionUnchecked(app, action);
    }

    #! The unchecked implementation of initAppAction(), for the module's own code
    /** @param app the app
        @param action the action
        @param from_catalogue the catalogue makes the call, which has the action: any other caller does not see an
        action that a thread is still giving to the catalogue
    */
    private:internal static bool initAppActionUnchecked(string app, string action, *bool from_catalogue) {
        CatalogueRegistrationHelper crh();
        TypeScriptActionInterface::initAppUnchecked(app);
        app = appcasemap{app} ?? app;
        TypeScriptActionInterface::checkAppSchemaError(app, from_catalogue);
        if (!from_catalogue && exists actionmap{app}{action}.owner) {
            return False;
        }
        return actionmap{app}{action} && call_function(init_action_registration, app, action);
    }

    #! Registers a pending action; run only through @ref init_action_registration
    /** The arguments name an action that the host's catalogue declared; an action is registered for every caller of the
        process, whoever uses it first
    */
    private:internal static bool initActionRegistration(string app, string action) {
        if (*hash<ActionInfo> info = TypeScriptActionInterface::takeAction(app, action, True)) {
            on_error defer_thread_cancel(\TypeScriptActionInterface::restoreWaitingAction(), app, action, info);
            try {
                TypeScriptActionInterface::registerActionIntern(info, True);
            } catch (hash<ExceptionInfo> ex) {
                if (ex.err != ActionOvertakenError) {
                    rethrow;
                }
                # the app was removed: the action is unknown, unless a newer version has registered its own.  A removal
                # that still runs can be refused: then the action waits again
                defer_thread_cancel(\TypeScriptActionInterface::restoreWaitingAction(), app, action, info);
                return False;
            }
            defer_thread_cancel(\TypeScriptActionInterface::removeEmptyActionMap(), app);
            return True;
        }
        return False;
    }

    #! Initializes an app
    /** @param app the app
        @param do_actions also initialize the app's actions, also if the app is initialized already: they are complete
        when the call returns, and the error of an action that cannot be registered is raised.  Ignored in a call that
        the initialization of the app itself makes on its thread
        @param dynamic_path the directory of a dynamic app to load if the app is not registered

        @return True if the app was initialized here

        @throw APP-START-OVERTAKEN the app was removed while it was initialized, and can be registered again as a
        newer version: the call registered nothing
        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the app is
        registered in the process-wide registries; the module initializes an app on demand for every caller
        @throw PERMISSION-DENIED \a dynamic_path is given and the calling code, or the code that a host-created object
        whose method calls this method was lent to, is restricted from the \c FILESYSTEM functional domain (see
        @ref typescriptactioninterface_caller_paths)
    */
    static bool initApp(string app, *bool do_actions, *string dynamic_path) [dom=PROCESS_CONTROL] {
        # the directory is the caller's input, also for the code that a host-created object was lent to: refused
        # before anything is read or written if that code is restricted (issue #290)
        TypeScriptActionInterface::checkCallerPath("dynamic_path", dynamic_path);
        # process-wide (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("initialize an app of the TypeScript action interface");
        return TypeScriptActionInterface::initAppUnchecked(app, do_actions, dynamic_path);
    }

    #! The unchecked implementation of initApp(), for the module's own code
    /** The registration of the app is the module's own, also when it runs for a sandboxed caller that uses the app
        first (see CatalogueRegistrationHelper)

        @param app the app
        @param do_actions the app's actions are also initialized
        @param dynamic_path the directory of a dynamic app
        @param scheme_lookup the call serves the lookup of the app's connection scheme: it is not known whether the
        host's code or restricted code made the lookup (see initScheme())
    */
    private:internal static bool initAppUnchecked(string app, *bool do_actions, *string dynamic_path,
            *bool scheme_lookup) {
        CatalogueRegistrationHelper crh();
        # the error of an initialization that fails for a sandboxed caller, as when its sandbox refuses the files of
        # the app, can name the host's paths: the caller gets the error code only (qoretechnologies/qore#7185)
        on_error if ($1.err != "APP-START-ERROR" && !SandboxManager::isProcessWideRegistrationAllowed()) {
            rethrow $1.err, sprintf("app %y could not be initialized for the calling code", app);
        }
        if (exists (*string rn = appcasemap{app})) {
            app = rn;
        }
        # the host's own start of the app; checked here, as restricted code can be an outer caller
        bool host_start = !scheme_lookup && SandboxManager::isProcessWideRegistrationAllowed()
            && !SandboxManager::isCallerRestricted(DOM_UNCONTROLLED_API | DOM_EMBEDDED_LOGIC | DOM_PROCESS_CONTROL
                | DOM_FILESYSTEM);
        # Serialize per-app initialization with an in-progress marker instead of holding a global
        # lock across app registration.  initAppIntern() and the registration code it drives lazily
        # load modules (REST schema validators via RestSchemaLoader, the app's own module via the
        # provider index, the generic-api-call builder, ...).  If we held any process-global lock (S)
        # across those loads, a concurrent cold module load - which holds libqore's module-load lock
        # while running the loaded module's initializer, and can call back into initApp() (e.g. a
        # module registering an app child data provider) needing S - would form an "S -> module-load
        # lock" vs. "module-load lock -> S" ABBA deadlock.  (This deadlock used to be masked by the
        # process-global AOT module-load lock, which is now inert.)
        #
        # The fix: claim initialization of this specific app under a short-held leaf lock, then run
        # the registration (including all module loads) with NO global lock held.  Concurrent
        # initialization of the SAME app waits on the marker; concurrent initialization of DIFFERENT
        # apps proceeds in parallel (each shared static map mutation is individually atomic under the
        # variable's own runtime lock).  A re-entrant initApp() on the same thread (from a module
        # initializer running under this app's own registration) short-circuits via the marker's TID.
        # The marker is set only when what clears it is set up, and nothing but the marker's own thread clears it.  The
        # end of the start does what other threads wait for first, with no call of the module's code between
        bool claimed = False;
        bool initialized;
        int tid = gettid();
        # the start is one of the app that is registered now
        int removals;
        # the usual case: the app has started, and no thread starts, changes or removes it
        bool started;
        {
            app_init_lock.lock();
            on_exit app_init_lock.unlock();
            started = initmap{app} && !app_init_inprogress{app} && !app_removals{app} && !app_changes{app}
                && !exists app_start_failures{app};
        }
        if (!started) {
            *hash<ExceptionInfo> failure;
            # it ends with this call
            AppMarkOwner owner();
            code finish = sub () {
                bool failed;
                bool log_reason;
                bool start_again;
                # an app that another module registers in the catalogue
                bool other_module;
                on_exit if (claimed) {
                    TypeScriptActionInterface::removeLateApp(app);
                }
                # the app can be started again
                on_exit if (failed) {
                    app_init_lock.lock();
                    on_exit app_init_lock.unlock();
                    if (app_removals{app} == tid) {
                        remove app_removals{app};
                        remove app_mark_owners.removal{app};
                    }
                    app_init_cond.broadcast();
                }
                {
                    bool locked = True;
                    app_init_lock.lock();
                    on_exit if (locked) {
                        app_init_lock.unlock();
                    }
                    if (!claimed) {
                        # nothing to end yet; see below
                        locked = False;
                        app_init_lock.unlock();
                        return;
                    }
                    if (app_init_inprogress{app} == tid) {
                        remove app_init_inprogress{app};
                        remove app_mark_owners.start{app};
                    }
                    app_init_cond.broadcast();
                    bool overtaken = removals != (app_removal_counts{app} ?? 0);
                    *hash<AppInfo> info = app_loads{app}.info ?? appmap{app};
                    # @ref appmap has the apps that this module registered and that have not started: an app that
                    # started leaves it, and one that is removed, too.  So a failure without an entry is not one of an
                    # app of this module
                    if (failure && (overtaken || !info)) {
                        # no app of this module has the name, which any caller can choose, or the app was removed during
                        # its start: nothing is kept or started for it, and an app of other code with the name stays.
                        # The app that is registered now can be a newer version, which this result does not concern
                        failure = NOTHING;
                    }
                    other_module = info.app."module".val();
                    if (failure) {
                        string reason = failure.err + ": " + failure.desc;
                        # the module's own new start gives a reason that is in the log already only once
                        log_reason = (host_start && app_retry_current != app) || app_logged_failures{app} != reason;
                        app_logged_failures{app} = reason;
                        # the restrictions of a caller that is not the host can be the cause: the module's own start
                        # tells
                        start_again = host_start || !exists app_start_failures{app};
                        if (host_start) {
                            # the refusal is in force before the catalogue forgets the app
                            app_start_failures{app} = reason;
                            failed = True;
                            app_mark_owners.removal{app} := owner;
                            app_removals{app} = tid;
                        }
                    } else if (!overtaken && (initmap{app} || app_registered{app})) {
                        remove app_start_failures{app};
                        remove app_retry_times{app};
                        remove app_logged_failures{app};
                        # the module's own thread ends if no other app is left
                        app_retry_cond.broadcast();
                    }
                    locked = False;
                    app_init_lock.unlock();
                }
                if (start_again) {
                    TypeScriptActionInterface::requestAppStart(app, failed ? app_retry_delay : 0s);
                }
                if (app_loads{app}) {
                    TypeScriptActionInterface::restorePendingApp(app);
                }
                # the error of an app that is left out is logged once, by the function that leaves it out
                if (log_reason && !DynamicAppContextHelper::optional()) {
                    TSAI::error("app %y could not be started: %s", app, TSAI::getErrorLine(failure));
                }
                if (failed) {
                    TypeScriptActionInterface::removeFailedApp(app, removals, failure, other_module);
                }
            };
            # on both normal return and exception unwind (exception-safe).  A cancellation of the thread that ended the
            # registration is still pending here: it is deferred, or it would end this at the lock, and every later user
            # of the app would wait for the marker for good
            on_exit if (claimed) {
                defer_thread_cancel(finish);
            }
            TypeScriptActionInterface::dropEndedMarks(app);
            # the end of the start is run once before the marker is set, with nothing to do: an error that it raises for
            # this caller is raised here, where no other thread waits for this one.  Also if the app has started: it can
            # be removed and registered again before this call has the lock, and is started here then
            code room = sub () {
                defer_thread_cancel(finish);
            };
            room();
            {
                bool locked = True;
                app_init_lock.lock();
                on_exit if (locked) {
                    app_init_lock.unlock();
                }
                while (True) {
                    # a call that sets a mark can end while this one waits
                    TypeScriptActionInterface::dropEndedMarksLocked(app);
                    *int starter = app_init_inprogress{app};
                    if (starter && starter == tid) {
                        # re-entrant initApp() on this thread: the app is already being initialized
                        # by us (nested module init callback) -> nothing to do
                        return False;
                    }
                    if (!host_start && exists app_start_failures{app}) {
                        # refused at once, also while the app is started again: the caller gets no reason, and does not
                        # wait for the start, which can need a lock that the caller holds
                        throw "APP-START-ERROR", sprintf("app %y could not be started", app);
                    }
                    if (app_changes{app} == tid) {
                        # a listener of the catalogue asks for the app while this thread removes it: checked before each
                        # wait, as the start or the removal of another thread waits for the end of this one
                        return False;
                    }
                    if ((starter || app_removals{app} || app_changes{app})
                        && app_retry_current == app && app_retry_tid == tid) {
                        # the module's own thread can have the lock of the connection schemes, which the other thread
                        # needs: it leaves the app to that thread, whose failure requests the next start
                        throw "APP-START-ERROR", sprintf("app %y is in use by another thread", app);
                    }
                    if (starter) {
                        # another thread is initializing this app; wait for it to finish, then re-check
                        app_init_cond.wait(app_init_lock);
                        continue;
                    }
                    if (*int remover = app_removals{app} ?? app_changes{app}) {
                        if (remover == tid) {
                            return False;
                        }
                        # another thread takes the app out of the catalogue after a failed start, or removes the app;
                        # the removal must not meet a new start
                        app_init_cond.wait(app_init_lock);
                        continue;
                    }
                    if (initmap{app}) {
                        # already fully initialized
                        break;
                    }
                    # claim initialization of this app
                    removals = app_removal_counts{app} ?? 0;
                    claimed = True;
                    app_mark_owners.start{app} := owner;
                    app_init_inprogress{app} = tid;
                    break;
                }
                locked = False;
                app_init_lock.unlock();
            }
            if (claimed) {
                # run registration with NO global lock held
                AppStartHelper ash(app, removals);
                if (app_loads{app}) {
                    # the load of an earlier start left this to the next one
                    TypeScriptActionInterface::restorePendingApp(app);
                }
                on_error failure = TypeScriptActionInterface::getStartFailure(app, $1);
                if (dynamic_path && !appmap{app}) {
                    # the directory is the caller's: its code is loaded with the caller's rights, not as the module's
                    # own code
                    TypeScriptActionInterface::loadDynamicApp(app, dynamic_path);
                }
                initialized = call_function(init_app_registration, app, do_actions);
            }
        }
        if (!claimed) {
            if (do_actions) {
                # the call that initialized the app may still be registering its actions, or have left some
                TypeScriptActionInterface::checkAppActionsUnchecked(app);
                # an action that the other call could not register is an error for this call, too
                hash<string, bool> registered = map {$1.action: True},
                    DataProviderActionCatalog::getActionsNoInit(app);
                foreach hash<DataProviderInitializationFailureInfo> i in
                        (DataProviderActionCatalog::getInitializationFailures((app,))) {
                    if (i.action && !registered{i.action}) {
                        # the record can be made for restricted code, and has no reason then
                        *hash<string, string> error = TypeScriptActionInterfacePriv::getGenericActionError();
                        if (error && i.action == AbstractDataProvider::GenericApiCallActionName) {
                            throw error.err, error.desc;
                        }
                        throw i.error, i.description, i.argument;
                    }
                }
            }
            return False;
        }
        # the actions are registered after the marker is cleared: their registration can wait for the thread that
        # initializes the app in the catalogue, and that thread waits for the marker
        if (initialized && do_actions) {
            TypeScriptActionInterface::checkAppActionsUnchecked(app);
        }
        return initialized;
    }

    #! Registers an app; run only through @ref init_app_registration
    /** The caller passes only the name of an app that is registered for initialization: nothing of the caller selects a
        file or an address
    */
    private:internal static bool initAppRegistration(string app, *bool do_actions) {
        return TypeScriptActionInterface::initAppIntern(app, do_actions);
    }

    #! Ends the removal of a failed app from the catalogue: the app can be started again
    private:internal static endAppRemoval(string app) {
        {
            app_init_lock.lock();
            on_exit app_init_lock.unlock();
            if (app_removals{app} == gettid()) {
                remove app_removals{app};
                remove app_mark_owners.removal{app};
            }
            app_init_cond.broadcast();
        }
        TypeScriptActionInterface::removeLateApp(app);
    }

    #! Takes a failed app out of the catalogue if its removal was left to a later time, and nothing delays it any more
    /** Called when anything ends that can delay it: a call that gives an action to the catalogue, a start and a
        removal.  The last one of them does it: the thread that takes the entry of @ref app_late_removals, in the same
        section that checks everything and sets the mark in @ref app_removals.

        The catalogue is called without the lock.  The mark protects the time until then: no thread starts the app,
        gives an action of it to the catalogue, or begins another removal like this one.  Only a removal by the host
        can come between, and removeFailedApp() looks for it again when no other thread can change the app any more
    */
    private:internal static removeLateApp(string app) {
        *hash<auto> late;
        bool marked;
        # it ends with this call
        AppMarkOwner owner();
        on_exit if (marked) {
            TypeScriptActionInterface::endAppRemoval(app);
        }
        TypeScriptActionInterface::dropEndedMarks(app);
        {
            app_init_lock.lock();
            on_exit app_init_lock.unlock();
            if (!app_late_removals{app} || app_init_inprogress{app} || app_removals{app}
                || (map 1, actionmap{app}.iterator(), exists $1.owner)) {
                return;
            }
            late = remove app_late_removals{app};
            # the removal belongs to the start that failed: an app that a later start registered stays, and one that
            # was registered with the name since then, too
            if (late.removals != (app_removal_counts{app} ?? 0) || TypeScriptActionInterface::hasStarted(app)) {
                return;
            }
            marked = True;
            app_mark_owners.removal{app} := owner;
            app_removals{app} = gettid();
        }
        TypeScriptActionInterface::removeFailedApp(app, late.removals, late.failure, False);
    }

    #! Takes an app that could not start out of the catalogue; its failure is still reported there
    /** This removes the catalogue's registration in memory only, unlike deregisterDynamicApp() of this class

        @param app the app
        @param removals the number of removals of the app when the start began
        @param failure the error of the start
        @param other_module another module registered the app (see registerExistingApp()): it stays in the catalogue,
        as this module could not register it there again

        While a thread gives an action of the app to the catalogue, it is not known if the catalogue has the action
        already: the removal is left to that thread; see removeLateApp().  Called with an entry in @ref app_removals,
        so that no other thread begins to give an action to the catalogue meanwhile
    */
    private:internal static removeFailedApp(string app, int removals, hash<ExceptionInfo> failure,
            bool other_module) {
        if (other_module) {
            return;
        }
        AppChangeHelper ach(app);
        if (removals != (app_removal_counts{app} ?? 0)) {
            # the app that is registered now is not the one that failed
            return;
        }
        {
            app_init_lock.lock();
            on_exit app_init_lock.unlock();
            if (map 1, actionmap{app}.iterator(), exists $1.owner) {
                app_late_removals{app} = {
                    "removals": removals,
                    "failure": failure,
                };
                return;
            }
            # this is the removal
            remove app_late_removals{app};
        }
        try {
            # an app of other code with the name stays
            if (TypeScriptActionInterface::ownsCatalogueEntry(app)) {
                TypeScriptActionInterface::removeFailedCatalogueApp(app);
            }
            remove app_catalogue_entries{app};
            # the next start registers the actions there again
            app_init_lock.lock();
            on_exit app_init_lock.unlock();
            map actionmap{app}{$1}.waiting = False, keys actionmap{app};
        } catch (hash<ExceptionInfo> ex) {
            # the app stays pending in the catalogue, which refuses restricted code the apps of the module
            TSAI::error("app %y could not be started and cannot be removed from the catalogue: %s", app,
                TSAI::getErrorLine(ex));
        }
        # a connection scheme that stays pending would make every caller that loads all schemes fail; the start that
        # works registers it.  One that the failed start registered stays: its connections are refused
        string scheme = "tsrest-" + app.lwr();
        try {
            if (!inlist(scheme, ConnectionSchemeCache::listSchemes() ?? ())) {
                ConnectionSchemeCache::deregisterScheme(scheme);
            }
        } catch (hash<ExceptionInfo> ex) {
            TSAI::error("app %y could not be started and its connection scheme cannot be removed: %s", app,
                TSAI::getErrorLine(ex));
        }
        # the removal also removes the failure
        TypeScriptActionInterface::reportAppFailure(app, failure);
    }

    #! Removes an app that could not start from the catalogue, until its next start
    /** With DataProvider 3.79 the catalogue keeps the module of the app, and the actions that other modules registered
        for the app.  The module refuses restricted code an app that has not started itself (see checkAppAccess()), so
        its other apps stay usable
    */
    private:internal static removeFailedCatalogueApp(string app) {
        if (failed_app_method) {
            try {
                call_static_method("DataProvider::DataProviderActionCatalog", "deregisterFailedApp", app,
                    keys actionmap{app}, True);
                return;
            } catch (hash<ExceptionInfo> ex) {
                # the catalogue has not changed anything: for example, another module registered the app, too
                if (ex.err != "APP-REFUSAL-NOT-ACCEPTED") {
                    rethrow;
                }
            }
        }
        DataProviderActionCatalog::deregisterDynamicApp(app);
    }

    #! Returns the error if the app itself could not start, or nothing
    /** Not a failure of the app: an error after the app was registered, such as that of an action, and the end of a
        thread that was stopped while the app started: the next use starts the app again
    */
    private:internal static *hash<ExceptionInfo> getStartFailure(string app, hash<ExceptionInfo> ex) {
        if (TypeScriptActionInterface::hasStarted(app) || TypeScriptActionInterface::isStopError(ex)) {
            return;
        }
        return ex;
    }

    #! Returns True if an error is that of a thread or a program that was stopped
    /** The text of an error does not count: the app chooses it, and an app whose error looks like a stop would stay
        pending in the catalogue, which then refuses restricted code every app of the module.  An app cannot choose one
        of these codes: an error out of JavaScript always has the code \c JAVASCRIPT-EXCEPTION, and prepareApp()
        refuses them in the app's own \c initialization_error.  A limit that was reached and an access that was refused
        are failures of the app, as the app can cause them each time: only this app is closed, and the module starts it
        again
    */
    private:internal static bool isStopError(hash<ExceptionInfo> ex) {
        return thread_cancelled() || ex.err == "THREAD-CANCELLED" || ex.err == "PROGRAM-INTERRUPTED";
    }

    #! Returns the number of removals of an app that has started, if no thread starts, changes or removes it now
    /** An app stores the entries of its connections (setConnectionMaps()) before it counts as started, and its removal
        is counted before they are taken out: a caller that reads them between two calls that return the same number
        reads those of the started app (qoretechnologies/qore#9891)

        @param app the name of the app, in any case

        @return the number of removals of the app so far, or @ref nothing if no app of the name has started, or if a
        thread starts, changes or removes it
    */
    private:internal static *int getStartedAppRemovals(string app) {
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        *string name = appcasemap{app.lwr()};
        if (!name || !initmap{name} || app_init_inprogress{name} || app_removals{name} || app_changes{name}
            || exists app_start_failures{name}) {
            return;
        }
        return app_removal_counts{name} ?? 0;
    }

    #! Returns True if the app was registered; an app without its action schemas is registered, too
    private:internal static bool hasStarted(string app) {
        return initmap{app} || app_registered{app};
    }

    #! Refuses a restricted caller an app; used by the app's connections and data providers and by the tenant runner
    /** The connection scheme of an app is registered before the app, so a connection can exist of an app that could
        not start and whose declarations are not known.  The declarations of an app that has started are checked here,
        too

        @param app the app
        @param may_start the use starts the app, so an app that has not been started yet is not refused
    */
    private:internal static checkAppAccess(string app, *bool may_start) {
        app = appcasemap{app.lwr()} ?? app;
        # an app whose start is not complete, but whose declarations are known, is not refused
        if (!TypeScriptActionInterface::hasStarted(app)
                && (exists app_start_failures{app} || (!may_start && !exists app_uncontrolled{app}))) {
            throw "APP-SANDBOX-ACCESS-DENIED", sprintf("app %y could not be started", app);
        }
        if (app_uncontrolled{app}) {
            throw "APP-SANDBOX-ACCESS-DENIED", sprintf("app %y does network or filesystem I/O that the sandbox does "
                "not control and is not declared sandbox-aware, so sandboxed code cannot use it", app);
        }
    }

    #! Forgets the failed start of an app that is removed
    private:internal static forgetStartFailure(string app) {
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        remove app_start_failures{app};
        remove app_retry_times{app};
        remove app_logged_failures{app};
        app_retry_cond.broadcast();
    }

    #! Creates the capability that starts apps in the module's own thread, and the exit hook that ends the thread
    /** Called when the module is loaded, in the context of the code that loads it

        @return the capability, or @ref NOTHING if that code may not create it: then only initApp() starts a failed
        app again
    */
    private:internal static *code initAppRetry() {
        try {
            code start = call_static_method("SandboxManager", "createSystemThreadCall",
                \TypeScriptActionInterface::appRetryMain());
            register_exit_hook(\TypeScriptActionInterface::stopAppRetries());
            return start;
        } catch (hash<ExceptionInfo> ex) {
            # no thread: a failed app stays closed until the host starts it
        }
    }

    #! Lets the module's own thread start an app after a time; no caller waits for it
    /** The cause of a failure can be temporary, such as a lack of files or memory, and a start that serves restricted
        code can fail due to the restrictions of that code.  The start in the module's own thread has the rights of the
        module, so that what it creates and whether it fails do not depend on a user of the app

        The thread is started with @ref app_init_lock held; its error is caught there, so that nothing else ends the
        section

        @param app the name of an app that is not started
        @param delay the time until the start
    */
    private:internal static requestAppStart(string app, date delay) {
        int start_time = clock_get_monotonic_us() + delay.durationMicroseconds();
        int pid = getpid();
        bool locked = True;
        app_init_lock.lock();
        on_exit if (locked) {
            app_init_lock.unlock();
        }
        # another thread can have started the app meanwhile
        if (app_retry_start && !initmap{app} && !app_registered{app}) {
            app_retry_times{app} = start_time;
            if (exists app_retry_tid) {
                app_retry_cond.broadcast();
            } else {
                app_retry_tid = 0;
                try {
                    if (pid != app_retry_owner_pid) {
                        AutoLock al(app_retry_child_lock);
                        app_retry_pid = pid;
                    }
                    call_function(app_retry_start);
                } catch (hash<ExceptionInfo> ex) {
                    # no thread: the process ends, or it has too many of them; the next failure tries again
                    remove app_retry_tid;
                }
            }
        }
        locked = False;
        app_init_lock.unlock();
    }

    #! The module's own thread: starts each app of @ref app_retry_times when its time has come, one after the other
    /** The thread ends when no app is left.  Its start of an app is the host's own (see initAppUnchecked()), so a
        failed one gives the app a new time
    */
    private:internal static appRetryMain() {
        while (*string app = TypeScriptActionInterface::getNextAppRetry()) {
            on_exit defer_thread_cancel(\TypeScriptActionInterface::endAppRetry(), app);
            try {
                if (!exists app_start_failures{app}) {
                    # the scheme can still be pending: a lookup of it can have the lock of the registry, which the start
                    # needs, and would wait for the start.  So the start is made by a lookup, which takes the lock first
                    ConnectionSchemeCache::getScheme("tsrest-" + app.lwr());
                }
                # no lookup waits for this start: the scheme is registered, or restricted code is refused the app
                TypeScriptActionInterface::initAppUnchecked(app);
            } catch (hash<ExceptionInfo> ex) {
                # the reason of a failure is in the log if it is a new one: see initAppUnchecked().  That is not the
                # case if the start was stopped
                if (app_retry_start && TypeScriptActionInterface::isStopError(ex)) {
                    TSAI::error("app %y was not started: %s", app, TSAI::getErrorLine(ex));
                }
            }
        }
    }

    #! Returns True if the calling thread is the module's own thread and starts the app
    private:internal static bool isAppRetry(string app) {
        return app_retry_current == app && app_retry_tid == gettid();
    }

    #! Waits for the time of the next app that the module starts itself
    /** @return the name of the app, or @ref NOTHING if the thread ends: no app is left, or the process ends
    */
    private:internal static *string getNextAppRetry() {
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        app_retry_tid = gettid();
        # a new thread is started for the next app
        on_exit if (!exists app_retry_current) {
            remove app_retry_tid;
        }
        try {
            while (app_retry_start && app_retry_times) {
                *string next;
                foreach hash<auto> i in (app_retry_times.pairIterator()) {
                    if (!exists next || i.value < app_retry_times{next}) {
                        next = i.key;
                    }
                }
                int wait_us = app_retry_times{next} - clock_get_monotonic_us();
                if (wait_us <= 0) {
                    remove app_retry_times{next};
                    app_retry_current = next;
                    return next;
                }
                # woken when an app is added; rounded up, as a wait of 0 has no limit
                app_retry_cond.wait(app_init_lock, (wait_us + 999) / 1000);
            }
        } catch (hash<ExceptionInfo> ex) {
            # the thread was cancelled: the process ends
        }
    }

    #! Ends the start of an app by the module's own thread
    private:internal static endAppRetry(string app) {
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        remove app_retry_current;
        if (exists app_start_failures{app} && !exists app_retry_times{app}) {
            # the start ended without a result, as when a limit of the process was reached
            app_retry_times{app} = clock_get_monotonic_us() + app_retry_delay.durationMicroseconds();
        }
    }

    #! Exit hook: see endAppRetries()
    /** The hook runs in the thread that ends the program, with the cancellation of that thread deferred, so that it
        always runs to its end
    */
    private:internal static stopAppRetries() {
        defer_thread_cancel(\TypeScriptActionInterface::endAppRetries());
    }

    #! Ends the module's own thread when the process ends, which waits for its threads
    /** Called with the cancellation of the thread deferred

        In a child process created with \c fork(), a thread of the parent, which does not exist in the child, could have
        held @ref app_init_lock when the process was copied.  The child takes the lock only if it has started a thread
        of its own, with the lock held: otherwise there is no thread to end.  The end is marked and @ref app_retry_pid
        is read with @ref app_retry_child_lock held, which requestAppStart() takes before it starts the thread: so
        either the thread is seen here, or it sees the end
    */
    private:internal static endAppRetries() {
        int pid = getpid();
        if (pid != app_retry_owner_pid) {
            AutoLock al(app_retry_child_lock);
            remove app_retry_start;
            if (app_retry_pid != pid) {
                return;
            }
        }
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        remove app_retry_start;
        app_retry_cond.broadcast();
        if (app_retry_tid) {
            cancel_thread(app_retry_tid, "the process ends");
        }
    }

    #! Registers the connection scheme of an app as pending
    private:internal static registerPendingAppScheme(string app) {
        code init = sub () {
            TypeScriptActionInterface::initScheme(app);
        };
        app_scheme_inits{app} = init;
        ConnectionSchemeCache::registerPendingScheme("tsrest-" + app.lwr(), init);
    }

    #! Starts an app for a lookup of its connection scheme
    /** The lookup of restricted code runs this as deferred initialization, and nothing tells it from a lookup of the
        host.  So its failure does not close the app for others, the error does not have the reason, which can have
        paths of the host and is in the log, and the scheme stays pending: a failed lookup does not take the scheme
        from the next caller
    */
    private:internal static initScheme(string app) {
        try {
            TypeScriptActionInterface::initAppUnchecked(app, NOTHING, NOTHING,
                !TypeScriptActionInterface::isAppRetry(app));
        } catch (hash<ExceptionInfo> ex) {
            defer_thread_cancel(\TypeScriptActionInterface::restorePendingScheme(), app);
            if (ex.err == "THREAD-CANCELLED" || ex.err == "PROGRAM-INTERRUPTED") {
                rethrow;
            }
            throw ex.err, sprintf("app %y could not be started", app);
        }
    }

    #! Registers the scheme of an app that could not start as pending again
    private:internal static restorePendingScheme(string app) {
        *code init = app_scheme_inits{app};
        # a failed app has no pending scheme: see removeFailedApp()
        if (!init || exists app_start_failures{app}) {
            return;
        }
        try {
            ConnectionSchemeCache::registerPendingScheme("tsrest-" + app.lwr(), init);
        } catch (hash<ExceptionInfo> ex) {
            # the scheme is registered already, or it is still pending
            TSAI::debug("connection scheme of app %y: %s: %s", app, ex.err, ex.desc);
        }
    }

    static hash<AppInfo> getInitializedRecordBasedAppInfo(string app) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("get the registration of an app of the TypeScript action "
            "interface");
        return TypeScriptActionInterface::getInitializedRecordBasedAppInfoUnchecked(app);
    }

    #! The unchecked implementation of getInitializedRecordBasedAppInfo(), for the module's own code
    private:internal static hash<AppInfo> getInitializedRecordBasedAppInfoUnchecked(string app) {
        if (exists (*string rn = appcasemap{app})) {
            app = rn;
        }
        # an app that starts creates its data provider for the tables before it is registered
        *hash<AppInfo> info = initialized_appmap{app} ?? AppStartHelper::getInfo(app);
        if (!info) {
            throw "APP-ERROR", sprintf("No app %y has been initialized", app);
        }
        if (!info.get_table_list) {
            throw "APP-ERROR", sprintf("App %y is not a record-based app", app);
        }
        return info;
    }

    #! Loads a dynamic app from the directory given to initApp(), if it has one
    private:internal static loadDynamicApp(string app, string dynamic_path) {
        string fname = sprintf("%s/index.js", dynamic_path);
        if (is_readable(fname)) {
            TSAI::debug("Loading dynamic app %y from path %y", app, fname);
            TypeScriptActionInterface::registerDynamicAppsFromJavaScriptIntern(dynamic_path, File::readTextFile(fname));
        }
    }

    #! Resolve local schema locations before the cache lookup, keeping other location handlers unchanged
    private:internal static string appLocation(string dir, string loc) {
        *string scheme = (loc =~ x/^([A-Za-z0-9_][A-Za-z0-9_+.-]*):\/\//)[0];
        if (scheme && scheme != "file") {
            return loc;
        }
        string path = scheme ? loc.substr(7) : loc;
        return absolute_path(path) ? loc : (scheme ? "file://" : "") + dir + DirSep + path;
    }

    #! Performs app initialization; must be called only with this app's in-progress marker held (see initApp())
    /** No global serialization lock is held here so that the module loads performed during app
        registration cannot deadlock against a concurrent module load that calls back into initApp().
        Per-app serialization is provided by the caller's in-progress marker; individual shared static
        map mutations are atomic under each variable's own runtime lock.

        The thread that holds the marker does not start the app's actions, nor read the app from the catalogue: a
        thread that initializes the app in the catalogue can wait for the marker.  Such a thread takes its place in
        the catalogue first, then the marker, then the short locks

        @param app the app
        @param do_actions the caller initializes the app's actions when the marker is cleared
    */
    private:internal static bool initAppIntern(string app, *bool do_actions) {
        if (initmap{app}) {
            return False;
        }
        if (*hash<AppInfo> info = appmap{app}) {
            if (info.pending_path) {
                # app registered pending from the index: load its implementation (and
                # SDK) on demand via the master catalogue.  registerApp() runs in
                # "completing" mode and replaces this pending entry with the full app,
                # keeping the already-registered pending scheme + catalogue entry.
                string load_path = info.pending_path;
                {
                    # after a load that was stopped or failed, the next start loads the app again: what this needs is
                    # stored before the load; see initAppUnchecked()
                    app_loads{app} = {
                        "info": info,
                        "removals": AppStartHelper::getRemovals(app) ?? 0,
                    };
                    # a listener of the catalogue can start the app on the thread of an upload of another one: the app is
                    # not a part of that upload
                    DynamicAppContextSuspendHelper dacsh();
                    CompletingPendingAppHelper cpah(info.cwd);
                    TypeScriptActionInterfacePriv::loadAppFromPath(load_path);
                }
                remove app_loads{app};
                if (!(info = appmap{app}) || info.pending_path) {
                    throw "APP-ERROR", sprintf("App %y failed to load its implementation from %y", app,
                        load_path);
                }
            }
            return info.app."module"
                ? TypeScriptActionInterface::initExistingAppIntern(info)
                : TypeScriptActionInterface::initAppIntern(info, do_actions);
        }
        throw "APP-ERROR", sprintf("No app %y has been registered for deferred initialization by the "
            "TypeScriptActionInterface module", app);
    }

    private:internal static bool initAppIntern(hash<AppInfo> info, *bool do_actions) {
        # a stop of the thread is no failure of the app
        on_error if (!initmap{info.app.name} && !TypeScriptActionInterface::isStopError($1)
            && TypeScriptActionInterface::isCurrentStart(info.app.name)) {
            TypeScriptActionInterface::reportAppFailure(info.app.name, $1);
        }
        if (!do_actions) {
            # mark the app with action capabilities before registering
            map info.app{ActionCodeFlagMap{$1.action.action_code}} = True, actionmap{info.app.name}.iterator(),
                exists ActionCodeFlagMap{$1.action.action_code};
        }

        # Refresh only schema metadata, without reloading app code or its connection callbacks.
        # A missing/invalid snapshot is not pinned, so installing it permits an in-process retry.
        if (info.schema_metadata) {
            auto metadata = info.schema_metadata();
            if (metadata instanceof JavaScriptObject) {
                metadata = metadata.toData();
            }
            if (metadata.typeCode() != NT_HASH
                    || (metadata - ("swagger", "swagger_schema_map", "initialization_error"))) {
                throw "APP-ERROR", sprintf("Invalid schema_metadata result for app %y", info.app.name);
            }
            info.app -= ("swagger", "swagger_schema_map", "initialization_error");
            info.app += metadata;
        }
        TypeScriptActionInterface::checkDynamicAppName(info.app.name);
        # the reason is logged once; see initAppUnchecked()
        on_error TSAI::debug("%s", TSAI::getExceptionText($1));
        hash<AppStartInfo> start = TypeScriptActionInterface::prepareApp(info);
        TypeScriptActionInterface::publishApp(start);
        TSAI::debug("TypeScriptActionInterface: registered app %y", info.app.name);
        # an app without its action schemas is registered, but its start is not complete
        return !start.schema_error;
    }

    private:internal static bool initExistingAppIntern(hash<AppInfo> info) {
        TypeScriptActionInterface::registerExistingAppIntern(info);
        return True;
    }

    #! Initialize all actions for the given app
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the actions are
        registered in the process-wide registries; the module initializes them on demand for every caller
    */
    static checkAppActions(string app) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("initialize the actions of an app of the TypeScript action interface");
        TypeScriptActionInterface::checkAppActionsUnchecked(app);
    }

    #! The unchecked implementation of checkAppActions(), for the module's own code
    private:internal static checkAppActionsUnchecked(string app) {
        CatalogueRegistrationHelper crh();
        if (exists (*string rn = appcasemap{app})) {
            app = rn;
        }
        TypeScriptActionInterface::initAppUnchecked(app);
        TypeScriptActionInterface::checkAppSchemaError(app);
        # the catalogue registers the pending actions; a caller that comes while another thread registers them waits
        # there until they are complete, and does not find an action missing
        DataProviderActionCatalog::getApp(app);
        # the actions that the catalogue could not register
        foreach string action in (keys actionmap{app}) {
            try {
                TypeScriptActionInterface::initAppActionUnchecked(app, action);
            } catch (hash<ExceptionInfo> ex) {
                # an action that cannot be registered stays pending, and trusted code gets its error; the app's other
                # actions work for code in a sandbox, for which the action does not exist.  A caller that is stopped
                # gets that error
                if (SandboxManager::isProcessWideRegistrationAllowed()
                    || TypeScriptActionInterface::isStopOrLimitError(ex)) {
                    rethrow;
                }
                TSAI::debug("app %y action %y cannot be registered: %s", app, action, TSAI::getErrorLine(ex));
            }
        }
    }

    #! Raises the retained resource error only at an action boundary
    /** A caller other than the host gets the error without its text (see getPublicSchemaError())

        @param app the app
        @param from_catalogue the catalogue makes the call, which keeps the error and gives it to any caller: it gets
        the error without its text too
    */
    private:internal static checkAppSchemaError(string app, *bool from_catalogue) {
        if (*hash<ExceptionInfo> ex = app_schema_error_map{app}) {
            if (from_catalogue || !SandboxManager::isProcessWideRegistrationAllowed()) {
                ex = TypeScriptActionInterface::getPublicSchemaError(app, ex);
            }
            throw ex.err, ex.desc;
        }
    }

    #! Returns the error that the schemas of an app could not be read, for a caller other than the host
    /** The text of such an error can name the files and directories of the server's settings, and quote a part of
        their values: a caller other than the host gets the error's code, the app and that its schemas could not be
        read; the full text is in the host's log

        @param app the app
        @param ex the error with its full text

        @return the error without its text
    */
    private:internal static hash<ExceptionInfo> getPublicSchemaError(string app, hash<ExceptionInfo> ex) {
        return <ExceptionInfo>{
            "err": ex.err,
            "desc": sprintf("the schemas of app %y could not be read; the reason is in the server's log", app),
        };
    }

    #! Raises the error that the schemas of an app could not be loaded, with its full text in the host's log only
    /** The error reaches the caller of the start, which can be restricted code, and the catalogue, which gives it to
        any caller (see getPublicSchemaError())

        @param app the app
        @param ex the error with its full text

        @throw the error's code, with the app and that its schemas could not be read
    */
    private:internal static throwSchemaLoadError(string app, hash<ExceptionInfo> ex) {
        TSAI::error("the schemas of app %y could not be loaded: %s", app, TSAI::getExceptionText(ex));
        hash<ExceptionInfo> public_error = TypeScriptActionInterface::getPublicSchemaError(app, ex);
        throw public_error.err, public_error.desc;
    }

    #! Returns the last schema availability error without initializing an app
    /** @param app technical app name (canonical or lowercase)
        @return the structured error, or NOTHING if no schema error has been observed
        @note Missing schemas do not prevent connection creation. A successful retry clears this error.
        @par Example
        @code{.py}
        auto error = TypeScriptActionInterface::getAppSchemaError("trello");
        @endcode

        @throw SANDBOX-REGISTRATION-ERROR the caller is sandboxed or acts for sandboxed code: the error, with its call
        stack and source locations, was raised by the host's load of the app (qoretechnologies/qore#7185); a sandboxed
        caller gets the error's code, with the app and that its schemas could not be read, when it uses the app's
        actions; the full text is in the host's log, and the catalogue's initialization failures have the short text
    */
    static *hash<ExceptionInfo> getAppSchemaError(string app) [dom=PROCESS_CONTROL] {
        # the host's error (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("get the schema error of a TypeScript app");
        return app_schema_error_map{appcasemap{app} ?? app};
    }

    #! Prepares an app from its definition; nothing is registered here for other threads (see publishApp())
    private:internal static hash<AppStartInfo> prepareApp(hash<AppInfo> info) {
        hash<auto> app = info.app;
        hash<AppStartInfo> rv = <AppStartInfo>{"info": info};
        #printf("TypeScriptActionInterface::registerApp() %y %y\n", now_us(), app.name);
        TypeScriptActionInterface::checkDynamicAppName(app.name);
        string appname = app.name.lwr();

        # Missing action schemas must not block the app's connection or OAuth2 metadata.
        *hash<ExceptionInfo> schema_error;
        if (exists app.initialization_error) {
            auto ex = remove app.initialization_error;
            if (ex.typeCode() != NT_HASH || ex.err.typeCode() != NT_STRING || !ex.err.val()
                    || ex.desc.typeCode() != NT_STRING || !ex.desc.val()) {
                throw "APP-ERROR", sprintf("Invalid initialization_error for app %y", app.name);
            }
            # the code of a stopped thread or program is not the app's to give: the app would count as stopped, not as
            # failed, and stay pending (see isStopError())
            if (ex.err == "THREAD-CANCELLED" || ex.err == "PROGRAM-INTERRUPTED") {
                throw "APP-ERROR", sprintf("app %y gives its own error the code %y, which is that of a stopped thread "
                    "or program: %s", app.name, ex.err, ex.desc);
            }
            # HubSpot's catalogue predates the shared schema cache and retains its own error code.
            if (ex.err != "APP-SCHEMAS-UNAVAILABLE" && ex.err != "HUBSPOT-SCHEMAS-UNAVAILABLE") {
                throw ex.err, ex.desc;
            }
            schema_error = <ExceptionInfo>{"err": ex.err, "desc": ex.desc};
            app -= ("swagger", "swagger_schema_map", "openapi", "openapi_schema_map");
        }

        # Normalize swagger_* aliases to openapi_* (openapi_* are the primary property names)
        if (app.swagger) {
            app.openapi = remove app.swagger;
        }
        if (app.swagger_options) {
            app.openapi_options = remove app.swagger_options;
        }
        if (app.swagger_paths) {
            app.openapi_paths = remove app.swagger_paths;
        }
        if (app.swagger_type_overrides) {
            app.openapi_type_overrides = remove app.swagger_type_overrides;
        }
        if (app.swagger_schema_map) {
            app.openapi_schema_map = remove app.swagger_schema_map;
        }

        AbstractRestSchemaValidator schema;
        hash<string, AbstractRestSchemaValidator> schema_schema_map;
        # Extract include_response_headers flag from openapi_options (default: True for backwards compatibility)
        *bool include_response_headers;
        if (app.openapi_options.hasKey("include_response_headers")) {
            include_response_headers = app.openapi_options.include_response_headers;
            remove app.openapi_options.include_response_headers;
        }
        # the full text of an error goes to the host's log only (see throwSchemaLoadError())
        try {
        # Handle openapi property (with auto-detection for Swagger 2.0 vs OpenAPI 3.0 content)
        if ((*string openapi_loc = remove app.openapi).val()) {
            on_error rethrow $1.err, sprintf("%s (while loading app %y)", $1.desc, app.name);
            if (app.openapi_schema_map) {
                throw "APP-ERROR", "Invalid 'openapi_schema_map' property; this property "
                    "cannot be given if `openapi` is provided";
            }
            schema = TypeScriptActionInterface::getRestSchemaUnchecked(appname,
                TypeScriptActionInterface::appLocation(info.cwd, openapi_loc), remove app.openapi_options,
                remove app.openapi_paths, remove app.openapi_type_overrides);
        # Handle schema map
        } else if (*hash<auto> smap = remove app.openapi_schema_map) {
            *hash<auto> schema_options = remove app.openapi_options;
            foreach hash<auto> i in (smap.pairIterator()) {
                on_error rethrow $1.err, sprintf("%s (while creating schema for app %y schema %y): %y", $1.desc,
                    app.name, i.key, i.value);
                # Normalize swagger alias to openapi in map entries
                if (i.value.swagger) {
                    i.value.openapi = remove i.value.swagger;
                }
                if (i.value.swagger_options) {
                    i.value.openapi_options = remove i.value.swagger_options;
                }
                if (i.value.swagger_paths) {
                    i.value.openapi_paths = remove i.value.swagger_paths;
                }
                if (i.value.swagger_type_overrides) {
                    i.value.openapi_type_overrides = remove i.value.swagger_type_overrides;
                }
                string schema_loc = i.value.openapi;
                if (!schema_loc) {
                    throw "APP-ERROR", sprintf("Schema map entry %y must have an 'openapi' key",
                        i.key);
                }
                schema_schema_map{i.key} = TypeScriptActionInterface::getRestSchemaUnchecked(appname,
                    TypeScriptActionInterface::appLocation(info.cwd, schema_loc),
                    remove i.value.openapi_options ?? schema_options,
                    remove i.value.openapi_paths, remove i.value.openapi_type_overrides);
            }
        }
        } catch (hash<ExceptionInfo> ex) {
            # the end of the thread or a limit of the caller stays what it is
            if (TypeScriptActionInterface::isStopOrLimitError(ex)) {
                rethrow;
            }
            TypeScriptActionInterface::throwSchemaLoadError(app.name, ex);
        }
        app -= ("openapi_options", "openapi_paths", "openapi_type_overrides");
        if (!app_connection_registered{app.name}) {
            rv.conn = TypeScriptActionInterface::prepareAppConnection(app, schema ? True : False,
                schema_schema_map ? True : False);
        }
        # the providers of the schemas are kept for every caller too: they are created here, not for the first caller,
        # which can be code in a sandbox (qoretechnologies/qore#9872)
        if (schema) {
            rv.schema = TsaiProcessState::publishSchema(schema);
            rv.schema_dp = new RestSchemaDataProvider(rv.schema);
        }
        if (schema_schema_map) {
            rv.schema_map = map {$1.key: TsaiProcessState::publishSchema($1.value)},
                schema_schema_map.pairIterator();
            rv.schema_map_dp = map {$1.key: new RestSchemaDataProvider($1.value)}, rv.schema_map.pairIterator();
        }
        # Store include_response_headers flag if explicitly set (only store if False to save memory)
        if (exists include_response_headers && !include_response_headers) {
            rv.include_response_headers = include_response_headers;
        }
        rv.schema_error = schema_error;
        if (!schema_error && info.get_table_list) {
            # always initialize record-based actions if applicable
            TypeScriptActionInterface::prepareRecordBasedActions(info, \rv);
        }
        return rv;
    }

    #! Prepares an app's identity, connection options and authentication callbacks, which do not depend on its schemas
    /** Nothing is registered here for other threads: publishApp() does that
    */
    private:internal static hash<AppConnectionInfo> prepareAppConnection(hash<auto> app, bool has_schema,
            bool has_schema_map) {
        string appname = app.name.lwr();
        hash<AppConnectionInfo> rv();
        hash<auto> app0 += app;
        if (app.logo) {
            app0.logo = parse_base64_string(app.logo);
        }
        # default groups to ApiIntegration for JS/TS apps that don't specify it
        if (!app0.groups) {
            app0.groups = (DataProvider::AppGroup::ApiIntegration,);
        }

        hash<GoogleAppInfo> google_app;
        if (exists (*hash<auto> h = remove app0.google_app)) {
            if (has_schema) {
                throw "APP-ERROR", sprintf("App %y cannot define both the \"google_app\" (%y) and \"openapi\" "
                    "attributes", app.name, h);
            }
            if (has_schema_map) {
                throw "APP-ERROR", sprintf("App %y cannot define both the \"google_app\" (%y) and "
                    "\"openapi_schema_map\" attributes", app.name, h);
            }
            if (h.api.typeCode() != NT_STRING) {
                throw "APP-ERROR", sprintf("App %y google_app.api must be a string; got type %y instead",
                    app.name, h.api.fullType());
            }
            if (exists h.resource && (h.resource.typeCode() != NT_STRING)) {
                throw "APP-ERROR", sprintf("App %y google_app.resource must be a string if present; got type %y "
                    "instead", app.name, h.resource.fullType());
            }
            if (exists h.path_args && (h.path_args.typeCode() != NT_HASH)) {
                throw "APP-ERROR", sprintf("App %y google_app.path_args must be a hash; got type %y instead",
                    app.name, h.path_args.fullType());
            }
            if (exists h.path_prefix && (h.path_prefix.typeCode() != NT_STRING)) {
                throw "APP-ERROR", sprintf("App %y google_app.path_prefix must be a string; got type %y instead",
                    app.name, h.path_prefix.fullType());
            }
            if (exists h.subpaths && (h.subpaths.typeCode() != NT_LIST)) {
                throw "APP-ERROR", sprintf("App %y google_app.subpaths must be a list; got type %y instead",
                    app.name, h.subpaths.fullType());
            }

            google_app = cast<hash<GoogleAppInfo>>(h);
        }

        hash<string, bool> url_template_options;
        *hash<auto> operator_oauth2;
        if (*hash<auto> rest = remove app0.rest) {
            string sname = "tsrest-" + app.name.lwr();
            # the operator's client secret is kept only by the module: the options get its word in its place
            operator_oauth2 = TypeScriptOperatorOAuth2::take(app.name, \rest);

            *string url = remove rest.url;
            if (url =~ /^https?:\/\//) {
                url = regex_subst(url, "^https?", sname);
            }

            # check for AWS apps
            *string aws_service = remove app0.rest_modifiers.aws_service;

            hash<string, hash<ConnectionOptionInfo>> opts = aws_service
                ? TypeScriptAwsAppRestConnectionOptions
                : TypeScriptAppRestConnectionOptions;
            foreach hash<auto> i in (rest.pairIterator()) {
                if (!opts{i.key}) {
                    throw "TYPESCRIPT-REST-OPTION-ERROR", sprintf("Unknown REST connection option %y for app %y; known "
                        "options: %y", i.key, app.name, keys opts);
                }
                if (exists i.value) {
                    opts{i.key}.default_value = i.value;
                }
            }
            if (aws_service) {
                opts.service.default_value = aws_service;
            }

            *string required_options;
            hash<AsyncCallInfo> post_auth;
            hash<AsyncCallInfo> post_auth_code;
            hash<auto> conn_update;
            hash<string, string> conn_opt_map;
            string url_from_option;
            auto secret_url_path;
            *list<hash<auto>> ping_response_errors;
            *softlist<hash<UiMessageInfo>> messages;
            if (*hash<auto> rest_modifiers = remove app0.rest_modifiers) {
                foreach hash<auto> i in (rest_modifiers.options.pairIterator()) {
                    if (i.value.hasKey("allowed_values")) {
                        i.value.allowed_values =
                            TypeScriptActionInterface::normalizeAllowedValues(
                                sprintf("app %y REST connection option %y allowed_values",
                                    app.name, i.key), i.value.allowed_values);
                    }
                    if (i.value.hasKey("element_allowed_values")) {
                        i.value.element_allowed_values =
                            TypeScriptActionInterface::normalizeAllowedValues(
                                sprintf("app %y REST connection option %y element_allowed_values",
                                    app.name, i.key),
                                i.value.element_allowed_values);
                    }
                    # A complete external option record replaces technical properties, but unchanged text
                    # still belongs to the inherited HTTP/REST producer. Preparation validates every source.
                    if (opts{i.key}.presentation_sources) {
                        i.value.presentation_sources = opts{i.key}.presentation_sources;
                    }
                    opts{i.key} = cast<hash<ConnectionOptionInfo>>(i.value);
                }
                if (rest_modifiers.required_options.val()) {
                    required_options = rest_modifiers.required_options;
                    if (aws_service) {
                        if (required_options !~ /\bregion\b/) {
                            required_options += ",region";
                        }
                        if (required_options !~ /\baccess_key_id\b/) {
                            required_options += ",access_key_id";
                        }
                        if (required_options !~ /\bsecret_access_key\b/) {
                            required_options += ",secret_access_key";
                        }
                    }
                } else if (aws_service) {
                    required_options = "region,access_key_id,secret_access_key";
                }
                if (rest_modifiers.messages) {
                    try {
                        messages = map cast<hash<UiMessageInfo>>($1), rest_modifiers.messages;
                    } catch (hash<ExceptionInfo> ex) {
                        throw "REST-MODIFIER-ERROR", sprintf("The 'messages' REST modifier option must be a list of "
                            "UI message info hashes; got %y -> %s", rest_modifiers.messages, ex.desc);
                    }
                }
                if (rest_modifiers.set_options_post_auth.val()) {
                    if (!rest_modifiers.set_options_post_auth.callp()) {
                        throw "REST-MODIFIER-ERROR", sprintf("The 'set_options_post_auth' REST modifier option must "
                            "be a callable value; got type %y instead",
                            rest_modifiers.set_options_post_auth.fullType());
                    }
                    post_auth = <AsyncCallInfo>{
                        "app": app.name,
                        "type": "post_auth",
                        "label": sprintf("REST post-auth option function for app %y", app.name),
                        "async_call": rest_modifiers.set_options_post_auth,
                        "to": seconds(remove rest_modifiers.io_timeout_secs ?? DefaultPostAuthIoTimeoutSecs),
                    };
                    TsaiProcessState::registerAsyncCall(\post_auth, "app", app.name);
                }
                if (rest_modifiers.set_options_post_auth_code.val()) {
                    if (!rest_modifiers.set_options_post_auth_code.callp()) {
                        throw "REST-MODIFIER-ERROR", sprintf("The 'set_options_post_auth' REST modifier option must "
                            "be a callable value; got type %y instead",
                            rest_modifiers.set_options_post_auth.fullType());
                    }
                    post_auth_code = <AsyncCallInfo>{
                        "app": app.name,
                        "type": "post_auth_code",
                        "label": sprintf("REST post-auth-code option function for app %y", app.name),
                        "async_call": rest_modifiers.set_options_post_auth_code,
                        "to": seconds(remove rest_modifiers.io_timeout_secs ?? DefaultPostAuthIoTimeoutSecs),
                    };
                    TsaiProcessState::registerAsyncCall(\post_auth_code, "app", app.name);
                }
                if (rest_modifiers.connection_update_option.val()) {
                    if (rest_modifiers.connection_update_option.option.typeCode() != NT_STRING) {
                        throw "REST-MODIFIER-ERROR", sprintf("The 'connection_update_option.option' REST modifier "
                            "option must be a string; got type %y instead",
                            rest_modifiers.connection_update_option.option.fullType());
                    }
                    if (!rest_modifiers.connection_update_option."code".callp()) {
                        throw "REST-MODIFIER-ERROR", sprintf("The 'connection_update_option.code' REST modifier "
                            "option must be a callable value; got type %y instead",
                            rest_modifiers.connection_update_option."code".fullType());
                    }
                    conn_update = {
                        "option": rest_modifiers.connection_update_option.option,
                        "code": <AsyncCallInfo>{
                            "app": app.name,
                            "type": "conn_update",
                            "label": sprintf("REST connection update option function for app %y", app.name),
                            "async_call": rest_modifiers.connection_update_option."code",
                            "to": seconds(remove rest_modifiers.io_timeout_secs ?? DefaultIoTimeoutSecs),
                        },
                    };
                    TsaiProcessState::registerAsyncCall(\conn_update."code", "app", app.name);
                }
                if (rest_modifiers.conn_option_map) {
                    conn_opt_map = cast<hash<string, string>>(rest_modifiers.conn_option_map);
                }
                if (rest_modifiers.url_template_options) {
                    url_template_options = map {$1: True}, rest_modifiers.url_template_options;
                }
                if (rest_modifiers.url_from_option) {
                    url_from_option = rest_modifiers.url_from_option;
                }
                if (exists rest_modifiers.secret_url_path) {
                    auto sup = rest_modifiers.secret_url_path;
                    if (sup.typeCode() != NT_BOOLEAN
                            && (sup.typeCode() != NT_STRING || !sup.val())) {
                        throw "TYPESCRIPT-CATALOGUE-PROTOCOL-ERROR", sprintf("app %y: rest_modifiers.secret_url_path "
                            "must be a boolean or non-empty regex string; got %y", app.name, sup.fullType());
                    }
                    if (sup.typeCode() == NT_STRING) {
                        # Compile the regex at registration so invalid patterns fail immediately
                        try {
                            if (regex("", sup)) {
                                # only validating regex syntax; whether "" matches does not matter
                            }
                        } catch (hash<ExceptionInfo> ex) {
                            throw "TYPESCRIPT-CATALOGUE-PROTOCOL-ERROR", sprintf("app %y: invalid "
                                "rest_modifiers.secret_url_path regex %y: %s: %s", app.name, sup, ex.err, ex.desc);
                        }
                    }
                    if (sup) {
                        secret_url_path = sup;
                    }
                } else if (!exists url && rest_modifiers.options.url.sensitive) {
                    # An app with no fixed base URL whose "url" option is declared sensitive carries its secret
                    # in the connection URL path itself (e.g. bearer connect links)
                    secret_url_path = True;
                }
                if (exists rest_modifiers.ping_response_errors) {
                    ping_response_errors = TypeScriptActionInterface::getPingResponseErrorRules(app.name,
                        rest_modifiers.ping_response_errors);
                }
            } else if (aws_service) {
                required_options = "region,access_key_id,secret_access_key";
            }

            hash<ConnectionSchemeInfo> scheme = <ConnectionSchemeInfo>{
                "display_name": app.display_name,
                "short_desc": app.short_desc,
                "desc": app.desc,
                "cls": Class::forName(aws_service ? "TypeScriptAwsAppRestConnection" : "TypeScriptAppRestConnection"),
                "schemes": {
                    sname: True,
                },
                "base_scheme_map": {
                    "https": sname,
                },
                "options": opts,
                "required_options": required_options,
                "auto_url": exists url,
                "messages": messages,
            };
            if (app0.presentation_source_locale.val()) {
                scheme = ConnectionProvider::connection_scheme_presentation("TypeScriptActionInterface", sname,
                    app0.presentation_source_locale, scheme);
            }
            rv += {
                "scheme_name": sname,
                "scheme": scheme,
                "rest_options": (map {$1.key: $1.value}, rest{TypeScriptAppRestOptionKeys}.pairIterator(),
                    exists $1.value) ?? {},
                "url": url,
                "post_auth": post_auth,
                "post_auth_code": post_auth_code,
                "conn_update": conn_update,
                "conn_opt_map": conn_opt_map,
                "url_from_option": url_from_option,
                "secret_url_path": secret_url_path,
                "ping_response_errors": ping_response_errors,
                "aws": aws_service.val(),
                "url_template_options": url_template_options,
                "operator_oauth2": operator_oauth2,
            };
            app0.scheme = sname;
        }
        if (*hash<auto> unknown = app0 - AppMetadataKeys) {
            throw "TYPESCRIPT-CATALOGUE-PROTOCOL-ERROR", sprintf(
                "App %y has unsupported metadata keys %y (module catalogue protocol %d). "
                "Rebuild and install the Qore module and JS dist from the same source revision, "
                "also each copy of it in the module directory of an application.", app.name, keys unknown,
                CatalogueProtocolVersion);
        }
        TypeScriptActionInterface::convertDataTerms(\app0);
        rv.app_info = cast<hash<DataProviderAppInfo>>(app0);
        rv.prov = new TypeScriptActionAppDataProvider(appname);
        if (google_app) {
            if (google_app.resource.val()) {
                # all actions of the app
                rv.actions = TsaiProcessState::Internal.appPrepareGoogleAppActions(rv.prov, app.name, google_app);
            }
            rv.google_app = google_app;
        }
        return rv;
    }

    private:internal static registerExistingAppIntern(hash<AppInfo> info) {
        hash<auto> app = info.app;
        on_success TSAI::debug("TypeScriptActionInterface: registered app %y", app.name);
        on_error {
            DataProviderActionCatalog::reportInitializationFailure("app", app.name, NOTHING,
                TypeScriptActionInterface::getPublicStartError(app.name, $1),
                TypeScriptActionInterface::getModulePath());
            # the reason is logged once; see initAppUnchecked()
            TSAI::debug("%s", TSAI::getExceptionText($1));
        }

        # the app's module registers the app in the catalogue
        TypeScriptActionInterface::publishApp(<AppStartInfo>{
            "info": info,
            "conn": <AppConnectionInfo>{
                "prov": new TypeScriptActionAppDataProvider(app.name.lwr(), app."root_provider" ?? app."module"),
            },
        });
    }

    #! Registers what a start prepared of an app: the last step of the start
    /** A stop of the thread takes effect after the step: the app is registered completely then.  Before the step,
        nothing of the app is registered for other threads.  The step runs no code of the app, and it loads no module,
        unless the load of the generic action's module has failed before: the catalogue tries it again (see
        TypeScriptActionInterfacePriv::loadGenericActionModule()).  The catalogue calls its change listeners on this
        thread

        The step never holds the lock of the connection schemes and that of the catalogue at the same time

        @throw APP-START-OVERTAKEN the app was removed since the start began, and can be registered again as a newer
        version: nothing of the app that this start prepared is registered
    */
    private:internal static publishApp(hash<AppStartInfo> start) {
        defer_thread_cancel(\TypeScriptActionInterface::publishAppIntern(), start);
    }

    #! The last step of a start; see publishApp()
    private:internal static publishAppIntern(hash<AppStartInfo> start) {
        string app = start.info.app.name;
        string appname = app.lwr();
        AppChangeHelper ach(app);
        TypeScriptActionInterface::checkCurrentStart(app);

        *hash<AppConnectionInfo> conn = start.conn;
        if (conn.app_info) {
            TypeScriptActionInterface::checkCatalogueEntry(conn.app_info);
        }
        # if this step registered the data provider and the connection scheme, and if the scheme was pending before
        bool own_provider = False;
        bool own_scheme = False;
        bool pending_scheme = False;
        on_error if (conn && TypeScriptActionInterface::isCurrentStart(app)) {
            TypeScriptActionInterface::unpublishConnection(app, conn, own_provider, own_scheme, pending_scheme);
        }
        if (conn) {
            TypeScriptActionInterface::checkRootUnchecked();
            TsaiProcessState::Internal.rootRegisterChild(appname, conn.prov);
            own_provider = True;
            # other threads can create connections of the app from the registration of the scheme on, which need these
            TypeScriptActionInterface::setConnectionMaps(app, conn);
            if (conn.app_info) {
                app_uncontrolled{app} = !DataProviderActionCatalog::isSandboxAllowed(conn.app_info);
            }
            if (conn.scheme) {
                pending_scheme = TypeScriptActionInterface::isSchemePending(conn.scheme_name);
                own_scheme = ConnectionSchemeCache::registerScheme(conn.scheme_name, conn.scheme);
            }
        }
        # a listener of the catalogue, or another thread, can have registered an app with the name since the check
        # above: the actions of this module's app are not registered for it
        bool own_entry;
        if (conn.app_info) {
            if (own_entry = TypeScriptActionInterface::checkCatalogueEntry(conn.app_info)) {
                app_catalogue_entries{app} = app_catalogue_entries{app} ?? {};
            }
        }
        # the actions that the catalogue does not have yet.  One that another thread, or a listener of the catalogue,
        # registers from here on is given to the catalogue there; see registerActionUnchecked()
        foreach string action in (keys actionmap{app}) {
            TypeScriptActionInterface::registerWaitingAction(app, action);
            # a listener of the catalogue can have removed the app: checked after each change, so that nothing is
            # registered for an app that was removed
            TypeScriptActionInterface::checkCurrentStart(app);
        }
        if (conn.app_info) {
            DataProviderActionCatalog::registerApp(conn.app_info);
            TypeScriptActionInterface::checkCurrentStart(app);
            if (own_entry) {
                app_catalogue_entries{app} = {"app": conn.app_info};
            }
        }
        if (list<hash<DataProviderActionInfo>> actions = (conn.actions ?? ()) + (start.actions ?? ())) {
            DataProviderActionCatalog::registerActions(actions);
            TypeScriptActionInterface::checkCurrentStart(app);
        }

        # the app is registered; nothing below can fail
        if (start.tables) {
            TsaiProcessState::Internal.appRegisterChild(TsaiProcessState::Internal.rootGetShared(appname), "tables",
                start.tables);
        }
        if (conn) {
            if (conn.google_app) {
                google_app_map{appname} = conn.google_app;
            }
            app_connection_registered{app} = True;
        }
        if (start.schema) {
            app_schema_map{appname} = start.schema;
            app_schema_dp{appname} = start.schema_dp;
        }
        if (start.schema_map) {
            app_schema_schema_map{appname} = start.schema_map;
            app_schema_schema_dp{appname} = start.schema_map_dp;
        }
        if (exists start.include_response_headers) {
            app_include_response_headers_map{appname} = start.include_response_headers;
        }
        # also without its action schemas
        app_registered{app} = True;
        if (start.schema_error) {
            app_schema_error_map{app} = start.schema_error;
            # the catalogue gives its failures to any caller: the full text goes to the host's log only
            TSAI::warn("the schemas of app %y could not be read: %s: %s", app, start.schema_error.err,
                start.schema_error.desc);
            hash<ExceptionInfo> public_error = TypeScriptActionInterface::getPublicSchemaError(app,
                start.schema_error);
            map DataProviderActionCatalog::reportInitializationFailure("action", app, $1, public_error,
                TypeScriptActionInterface::getModulePath()), keys actionmap{app};
            return;
        }
        remove app_schema_error_map{app};
        initialized_appmap{app} = start.info;
        initmap{app} = True;
        remove appmap{app};
    }

    #! Registers an app of this module in the catalogue, which starts it when it is first used
    private:internal static registerPendingCatalogueApp(string app) {
        # set before: the catalogue can start the app in the registration
        app_catalogue_entries{app} = {};
        on_error remove app_catalogue_entries{app};
        DataProviderActionCatalog::registerPendingApp(app, sub () {
            # the catalogue keeps the error.  Its code stays, also that of a stopped caller, but never its text or its
            # argument: an app can give its own error any code.  So a CancellationScope of the caller does not know its
            # cancellation by this error, but by the one that the next check of the thread raises
            on_error {
                hash<ExceptionInfo> ex = TypeScriptActionInterface::getPublicStartError(app, $1);
                rethrow ex.err, ex.desc, NOTHING;
            }
            TypeScriptActionInterface::initAppUnchecked(app);
        }, TypeScriptActionInterface::getModulePath());
    }

    #! Returns the app that is registered in the catalogue under a name, if there is one; no app is started
    private:internal static *hash<DataProviderAppInfo> getCatalogueApp(string app) {
        return (select DataProviderActionCatalog::getAllAppsNoInit(), $1.name == app)[0];
    }

    #! Returns True if two apps have the same definition; as the catalogue compares them in registerApp()
    private:internal static bool isSameApp(hash<DataProviderAppInfo> l, hash<DataProviderAppInfo> r) {
        list<string> ignored = AppActionFlags + "disable_generic_api_call";
        return (l - ignored) == (r - ignored);
    }

    #! Returns True if the entry of the catalogue under the name of an app is the one that this module registered
    /** Other code of the host can remove an app and register one of its own with the name: the app that is registered
        is compared with the one that this module registered.  Restricted code cannot register an app
    */
    private:internal static bool ownsCatalogueEntry(string app) {
        *hash<auto> own = app_catalogue_entries{app};
        if (!exists own) {
            return False;
        }
        *hash<DataProviderAppInfo> now = TypeScriptActionInterface::getCatalogueApp(app);
        return !now || (own.app && TypeScriptActionInterface::isSameApp(now, own.app));
    }

    #! Refuses an app if other code has registered another app with its name in the catalogue
    /** @return @ref True if the entry of the catalogue is this module's when the app is registered, @ref False if other
        code has registered an app with the same definition, which the catalogue accepts

        @throw APP-ERROR other code has registered another app with the name
    */
    private:internal static bool checkCatalogueEntry(hash<DataProviderAppInfo> info) {
        *hash<DataProviderAppInfo> now = TypeScriptActionInterface::getCatalogueApp(info.name);
        if (!now || TypeScriptActionInterface::ownsCatalogueEntry(info.name)) {
            return True;
        }
        if (!TypeScriptActionInterface::isSameApp(now, info)) {
            throw "APP-ERROR", sprintf("app %y cannot be registered: other code has already registered another app "
                "with the name %y (%y) in the catalog", info.name, info.name, now.display_name);
        }
        return False;
    }

    #! Reports the failure of an app in the catalogue, unless the app with its name there is one of other code
    private:internal static reportAppFailure(string app, hash<ExceptionInfo> ex) {
        if (TypeScriptActionInterface::getCatalogueApp(app) && !TypeScriptActionInterface::ownsCatalogueEntry(app)) {
            return;
        }
        DataProviderActionCatalog::reportInitializationFailure("app", app, NOTHING,
            TypeScriptActionInterface::getPublicStartError(app, ex), TypeScriptActionInterface::getModulePath());
    }

    #! Returns the error that an app could not be started, for the catalogue
    /** The catalogue gives its failures to any caller, and the text and the argument of such an error can name the
        host's files and quote what the app's code raised: the catalogue gets the error's code and the app; the full
        text is in the host's log

        @param app the app
        @param ex the error with its full text

        @return the error without its text and argument
    */
    private:internal static hash<ExceptionInfo> getPublicStartError(string app, hash<ExceptionInfo> ex) {
        return <ExceptionInfo>{
            "err": ex.err,
            "desc": sprintf("app %y could not be started; the reason is in the server's log", app),
        };
    }

    #! Takes back what the last step of a start registered of an app's connection when the catalogue refused the app
    /** The catalogue keeps an app that is not a dynamic one and that it has accepted, when it refuses an action of it.
        The app has not started then: the next start registers the same app and its actions there again

        @param app the app
        @param conn what the start prepared
        @param own_provider the step registered the data provider; one that other code registered stays
        @param own_scheme the step registered the scheme
        @param pending_scheme the scheme was pending before
    */
    private:internal static unpublishConnection(string app, hash<AppConnectionInfo> conn, bool own_provider,
            bool own_scheme, bool pending_scheme) {
        if (own_provider) {
            TsaiProcessState::Internal.rootDeregisterChild(app.lwr());
        }
        remove app_uncontrolled{app};
        if (own_scheme && TypeScriptActionInterface::deregisterOwnScheme(conn.scheme_name, conn.scheme)
                && pending_scheme) {
            TypeScriptActionInterface::restorePendingScheme(app);
        }
        TypeScriptActionInterface::setConnectionMaps(app, <AppConnectionInfo>{});
    }

    #! Deregisters a connection scheme if it is the one that the caller registered
    /** @param name the name of the scheme
        @param scheme the scheme as the caller registered it

        @return @ref True if it was deregistered, @ref False if other code has changed the scheme
    */
    private:internal static bool deregisterOwnScheme(string name, hash<ConnectionSchemeInfo> scheme) {
        while (True) {
            int revision = ConnectionSchemeCache::getRegistryRevision();
            try {
                # compared and deregistered under the lock of the registry
                return ConnectionSchemeCache::publishStableRegistrySnapshot(revision, bool sub () {
                    # the registry adds the list of the sensitive options
                    if (!inlist(name, ConnectionSchemeCache::listSchemes())
                            || ConnectionSchemeCache::getScheme(name) - "sensitive_options"
                                !== scheme - "sensitive_options") {
                        return False;
                    }
                    ConnectionSchemeCache::deregisterScheme(name);
                    return True;
                });
            } catch (hash<ExceptionInfo> ex) {
                if (ex.err != "CONNECTION-SCHEME-SNAPSHOT-STALE") {
                    rethrow;
                }
                # another thread changed the registry meanwhile
            }
        }
    }

    #! Returns True if a connection scheme is known but not registered yet
    private:internal static bool isSchemePending(string name) {
        return inlist(name, ConnectionSchemeCache::listAllSchemeNames())
            && !inlist(name, ConnectionSchemeCache::listSchemes());
    }

    #! Sets the entries of the module's maps that the connections of an app need; those without a value are removed
    private:internal static setConnectionMaps(string app, hash<AppConnectionInfo> conn) {
        string appname = app.lwr();
        remove samap{"tsrest-" + appname};
        if (conn.scheme_name) {
            samap{conn.scheme_name} = app;
        }
        # first here and set last: a connection that another thread creates meanwhile is refused without this entry, and
        # with it finds all the others (see getRestConfig())
        remove armap{appname};
        # before the entry of armap, which comes last: a connection that finds it has the operator's credentials
        TypeScriptOperatorOAuth2::register(appname, conn.operator_oauth2);
        remove aumap{appname};
        if (exists conn.url) {
            aumap{appname} = conn.url;
        }
        TypeScriptActionInterface::setMapEntry(\TsaiProcessState::app_post_auth_map, appname, conn.post_auth);
        TypeScriptActionInterface::setMapEntry(\TsaiProcessState::app_post_auth_code_map, appname,
            conn.post_auth_code);
        TypeScriptActionInterface::setMapEntry(\TsaiProcessState::app_conn_update_map, appname, conn.conn_update);
        TypeScriptActionInterface::setMapEntry(\app_conn_opt_map, appname, conn.conn_opt_map);
        TypeScriptActionInterface::setMapEntry(\app_url_option_map, appname, conn.url_from_option);
        TypeScriptActionInterface::setMapEntry(\app_secret_url_path_map, appname, conn.secret_url_path);
        TypeScriptActionInterface::setMapEntry(\app_ping_response_error_map, appname, conn.ping_response_errors);
        TypeScriptActionInterface::setMapEntry(\aws_app_map, appname, conn.aws);
        TypeScriptActionInterface::setMapEntry(\atmap, appname, conn.url_template_options);
        # an app without own options has an empty entry
        if (exists conn.rest_options) {
            armap{appname} = conn.rest_options;
        }
    }

    #! Sets an entry of a map of the module, or removes it if the value is missing or empty
    private:internal static setMapEntry(reference m, string key, auto value) {
        if (value.val()) {
            m{key} = value;
        } else {
            remove m{key};
        }
    }

    #! Makes an app pending again whose load was stopped or failed; does nothing if another thread starts the app
    /** The next start loads the app again, which gives the module the actions again; it does this first if the end of
        the failed start left it to this one.  This is one step for other threads, as they need the lock for a step of
        their own; it waits for a step that another thread has begun.  The entry of @ref app_loads goes last: if this
        is interrupted, the next start does it again
    */
    private:internal static restorePendingApp(string app) {
        TypeScriptActionInterface::dropEndedMarks(app);
        int tid = gettid();
        bool locked = True;
        app_init_lock.lock();
        on_exit if (locked) {
            app_init_lock.unlock();
        }
        while (True) {
            TypeScriptActionInterface::dropEndedMarksLocked(app);
            *int owner = app_changes{app} ?? (map $1, action_stores{app}.iterator(), $1 != tid)[0];
            if (!owner || owner == tid) {
                break;
            }
            app_init_cond.wait(app_init_lock);
        }
        if ((app_init_inprogress{app} ?? tid) == tid && (*hash<auto> load = app_loads{app})) {
            # not if the app was removed since
            if (load.removals == (app_removal_counts{app} ?? 0)) {
                appmap{app} = load.info;
                # an action that other code registered for the app stays
                map remove actionmap{app}{$1.key}, actionmap{app}.pairIterator(), $1.value.loaded;
            }
            remove app_loads{app};
        }
        locked = False;
        app_init_lock.unlock();
    }

    #! Returns False if the app was removed since this thread's start of it began
    private:internal static bool isCurrentStart(string app) {
        *int removals = AppStartHelper::getRemovals(app);
        return !exists removals || removals == (app_removal_counts{app} ?? 0);
    }

    #! Refuses the start of an app that was removed since the start began
    /** Called in a step (see AppChangeHelper), so that the answer holds until the step ends

        @throw APP-START-OVERTAKEN the app was removed
    */
    private:internal static checkCurrentStart(string app) {
        if (!TypeScriptActionInterface::isCurrentStart(app)) {
            throw "APP-START-OVERTAKEN", sprintf("app %y was removed while it started; this start registered nothing",
                app);
        }
    }

    #! Counts a removal of an app: a start of it that runs registers nothing any more
    /** @param app the app
        @param known an app with the name was registered: its waiting actions go with it.  Both are one step for other
        threads: an entry that is taken out before belongs to the app of the old count; see restoreWaitingAction()
    */
    private:internal static countRemoval(string app, bool known) {
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        app_removal_counts{app} = (app_removal_counts{app} ?? 0) + 1;
        if (known) {
            remove actionmap{app};
            remove host_actions{app};
        }
    }

    #! Begins a step that changes the registration of an app; waits for a step of another thread (see AppChangeHelper)
    /** It also waits for a thread that is about to store an action of the app, until the catalogue has the action.  It
        does not wait for the change listeners that the catalogue calls then on that thread: the caller can hold a lock
        that one of them needs, such as that of a JavaScript program

        @param app the app
        @param owner the object that the step belongs to

        @return @ref False if this thread is in such a step already
    */
    private:internal static bool beginAppChange(string app, object owner) {
        TypeScriptActionInterface::dropEndedMarks(app);
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        while (True) {
            TypeScriptActionInterface::dropEndedMarksLocked(app);
            *int tid = app_changes{app} ?? (map $1, action_stores{app}.iterator(), $1 != gettid())[0];
            if (!tid) {
                break;
            }
            if (tid == gettid()) {
                return False;
            }
            app_init_cond.wait(app_init_lock);
        }
        app_mark_owners.change{app} := owner;
        app_changes{app} = gettid();
        return True;
    }

    #! Removes the marks of an app that nothing belongs to any more
    /** The call that sets a mark removes it at its end.  The mark of a call that has ended does not count: a thread
        that uses the app later does not wait for it, and does not take it for its own.

        Also called before a section that calls dropEndedMarksLocked(): an error which that call raises for a caller can
        be raised here, where the lock is not held
    */
    private:internal static dropEndedMarks(string app) {
        if (!(map 1, app_mark_owners.iterator(), $1.hasKey(app))) {
            return;
        }
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        TypeScriptActionInterface::dropEndedMarksLocked(app);
    }

    #! Removes the marks of an app that nothing belongs to any more; called with @ref app_init_lock held
    /** A thread that waits for a mark calls it each time before it looks at the marks: the call that set the mark can
        have ended meanwhile.  The objects have no destructor, and nothing else is called here
    */
    private:internal static dropEndedMarksLocked(string app) {
        bool ended = False;
        # only if a mark is removed, and also if a stop of this thread ends the loop then
        on_exit if (ended) {
            app_init_cond.broadcast();
        }
        foreach string mark in (keys app_mark_owners) {
            if (app_mark_owners{mark}.hasKey(app) && !app_mark_owners{mark}{app}.valid) {
                ended = True;
                switch (mark) {
                    case "start": remove app_init_inprogress{app}; break;
                    case "removal": remove app_removals{app}; break;
                    case "change": remove app_changes{app}; break;
                }
                remove app_mark_owners{mark}{app};
            }
        }
    }

    #! Begins to store an action that was taken out of the waiting ones, unless its app was removed since
    /** The check and the mark are one step for other threads.  A removal of the app that begins later waits until the
        action is stored; users of the app and other threads that store an action of it do not.  This call does not
        wait: a thread that removes the app can wait for this one, in a listener of the catalogue.  No other step of an
        app that has started runs beside the first use of an action

        @param app the app
        @param removals the number of removals of the app when the action was taken out; see takeAction()

        @return the number for endActionStore(), or @ref nothing if this thread is in a step of the app: no other thread
        removes it then

        @throw ACTION-OVERTAKEN the app was removed, or another thread is removing it
    */
    private:internal static *string beginActionStore(string app, int removals) {
        TypeScriptActionInterface::dropEndedMarks(app);
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        TypeScriptActionInterface::checkNotOvertaken(app, removals);
        if (app_changes{app}) {
            return;
        }
        string rv = (++action_store_count).toString();
        action_stores{app}{rv} = gettid();
        return rv;
    }

    #! Raises an error if an app was removed, or another thread is removing it; called with @ref app_init_lock held
    /** @param app the app
        @param removals the number of removals of the app when the caller took the action out; see takeAction()

        @throw ACTION-OVERTAKEN the app was removed, or another thread is removing it
    */
    private:internal static checkNotOvertaken(string app, int removals) {
        *int owner = app_changes{app};
        if (removals != (app_removal_counts{app} ?? 0) || (owner && owner != gettid())) {
            throw ActionOvertakenError, sprintf("app %y was removed while an action of it was registered", app);
        }
    }

    #! Ends what beginActionStore() began; called again when it has ended, it does nothing
    private:internal static endActionStore(string app, string num) {
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        if (action_stores{app}{num}) {
            remove action_stores{app}{num};
            if (!action_stores{app}) {
                remove action_stores{app};
            }
            app_init_cond.broadcast();
        }
    }

    #! Ends a step that changes the registration of an app
    private:internal static endAppChange(string app) {
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        if (app_changes{app} == gettid()) {
            remove app_changes{app};
            remove app_mark_owners.change{app};
        }
        app_init_cond.broadcast();
    }

    #! Loads a REST schema, caching its source under a bounded digest of its location and allowed paths
    /** @param appname the app name used when filtering the schema and applying type overrides
        @param schema_loc the schema location accepted by FileLocationHandler
        @param schema_opts options passed to RestSchemaLoader::fromString()
        @param paths allowed paths with optional HTTP method suffixes, such as \c /lists:GET; empty or absent means
        no filtering
        @param type_overrides type overrides applied after loading the schema
        @return the schema validator with the requested filtering and type overrides
        @throw FILE-OPEN2-ERROR a required source or cache file cannot be opened
        @throw INVALID-HTTP-METHOD an allowed path contains an unsupported HTTP method
        @throw INVALID-SCHEMA the source is not a valid REST schema
        @note Path order and duplicates share a cache entry. Legacy cache filenames are ignored and regenerated.
        Validator options and type overrides are applied on every load and are not part of the cached source.
        @par Example
        @code{.py}
AbstractRestSchemaValidator schema = TypeScriptActionInterface::getRestSchema("Mailchimp",
    "/opt/qorus/app-schemas/mailchimp/schema.json", NOTHING, ("/lists:GET",), NOTHING);
        @endcode

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the schema is read
        from a host location and cached in the process-wide schema cache
    */
    static AbstractRestSchemaValidator getRestSchema(string appname, string schema_loc, *hash<auto> schema_opts,
            *list<auto> paths, *hash<auto> type_overrides) [dom=PROCESS_CONTROL] {
        # the location is the caller's input, also when the schema is in the cache (issue #290)
        TypeScriptActionInterface::checkCallerLocation("schema_loc", schema_loc);
        # host files and the process-wide cache (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("load a REST schema for the TypeScript action interface");
        return TypeScriptActionInterface::getRestSchemaUnchecked(appname, schema_loc, schema_opts, paths,
            type_overrides);
    }

    #! The unchecked implementation of getRestSchema(), for the module's own code
    private:internal static AbstractRestSchemaValidator getRestSchemaUnchecked(string appname, string schema_loc,
            *hash<auto> schema_opts, *list<auto> paths, *hash<auto> type_overrides) {
        # Hash both inputs to keep the basename bounded even for long snapshot locations.
        # Allowed paths form a set; JSON preserves boundaries even when paths contain commas.
        hash<string, bool> path_set = {};
        foreach string path in (paths) {
            path_set{path} = True;
        }
        list<string> canonical_paths = sort(keys path_set);
        string filename = sprintf("schema-%s.yaml", make_json((schema_loc, canonical_paths)).toSHA256());
        bool store_in_cache;
        *string schema_source = TypeScriptActionInterface::getCachedSchema(\store_in_cache, filename);
        if (!schema_source) {
            schema_source = FileLocationHandler::getTextFileFromLocation(schema_loc);
            if (paths) {
                # Note: path optimization currently only works for Swagger 2.0 schemas
                schema_source = TypeScriptActionInterface::getOptimizedSchema(appname, schema_source, paths);
            }
        }

        # Auto-detect schema type (Swagger 2.0 vs OpenAPI 3.0) and format (JSON vs YAML)
        AbstractRestSchemaValidator schema = RestSchemaLoader::fromString(schema_source, NOTHING, schema_opts);

        if (store_in_cache) {
            TypeScriptActionInterface::cacheSchema(filename, schema_source);
        }
        if (type_overrides) {
            TypeScriptActionInterface::overrideTypes(appname, schema, type_overrides);
        }
        return schema;
    }

    private:internal static string getOptimizedSchema(string app, string schema_source, list<auto> paths) {
        string ser = SwaggerLoader::detectSourceEncoding(schema_source);
        hash<auto> h = SwaggerLoader::parseSchemaSource(schema_source, ser);
        # prepare paths: path -> method -> True
        hash<string, hash<string, bool>> pmap;
        foreach string path in (paths) {
            path =~ s/^\///;
            list<string> l = path.split(":", /* with_separator */ False, /* keep_trailing_empty */ True);
            string m;
            if (l.size() == 2) {
                m = (pop l).upr();
                if (!RestSchemaDataProvider::HttpMethods{m}) {
                    throw "INVALID-HTTP-METHOD", sprintf("Method %y is unknown; expecting one of: %y", m,
                        keys RestSchemaDataProvider::HttpMethods);
                }
            }
            string p = l.join("/");
            # normalize variables to {x}
            if (softlist<string> vars = (p =~ x/(\{[^\}]*\})/g)) {
                map p = replace(p, $1, "{x}"), vars;
            }
            pmap{p}{m ? m.lwr() : "*"} = True;
        }
        #printf("pmap: %N\n", pmap);

        # remove unneeded paths
        foreach hash<auto> i in (h.paths.pairIterator()) {
            string path = i.key;
            # remove leading slash
            path =~ s/^\///;
            # normalize variables to {x}
            if (softlist<string> vars = (path =~ x/(\{[^\}]*\})/g)) {
                map path = replace(path, $1, "{x}"), vars;
            }
            *hash<string, bool> mmap = pmap{path};
            if (!mmap) {
                remove h.paths{i.key};
                #printf("Removed path %y\n", i.key);
                continue;
            }
            #printf("Removing %y from path %y; leaving: %y\n", keys (i.value - keys mmap), i.key, keys mmap);
            if (!mmap."*") {
                h.paths{i.key} = i.value{keys mmap + ("parameters",)};
            }
        }

        # map all types referenced
        if (h.definitions) {
            hash<string, bool> tmap;
            foreach hash<auto> i in (h.paths.pairIterator()) {
                foreach hash<auto> j in (i.value.pairIterator()) {
                    if (j.key == "parameters") {
                        map TypeScriptActionInterface::scanType($1, \tmap, h.definitions), j.value,
                            exists ($1.schema."$ref" ?? $1.schema.items."$ref");
                        continue;
                    }
                    map TypeScriptActionInterface::scanType($1, \tmap, h.definitions), j.value.parameters,
                        exists ($1.schema."$ref" ?? $1.schema.items."$ref");
                    map TypeScriptActionInterface::scanType($1, \tmap, h.definitions), j.value.responses.iterator(),
                        exists ($1.schema."$ref" ?? $1.schema.items."$ref");
                }
            }

            #printf("tmap: %N\n", tmap);
            # remove unreferenced types
            h.definitions = h.definitions{keys tmap} ?? {};
        }

        int old_size = schema_source.size();
        schema_source = ser == "yaml" ? make_yaml(h) : make_json(h);
        int new_size = schema_source.size();

        #printf("%s: compressed schema; old size: %d bytes new size: %d bytes (%f %% reduction)\n", app, old_size,
        #    new_size, (new_size - old_size) / old_size.toFloat() * 100.0);

        return schema_source;
    }

    #! Prepares the actions and the provider of an app's tables
    private:internal static prepareRecordBasedActions(hash<AppInfo> info, reference<hash<AppStartInfo>> start) {
        list<hash<DataProviderActionInfo>> actions = ();
        # option function map; type -> function map
        hash<string, hash<string, hash<auto>>> ofmap;
        hash<DataProviderInfo> prov_info = TypeScriptActionRecordBasedDataProvider::getDataProviderInfo(info, \ofmap);
        if (info.search_records) {
            string desc = sprintf("Search for matching records in the given table in app %y", info.app.name);
            push actions, <DataProviderActionInfo>{
                "app": info.app.name,
                "action": "search",
                "display_name": "Search Records",
                "short_desc": desc,
                "desc": desc,
                "action_code": DPAT_FIND,
                "path": "tables/{table}",
                "path_vars": {
                    "table": TablePathVar,
                },
                "groups": ("Record-Based",),
                "data_dependent_options": True,
                "data_provider_info": prov_info,
            };
            desc = sprintf("Search for a single matching record in the given table in app %y", info.app.name);
            push actions, <DataProviderActionInfo>{
                "app": info.app.name,
                "action": "search-single",
                "display_name": "Find a Single Record",
                "short_desc": desc,
                "desc": desc,
                "action_code": DPAT_FIND_SINGLE,
                "path": "tables/{table}",
                "path_vars": {
                    "table": TablePathVar,
                },
                "groups": ("Record-Based",),
                "data_dependent_options": True,
                "data_provider_info": prov_info,
            };
        }
        if (info.create_records) {
            string desc = sprintf("Create new records in the given table in app %y", info.app.name);
            push actions, <DataProviderActionInfo>{
                "app": info.app.name,
                "action": "create",
                "display_name": "Create Records",
                "short_desc": desc,
                "desc": desc,
                "action_code": DPAT_CREATE,
                "path": "tables/{table}",
                "path_vars": {
                    "table": TablePathVar,
                },
                "groups": ("Record-Based",),
                "data_dependent_options": True,
                "data_provider_info": prov_info,
            };
        }
        if (info.update_records) {
            string desc = sprintf("Update existing records in the given table in app %y", info.app.name);
            push actions, <DataProviderActionInfo>{
                "app": info.app.name,
                "action": "update",
                "display_name": "Update Records",
                "short_desc": desc,
                "desc": desc,
                "action_code": DPAT_UPDATE,
                "path": "tables/{table}",
                "path_vars": {
                    "table": TablePathVar,
                },
                "groups": ("Record-Based",),
                "data_dependent_options": True,
                "data_provider_info": prov_info,
            };
        }
        if (info.upsert_records) {
            string desc = sprintf("Upsert records in the given table in app %y", info.app.name);
            push actions, <DataProviderActionInfo>{
                "app": info.app.name,
                "action": "upsert",
                "display_name": "Upsert Records",
                "short_desc": desc,
                "desc": desc,
                "action_code": DPAT_UPSERT,
                "path": "tables/{table}",
                "path_vars": {
                    "table": TablePathVar,
                },
                "groups": ("Record-Based",),
                "data_dependent_options": True,
                "data_provider_info": prov_info,
            };
        }
        if (info.delete_records) {
            string desc = sprintf("Delete records from the given table in app %y", info.app.name);
            push actions, <DataProviderActionInfo>{
                "app": info.app.name,
                "action": "delete",
                "display_name": "Delete Records",
                "short_desc": desc,
                "desc": desc,
                "action_code": DPAT_DELETE,
                "path": "tables/{table}",
                "path_vars": {
                    "table": TablePathVar,
                },
                "groups": ("Record-Based",),
                "data_dependent_options": True,
                "data_provider_info": prov_info,
            };
        }
        if (!actions) {
            throw "APP-ERROR", sprintf("App %y is a record-based app but has no record-based actions", info.app.name);
        }
        ActionFunctionContext fctx(info.app.name, "tables", info.pool);
        # Pre-register option functions in acmap so the proxy child process has them;
        # uses copies of ofmap values so the original stays intact for setConnection()
        {
            hash<auto> action_ctx += {
                "app": info.app.name,
                "action": "tables",
            };
            foreach hash<auto> i in (ofmap.pairIterator()) {
                foreach hash<auto> j in (i.value.pairIterator()) {
                    if (!j.value) {
                        continue;
                    }
                    string key = i.key + "_options_" + j.key;
                    hash<auto> fmap_copy = j.value;
                    TypeScriptActionInterface::getOptionFunctionsUnchecked(\action_ctx, fctx, key, \fmap_copy);
                }
            }
        }
        start.actions = actions;
        AppStartHelper::setInfo(info);
        start.tables = new TypeScriptActionTablesDataProvider(fctx, prov_info, ofmap);
    }

    static scanType(hash<auto> h, reference<hash<string, bool>> tmap, *hash<auto> definitions, *string name) {
        if (exists (*string ref = ((h."$ref" ?? h.schema."$ref" ?? h.items."$ref" ?? h.additionalProperties."$ref"
            ?? h.additionalProperties.items."$ref")
            =~ x/^#\/definitions\/(.*)/)[0])) {
            if (!tmap{ref}) {
                TypeScriptActionInterface::addReference(ref, \tmap, definitions);
            }
        }
        map TypeScriptActionInterface::scanType($1, \tmap, definitions), h.allOf;
        map TypeScriptActionInterface::scanType($1, \tmap, definitions), h.anyOf;
        map TypeScriptActionInterface::scanType($1, \tmap, definitions), h.properties.iterator();
    }

    # Used by external code to add child data providers to an app
    static registerAppChildDataProvider(string app, AbstractDataProvider prov) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register a child provider of an app of the TypeScript action "
            "interface");
        TypeScriptActionInterface::initAppUnchecked(app);
        TypeScriptActionAppDataProvider parent = TypeScriptActionInterface::getSharedAppDataProvider(app);
        TsaiProcessState::Internal.appRegisterChild(parent, prov.getName(), prov);
    }

    # Used by external code to add child data providers to an app
    static bool tryRegisterAppChildDataProvider(string app, AbstractDataProvider prov) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register a child provider of an app of the TypeScript action "
            "interface");
        try {
            registerAppChildDataProvider(app, prov);
            return True;
        } catch (hash<ExceptionInfo> ex) {
            TSAI::warn("Failed to register child provider of app %y: %s", app, TSAI::getErrorLine(ex));
        }
        return False;
    }

    # Used by external code to revert adding child data providers to an app
    static *AbstractDataProvider deregisterAppChildDataProvider(string app, string child) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("deregister a child provider of an app of the TypeScript action "
            "interface");
        TypeScriptActionAppDataProvider parent = TypeScriptActionInterface::getSharedAppDataProvider(app);
        return TsaiProcessState::Internal.appDeregisterChild(parent, child);
    }

    static addReference(string ref, reference<hash<string, bool>> tmap, *hash<auto> definitions) {
        tmap{ref} = True;
        *hash<auto> rh = definitions{ref};
        if (!rh) {
            throw "REFERENCE-ERROR", sprintf("Cannot find reference to type %y", ref);
        }
        foreach string type in ("allOf", "anyOf") {
            if (rh{type}) {
                map TypeScriptActionInterface::scanType($1, \tmap, definitions), rh{type};
            }
        }

        map TypeScriptActionInterface::scanType($1, \tmap, definitions), rh.properties.iterator();
    }

    static scanType(*list<auto> l, reference<hash<string, bool>> tmap, *hash<auto> definitions) {
        map TypeScriptActionInterface::scanType($1, \tmap, definitions), l;
    }

    private:internal static cacheSchema(string filename, *string schema_source) {
        # the process environment is read rather than ENV, which holds the environment of the process when it
        # started
        *string dir;
        if (!(dir = getenv("QORE_V8_CACHE_DIR")).val() || !is_writable(dir)) {
            return;
        }
        string path = sprintf("%s/%s", dir, filename);
        File f();
        f.open2(path, O_CREAT | O_TRUNC | O_WRONLY);
        f.write(schema_source);
        #printf("Cached schema for %y (%d bytes)\n", filename, schema_source.size());
    }

    private:internal static *string getCachedSchema(reference<bool> store_in_cache, string filename) {
        *string dir;
        if (!(dir = getenv("QORE_V8_CACHE_DIR")).val() || getenv("QORE_V8_DISABLE_CACHE")) {
            return;
        }
        if (!is_dir(dir) && mkdir(dir, 0755, True)) {
            return;
        }
        string path = sprintf("%s/%s", dir, filename);
        if (is_readable(path) && (*hash<StatInfo> info = hstat(path)).size) {
            #printf("Returning %y from cache (%d bytes)\n", filename, info.size);
            return File::readTextFile(path);
        }
        store_in_cache = True;
    }

    static registerAction(hash<auto> action, JavaScriptProgramPool pool) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register an action in the TypeScript action interface");
        TypeScriptActionInterface::registerActionUnchecked(action, pool, True);
    }

    #! The unchecked implementation of registerAction(), for the module's own code
    /** @param action the action
        @param pool the program pool of the action
        @param host the action is registered by the host's own code, not by the code of an app or a script
    */
    private:internal static registerActionUnchecked(hash<auto> action, JavaScriptProgramPool pool,
            bool host = False) {
        if (action.app.typeCode() != NT_STRING || !action.app.val()
                || action.action.typeCode() != NT_STRING
                || !action.action.val()) {
            throw "TYPESCRIPT-ACTION-ERROR", sprintf(
                "action app/action identity must contain non-empty strings; got %y/%y",
                action.app, action.action);
        }
        if (_pool_clone_mode) {
            TypeScriptActionInterface::normalizeProviderSchemaVersion(\action,
                "action", action.app + "/" + action.action);
            # In clone mode, only extract async call closures; skip all global state registration
            captureActionClosures(action, pool);
            return;
        }
        # the undo of an app that is left out removes the actions of this app only, so it cannot add one to another app
        if (DynamicAppContextHelper::optional() && action.app != DynamicAppContextHelper::getName()) {
            throw "TYPESCRIPT-ACTION-ERROR", sprintf("app %y cannot register action %y of app %y: an app can register "
                "only its own actions", DynamicAppContextHelper::getName(), action.action, action.app);
        }
        TypeScriptActionInterface::rememberDiscoveryIdentity(action.app,
            action.action);
        on_error defer_thread_cancel(\TypeScriptActionInterface::reportActionFailure(), action.app, action.action, $1);
        TypeScriptActionInterface::normalizeProviderSchemaVersion(\action,
            "action", action.app + "/" + action.action);
        hash<ActionInfo> info = <ActionInfo>{
            "action": action,
            "pool": pool,
            "host": host,
        };
        # register the action immediately if the app has already been registered
        if (initmap{action.app}) {
            *hash<ActionInfo> pending = TypeScriptActionInterface::takeAction(action.app, action.action);
            on_error if (pending) {
                defer_thread_cancel(\TypeScriptActionInterface::restoreWaitingAction(), action.app, action.action,
                    pending);
            }
            TypeScriptActionInterface::registerActionIntern(info, False, exists pending);
            defer_thread_cancel(\TypeScriptActionInterface::removeEmptyActionMap(), action.app);
            return;
        }
        if (CompletingPendingAppHelper::get() && AppStartHelper::isStarting(action.app)) {
            # an app that its start loads gives the catalogue its actions when it is registered there
            AppChangeHelper ach(action.app);
            TypeScriptActionInterface::checkCurrentStart(action.app);
            info.loaded = True;
            if (TypeScriptActionInterface::enterAction(action.app, action.action, info) === 0) {
                TSAI::warn("app %y: the action %y of the app's code is not used, as other code registered an action "
                    "with the name first", action.app, action.action);
            }
            return;
        }
        # the app can start in another thread, or in a listener of the catalogue, at any time: the start leaves the
        # action to this thread, which completes the registration also if the app has started meanwhile
        TypeScriptActionInterface::handOverAction(action.app, action.action, info);
    }

    #! Enters an action that waits for its first use
    /** The check and the entry are one step for other threads

        @param app the app
        @param action the action
        @param info the entry
        @param hand_over the caller gives the action to the catalogue; see handOverAction()

        @return the number of the caller's call if the caller has to give the action to the catalogue.  It does not if
        the app failed and is being removed from the catalogue: the next start of the app gives the action to it.
        0 if nothing was entered: the app's code is being loaded, and other code registered an action with the name
        first, which stays.  An error would end this start of the app and each later one

        @throw APP-ERROR the action waits already
    */
    private:internal static *int enterAction(string app, string action, hash<ActionInfo> info, *bool hand_over) {
        TypeScriptActionInterface::dropEndedMarks(app);
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        if (*hash<ActionInfo> other = actionmap{app}{action}) {
            if (info.loaded && !other.loaded) {
                return 0;
            }
            throw "APP-ERROR", sprintf("Application %y action %y is already pending", app, action);
        }
        if (hand_over && !app_removals{app}) {
            info.owner = ++action_hand_overs;
        }
        actionmap{app}{action} = info;
        return info.owner;
    }

    #! Takes the entry of an action that waits, if there is one, to register the action now
    /** @param app the app
        @param action the action
        @param first_use the catalogue uses the action, which it has, also if the thread that gave it to the catalogue
        has not returned from there

        @throw APP-ERROR a thread is giving the action to the catalogue, and this is not the first use
    */
    private:internal static *hash<ActionInfo> takeAction(string app, string action, *bool first_use) {
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        if (!first_use && exists actionmap{app}{action}.owner) {
            throw "APP-ERROR", sprintf("Application %y action %y is already pending", app, action);
        }
        if (*hash<ActionInfo> info = remove actionmap{app}{action}) {
            info.removals = app_removal_counts{app} ?? 0;
            return info;
        }
    }

    #! Makes the caller the one that gives an action to the catalogue
    /** @return the number of the caller's call, or @ref nothing if the catalogue has the action, or another call is
        giving it to the catalogue
    */
    private:internal static *int claimAction(string app, string action) {
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        *hash<ActionInfo> info = actionmap{app}{action};
        if (!info || info.waiting || exists info.owner) {
            return;
        }
        return actionmap{app}{action}.owner = ++action_hand_overs;
    }

    #! Registers an action as waiting in the catalogue, unless the catalogue has it or a thread is giving it to it
    /** Called in the last step of a start
    */
    private:internal static registerWaitingAction(string app, string action) {
        TypeScriptActionInterface::handOverAction(app, action);
    }

    #! Gives an action to the catalogue, which registers it when it is first used
    /** Nothing is done if the catalogue has the action, or another call gives it to the catalogue; see enterAction()
        and claimAction().

        No lock is held: the catalogue calls its change listeners on this thread, and one can start the app.  The
        catalogue takes a waiting action for an app that waits and for one that is registered: it makes no difference
        if the app starts or is removed meanwhile.  A stop of the thread takes effect after the call, so that an error
        says that the catalogue does not have the action; also a start that a listener makes there is not stopped

        @param app the app
        @param action the action
        @param info the entry of a new action.  Without it, the action has an entry already, which stays if the
        catalogue refuses the action: the next start tries it again
    */
    private:internal static handOverAction(string app, string action, *hash<ActionInfo> info) {
        # the number of the call, which the action's entry has; what takes it away again is set up before
        *int owner;
        bool accepted = False;
        on_exit if (owner) {
            defer_thread_cancel(\TypeScriptActionInterface::endHandOver(), app, action, owner, accepted, !info);
        }
        code init = sub () {
            TypeScriptActionInterface::initAppActionUnchecked(app, action, True);
        };
        owner = info ? TypeScriptActionInterface::enterAction(app, action, info, True)
            : TypeScriptActionInterface::claimAction(app, action);
        if (!owner) {
            return;
        }
        defer_thread_cancel(\DataProviderActionCatalog::registerPendingAppAction(), app, action, init);
        accepted = True;
    }

    #! Ends the call that gave an action to the catalogue; see handOverAction()
    /** The catalogue can have used the action already: then it has no entry any more, or one without an owner.  If the
        app failed meanwhile, it is taken out of the catalogue here
    */
    private:internal static endHandOver(string app, string action, int owner, bool accepted, bool keep) {
        # also if the entry is gone: the failed app can wait for the end of this call
        on_exit TypeScriptActionInterface::removeLateApp(app);
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        if (actionmap{app}{action}.owner == owner) {
            if (accepted || keep) {
                actionmap{app}{action}.waiting = accepted;
                remove actionmap{app}{action}.owner;
            } else {
                remove actionmap{app}{action};
            }
        }
        if (!actionmap{app}) {
            remove actionmap{app};
        }
    }

    #! Removes the map of an app's waiting actions if it is empty
    private:internal static removeEmptyActionMap(string app) {
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        if (!actionmap{app}) {
            remove actionmap{app};
        }
    }

    #! Registers an action in the catalogue
    /** @param info the action
        @param first_use the action waited for its first use: it is registered only if its app was not removed since
        it was taken out of the waiting ones
        @param replaces the action replaces a waiting one, which the caller puts back after an error; the caller
        reports the error then

        @throw ACTION-OVERTAKEN the app was removed, and can be registered again as a newer version; only with
        \a first_use
    */
    private:internal static registerActionIntern(hash<ActionInfo> info, bool first_use, bool replaces = False) {
        hash<auto> action = info.action;
        on_error {
            if (!replaces && $1.err != ActionOvertakenError) {
                defer_thread_cancel(\TypeScriptActionInterface::reportActionFailure(), action.app, action.action, $1);
            }
            rethrow $1.err, sprintf("%s (while registering action %y for app %y)", $1.desc, action.action,
                action.app), $1.arg;
        }
        TypeScriptActionInterface::checkAppSchemaError(action.app);
        TypeScriptActionInterface::convertDataTerms(\action);
        # the action is registered with its provider or not at all: a provider that stayed without its action would
        # refuse each later registration of the action.  Only the provider of this call is removed
        *hash<auto> registered;
        ActionStoreOwner owner();
        # an action that code registered in the catalogue directly has no provider here
        bool known = TypeScriptActionInterface::isActionRegistered(action.app, action.action);
        on_error defer_thread_cancel(\TypeScriptActionInterface::removeActionProvider(), action.app, action.action,
            registered, owner, known);
        TypeScriptActionInterface::generateDataProvider(\action, info.pool, \registered,
            first_use ? info.removals : NOTHING);
        # the app is not removed between the check and the store: what the catalogue does there needs no lock that a
        # removing thread can hold, if it has its worker; see design/lazy-app-loading.md
        *ActionStoreHelper ash = first_use ? new ActionStoreHelper(action.app, info.removals) : NOTHING;
        # the record is made before the catalogue stores the action
        hash<auto> old = defer_thread_cancel(\TypeScriptActionInterface::setHostAction(), action.app, action.action,
            info.host);
        on_error defer_thread_cancel(\TypeScriptActionInterface::restoreHostAction(), action.app, action.action, old,
            owner, known);
        hash<DataProviderActionInfo> action_info = cast<hash<DataProviderActionInfo>>(action);
        if (ash) {
            ash.registerAction(owner, action_info);
        } else {
            owner.registerAction(action_info);
        }
    }

    #! Returns True if the catalogue has stored the action of a registration that raised an error
    /** A stop of the thread, or an error in the delivery, can come after the store.  The name alone does not say it:
        the catalogue refuses the action if other code registered one with the name there directly

        @param app the app
        @param action the action
        @param owner the owner of the registration
        @param known the catalogue had an action with the name before the registration; used only if the catalogue has
        not called the owner
    */
    private:internal static bool isActionStored(string app, string action, ActionStoreOwner owner, bool known) {
        return owner.isStored() ?? (!known && TypeScriptActionInterface::isActionRegistered(app, action));
    }

    #! Records if an action that is registered was registered by the host's own code
    /** @return what was recorded before, for restoreHostAction()
    */
    private:internal static hash<auto> setHostAction(string app, string action, bool host) {
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        hash<auto> rv = {
            "host": host_actions{app}{action} ?? False,
            "removals": app_removal_counts{app} ?? 0,
        };
        TypeScriptActionInterface::storeHostAction(app, action, host);
        return rv;
    }

    #! Records what was recorded before an action that could not be registered
    /** The record stays if the error came after the action was stored.  If the app was removed since, the record is
        that of a newer version, and stays, too
    */
    private:internal static restoreHostAction(string app, string action, hash<auto> old, ActionStoreOwner owner,
            bool known) {
        if (TypeScriptActionInterface::isActionStored(app, action, owner, known)) {
            return;
        }
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        if (old.removals == (app_removal_counts{app} ?? 0)) {
            TypeScriptActionInterface::storeHostAction(app, action, old.host);
        }
    }

    #! Changes @ref host_actions; called with @ref app_init_lock held
    private:internal static storeHostAction(string app, string action, bool host) {
        if (host) {
            host_actions{app}{action} = True;
        } else if (host_actions{app}{action}) {
            remove host_actions{app}{action};
            if (!host_actions{app}) {
                remove host_actions{app};
            }
        }
    }

    #! Returns True if the registered action with the name was registered by the host's own code
    /** The functions of such an action exist only in the host's program.  A program that loads the app's code can have
        an action of the app's own with the name, whose functions are not those of the registered one
    */
    private:internal static bool isHostAction(string app, string action) {
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        return host_actions{app}{action} ?? False;
    }

    #! Reports that an action could not be registered
    /** An action that a stop met after it was stored is registered, and did not fail.  If another action with the name
        waits or is registered, the error is that of a second registration: only its caller gets it, and the action
        that is there has not failed
    */
    private:internal static reportActionFailure(string app, string action, hash<ExceptionInfo> ex) {
        if (actionmap{app}{action} || TypeScriptActionInterface::isActionRegistered(app, action)) {
            return;
        }
        DataProviderActionCatalog::reportInitializationFailure("action", app, action, ex,
            TypeScriptActionInterface::getModulePath());
    }

    #! Returns True if an error is that of a caller that was stopped or that reached a limit of its sandbox
    private:internal static bool isStopOrLimitError(hash<ExceptionInfo> ex) {
        return ex.err =~ /^(THREAD-CANCELLED|PROGRAM-INTERRUPTED|SANDBOX-.*|.*-LIMIT.*)$/;
    }

    #! Registers an action as waiting again after its registration failed
    /** An action that a stop met after it was stored is registered, and does not wait: the next use would register it
        again, which its provider refuses
    */
    private:internal static restoreWaitingAction(string app, string action, hash<ActionInfo> info) {
        if (TypeScriptActionInterface::isActionRegistered(app, action)) {
            TypeScriptActionInterface::removeEmptyActionMap(app);
            return;
        }
        # the catalogue had the action, also if the thread that gave it to the catalogue has not returned from there
        remove info.owner;
        info.waiting = True;
        app_init_lock.lock();
        on_exit app_init_lock.unlock();
        # an action of an app that was removed since does not come back: a newer version registers its own
        if (info.removals == (app_removal_counts{app} ?? 0) && !actionmap{app}{action}) {
            actionmap{app}{action} = info;
        }
    }

    #! Returns True if an action is registered in the catalogue; no app is started
    private:internal static bool isActionRegistered(string app, string action) {
        return exists (select DataProviderActionCatalog::getActionsNoInit(app), $1.action == action)[0];
    }

    #! Removes the provider of an action that could not be registered
    /** The provider stays if the error came after the action was stored.  The app can have been removed, and a newer
        version can have an action with the name: neither is looked up, as only what the call registered is removed

        @param app the app
        @param action the action
        @param registered what registerActionProvider() registered in the call, if anything
        @param owner the owner of the registration
        @param known for isActionStored()
    */
    private:internal static removeActionProvider(string app, string action, *hash<auto> registered,
            ActionStoreOwner owner, bool known) {
        if (!registered || TypeScriptActionInterface::isActionStored(app, action, owner, known)) {
            return;
        }
        TsaiProcessState::Internal.appDeregisterChild(registered.prov, action, registered.child);
    }

    #! Registers the provider of an action in the provider of its app
    /** @param app the app
        @param action the action
        @param child the provider of the action
        @param registered for removeActionProvider(): \c prov, the provider of the app, and \c child
        @param removals the number of removals of the app when an action was taken out for its first use: the provider is
        not registered in a newer version of the app

        @throw ACTION-OVERTAKEN the app was removed, or another thread is removing it
    */
    private:internal static registerActionProvider(string app, string action, TypeScriptActionDataProviderBase child,
            reference<*hash<auto>> registered, *int removals) {
        TypeScriptActionAppDataProvider prov = TypeScriptActionInterface::getSharedAppDataProvider(app);
        if (exists removals) {
            TypeScriptActionInterface::dropEndedMarks(app);
            # after the lookup: a newer version gets its provider after the removal was counted
            app_init_lock.lock();
            on_exit app_init_lock.unlock();
            TypeScriptActionInterface::checkNotOvertaken(app, removals);
        }
        registered = {
            "prov": prov,
            "child": child,
        };
        TsaiProcessState::Internal.appRegisterChild(prov, action, child);
        TSAI::debug("Registered provider/action %s/%s", prov.getName(), action);
    }

    #! Converts the \c processing and \c billing declarations of a JavaScript app or action to their records
    /** They arrive from JavaScript as plain hashes, and a member typed as a hashdecl takes only a hash of the hashdecl
        (qoretechnologies/qore#8376): they are converted with the keys and value types that
        @ref DataProvider::DataProviderProcessingInfo "DataProviderProcessingInfo" and
        @ref DataProvider::DataProviderBillingInfo "DataProviderBillingInfo" declare, so an unknown key or a value of
        another type is an error.

        \c billing.effective_date is a JavaScript \c Date, which the bridge converts to an absolute date, or an
        ISO-8601 string: a date and time with a UTC offset or \c Z (\c "2026-11-02T00:00:00Z",
        \c "2026-11-02T01:00:00+01:00") or a date alone (\c "2026-11-02"), which is midnight UTC, as for
        JavaScript's \c Date.

        @param h the declaration of the app or action, changed in place

        @throw TYPESCRIPT-ACTION-ERROR \c processing or \c billing is not an object, or \c effective_date is neither
        a \c Date nor such a string
        @throw HASHDECL-INIT-ERROR a declaration has a key that its record does not declare
        @throw RUNTIME-TYPE-ERROR a value has a type that its record does not accept
    */
    private:internal static convertDataTerms(reference<hash<auto>> h) {
        if (exists h.processing) {
            h.processing = cast<hash<DataProviderProcessingInfo>>(
                TypeScriptActionInterface::getDataTermsHash(h.processing, "processing"));
        }
        if (exists h.billing) {
            hash<auto> billing = TypeScriptActionInterface::getDataTermsHash(h.billing, "billing");
            if (exists billing.effective_date) {
                billing.effective_date = TypeScriptActionInterface::getDataTermsDate(billing.effective_date);
            }
            h.billing = cast<hash<DataProviderBillingInfo>>(billing);
        }
    }

    #! Returns the hash of a \c processing or \c billing declaration, or throws an error if it is not one
    private:internal static hash<auto> getDataTermsHash(auto v, string key) {
        if (v.typeCode() != NT_HASH) {
            throw "TYPESCRIPT-ACTION-ERROR", sprintf("%y must be an object; got type %y", key, v.type());
        }
        return v;
    }

    #! Returns the date of \c billing.effective_date: an absolute date or an ISO-8601 string (see convertDataTerms())
    private:internal static date getDataTermsDate(auto v) {
        switch (v.typeCode()) {
            case NT_DATE:
                if (!v.absolute()) {
                    throw "TYPESCRIPT-ACTION-ERROR", sprintf("\"billing.effective_date\" must be a point in time; got "
                        "the duration %y", v);
                }
                return v;
            case NT_STRING:
                # a date alone is midnight UTC, as for JavaScript's Date
                if (v =~ /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/) {
                    return date(v + "T00:00:00Z");
                }
                if (regex(v, DataTermsDateTimeRegex)) {
                    return date(v);
                }
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("\"billing.effective_date\" %y is not an ISO-8601 date or a "
                    "date and time with a UTC offset (ex: \"2026-11-02\" or \"2026-11-02T00:00:00Z\")", v);
        }
        throw "TYPESCRIPT-ACTION-ERROR", sprintf("\"billing.effective_date\" must be a Date or an ISO-8601 string; got "
            "type %y", v.type());
    }

    #! Returns the app of an action that is being registered
    /** The registration of an action needs its app, not the app's other actions.  The application getters of the
        catalogue complete the app: from here, they would register the next pending action inside the registration of
        this one, and that one the next, so that the depth of the stack would grow with the number of actions.  They
        are called only for an app that the catalogue has not registered yet, which registers it; then every nested
        registration finds it here.

        @throw APP-ERROR the app is not registered
    */
    private:internal static hash<DataProviderAppInfo> getAppForRegistration(string name) {
        foreach hash<DataProviderAppInfo> app in (DataProviderActionCatalog::getAllAppsNoInit()) {
            if (app.name == name) {
                return app;
            }
        }
        return DataProviderActionCatalog::getAppEx(name);
    }

    #! Returns the path to the data provider
    private:internal static generateDataProvider(reference<hash<auto>> action, JavaScriptProgramPool pool,
            reference<*hash<auto>> registered, *int removals) {
        # Normalize swagger_* aliases to openapi_* (openapi_* are the primary property names)
        if (action.swagger_schema) {
            action.openapi_schema = remove action.swagger_schema;
        }
        if (action.swagger_path) {
            action.openapi_path = remove action.swagger_path;
        }

        hash<DataProviderAppInfo> app;
        {
            on_error if (!TypeScriptActionInterface::isStopOrLimitError($1)) {
                rethrow "TYPESCRIPT-ACTION-ERROR", sprintf("Error registering action %y: %s: %s", action.action,
                    $1.err, $1.desc);
            }
            app = TypeScriptActionInterface::getAppForRegistration(action.app);
        }
        string appname = action.app.lwr();
        *AbstractRestSchemaValidator schema;
        if (exists (*string rest_schema = action.openapi_schema)) {
            schema = app_schema_schema_map{appname}{rest_schema};
            if (!schema) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y refers to unknown REST schema %y; "
                    "known schemas for this app: %y", app.name, action.action, rest_schema,
                    keys app_schema_schema_map{appname});
            }
        } else {
            if ((action.action_code == DPAT_API) && !action.api_function && app_schema_schema_map{appname}) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y API action %y has no 'api_function' attribute and "
                    "is missing the \"openapi_schema\" attribute; known schemas for this app: %y", app.name,
                    action.action, keys app_schema_schema_map{appname});
            }
            schema = app_schema_map{appname};
        }

        switch (action.action_code) {
            case DPAT_API: {
                TypeScriptActionInterface::generateApiDataProvider(app, \action, pool, schema, \registered, removals);
                break;
            }

            case DPAT_EVENT: {
                string type = TypeScriptActionInterface::generateEventDataProvider(app, \action, pool, schema,
                    \registered, removals);
                string actionname = action.action.lwr();
                if (!emap{appname}{actionname}) {
                    emap{appname}{actionname} = type;
                }
                break;
            }

            default:
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y action_code: %y is unsupported",
                    action.app, action.action, action.action_code);
        }
    }

    private:internal static string generateEventDataProvider(hash<DataProviderAppInfo> app,
            reference<hash<auto>> action,
            JavaScriptProgramPool pool, *AbstractRestSchemaValidator schema,
            reference<*hash<auto>> registered, *int removals) {
        ActionFunctionContext fctx(app.name, action.action, pool);
        # get event info
        string event_id;
        hash<DataProviderMessageInfo> event_info;
        {
            auto event = remove action.event_info;
            if (event.typeCode() != NT_HASH) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"event_info\" "
                    "attribute; got type %y; expecting \"hash\"", action.app, action.action,
                    event.fullType());
            }
            if (exists event.id) {
                if (event.id.typeCode() != NT_STRING) {
                    throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid "
                        "\"event_info.id\" attribute; got type %y; expecting \"string\"", action.app,
                        action.action, event.id.fullType());
                }
                event_id = event.id;
            } else {
                event_id = DefaultEventId;
            }
            if (event.desc.typeCode() != NT_STRING) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid "
                    "\"event_info.desc\" attribute; got type %y; expecting \"string\"", action.app,
                    action.action, event.desc.fullType());
            }
            on_error if (!TypeScriptActionInterface::isStopOrLimitError($1)) {
                rethrow "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"event_info\" "
                    "attribute: %s: %s", action.app, action.action, $1.err, $1.desc);
            }

            event_info = <DataProviderMessageInfo>{
                "desc": event.desc,
                "type": TypeScriptActionInterface::getType(
                    TypeScriptActionInterface::actionProviderSchemaPath(
                        app.name, action.action, "event"),
                    event.type, True, NOTHING, fctx),
            };
        }

        *date call_timeout = TypeScriptActionInterface::getCallTimeoutFor(remove action.io_timeout_secs,
            sprintf("app %y action %y", action.app, action.action));

        hash<AsyncCallInfo> get_dynamic_type;
        if (exists (auto c = remove action.get_dynamic_type)) {
            if (!c.callp()) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid "
                    "\"get_dynamic_type\" attribute; got type %y; expecting a callable value", action.app,
                    action.action, c.fullType());
            }
            get_dynamic_type = <AsyncCallInfo>{
                "app": action.app,
                "action": action.action,
                "type": "get_dynamic_type",
                "label": sprintf("Dynamic option type function for app %y action %y", action.app, action.action),
                "async_call": c,
                "to": call_timeout,
                "post_processing": \TypeScriptActionInterface::postProcessDynamicTypeInfo(),
            };
            # NOTE: all calls must be registered
            TsaiProcessState::registerAsyncCall(\get_dynamic_type, "app", app.name, action.action);
        }

        if (*hash<auto> opts = remove action.options) {
            action.options = TypeScriptActionInterface::getOptions(app, \action, opts, fctx);
        }
        *hash<AsyncCallInfo> get_example_event_data = TypeScriptActionInterface::tryGetAsyncAttribute(\action,
            "get_example_event_data", "example event data", pool, call_timeout, action.app, action.action);

        # whether the event function can run for single polls (see TenantActionRunner::startPoll())
        auto single_poll = remove action.single_poll;
        if (exists single_poll && single_poll.typeCode() != NT_BOOLEAN) {
            throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"single_poll\" attribute; got "
                "type %y; expecting \"bool\"", action.app, action.action, single_poll.fullType());
        }

        TypeScriptActionEventDataProviderBase child;

        string rv;
        if ((auto method = remove action.webhook_method).val()) {
            if (single_poll) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"single_poll\" attribute: a "
                    "webhook event cannot be polled", action.app, action.action);
            }
            if (method.typeCode() != NT_STRING) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"webhook_method\" "
                    "attribute; got type %y; expecting \"string\"", action.app, action.action,
                    method.fullType());
            }
            auto webhook_auth = remove action.webhook_auth;
            if (exists webhook_auth && (webhook_auth.typeCode() != NT_INT)) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"webhook_auth\" "
                    "attribute; expected \"int\"; got %y", action.app, action.action, webhook_auth.fullType());
            }
            auto webhook_perms = remove action.webhook_perms;
            if (exists webhook_perms) {
                int t = webhook_perms.typeCode();
                if (t == NT_STRING) {
                    webhook_perms = (webhook_perms,);
                } else if (t != NT_LIST) {
                    throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"webhook_perms\" "
                        "attribute; expected \"list\" or \"string\"; got %y", action.app, action.action,
                        webhook_perms.fullType());
                }
            }
            auto webhook_register_code = remove action.webhook_register;
            if (!webhook_register_code.callp()) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"webhook_register\" "
                    "attribute; got type %y; expecting a callable value", action.app, action.action,
                    webhook_register_code.fullType());
            }

            hash<AsyncCallInfo> webhook_register = <AsyncCallInfo>{
                "app": app.name,
                "action": action.action,
                "type": "webhook_register",
                "label": sprintf("Webhook registration function for app %y action %y", app.name, action.action),
                "async_call": webhook_register_code,
                "to": call_timeout,
            };

            auto webhook_deregister_code = remove action.webhook_deregister;
            if (!webhook_deregister_code.callp()) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"webhook_deregister\" "
                    "attribute; got type %y; expecting a callable value", action.app, action.action,
                    webhook_deregister_code.fullType());
            }

            hash<AsyncCallInfo> webhook_deregister = <AsyncCallInfo>{
                "app": app.name,
                "action": action.action,
                "type": "webhook_deregister",
                "label": sprintf("Webhook deregistration function for app %y action %y", app.name, action.action),
                "async_call": webhook_deregister_code,
                "to": call_timeout,
            };

            auto webhook_event_loc = remove action.webhook_event_loc;
            if (exists webhook_event_loc && (webhook_event_loc.typeCode() != NT_STRING)) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"webhook_event_loc\" "
                    "attribute; got type %y; expecting \"string\"", action.app, action.action,
                    webhook_event_loc.fullType());
            }

            auto webhook_echo_header = remove action.webhook_echo_header;
            if (exists webhook_echo_header && (webhook_echo_header.typeCode() != NT_STRING)) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"webhook_echo_header\" "
                    "attribute; got type %y; expecting \"string\"", action.app, action.action,
                    webhook_echo_header.fullType());
            }
            *softlist<auto> webhook_echo_body_keys = remove action.webhook_echo_body_keys;
            if (webhook_echo_body_keys && (webhook_echo_body_keys[0].typeCode() != NT_STRING)) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"webhook_echo_body_keys\" "
                    "attribute; got type %y; expecting \"list<string>\"", action.app, action.action,
                    webhook_echo_body_keys.fullType());
            }
            auto webhook_confirmation_key_loc = remove action.webhook_confirmation_key_loc;
            if (exists webhook_confirmation_key_loc && webhook_confirmation_key_loc.typeCode() != NT_STRING) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid "
                    "\"webhook_confirmation_key_loc\" attribute; got type %y; expecting \"string\"", action.app,
                    action.action, webhook_confirmation_key_loc.fullType());
            }
            auto webhook_confirmation_value = remove action.webhook_confirmation_value;
            auto webhook_confirmation_url_loc = remove action.webhook_confirmation_url_loc;
            if (exists webhook_confirmation_url_loc && webhook_confirmation_url_loc.typeCode() != NT_STRING) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid "
                    "\"webhook_confirmation_url_loc\" attribute; got type %y; expecting \"string\"", action.app,
                    action.action, webhook_confirmation_url_loc.fullType());
            }
            auto webhook_confirmation_method = remove action.webhook_confirmation_method;
            if (exists webhook_confirmation_method && webhook_confirmation_method.typeCode() != NT_STRING) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid "
                    "\"webhook_confirmation_method\" attribute; got type %y; expecting \"string\"", action.app,
                    action.action, webhook_confirmation_url_loc.fullType());
            }
            auto webhook_assume_json = remove action.webhook_assume_json;
            if (exists webhook_assume_json && (webhook_assume_json.typeCode() != NT_STRING)) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"webhook_assume_json\" "
                    "attribute; got type %y; expecting \"string\"", action.app, action.action,
                    webhook_assume_json.fullType());
            }
            auto webhook_single = remove action.webhook_single;
            if (exists webhook_single && (webhook_single.typeCode() != NT_BOOLEAN)) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"webhook_single\" "
                    "attribute; got type %y; expecting \"bool\"", action.app, action.action,
                    webhook_single.fullType());
            }
            *hash<AsyncCallInfo> format_event_data = TypeScriptActionInterface::tryGetAsyncAttribute(\action,
                "format_event_data", "format event data", pool, call_timeout, action.app, action.action);
            *hash<AsyncCallInfo> webhook_find = TypeScriptActionInterface::tryGetAsyncAttribute(\action,
                "webhook_find", "webhook search", pool,
                call_timeout && call_timeout < TypeScriptActionWebhookEventDataProvider::FindTimeout
                    ? call_timeout : TypeScriptActionWebhookEventDataProvider::FindTimeout,
                action.app, action.action);
            TsaiProcessState::registerAsyncCall(\webhook_register, "app", app.name, action.action);
            TsaiProcessState::registerAsyncCall(\webhook_deregister, "app", app.name, action.action);
            if (format_event_data) {
                TsaiProcessState::registerAsyncCall(\format_event_data, "app", app.name, action.action);
            }

            child = new TypeScriptActionWebhookEventDataProvider(action.action, event_id, event_info,
                get_example_event_data, get_dynamic_type, fctx, method, webhook_register, webhook_deregister,
                webhook_auth, webhook_perms, webhook_event_loc, webhook_echo_header, webhook_echo_body_keys,
                webhook_confirmation_key_loc, webhook_confirmation_value, webhook_confirmation_url_loc,
                webhook_confirmation_method, webhook_assume_json, format_event_data, webhook_single ?? False,
                webhook_find);
            rv = AES_WH_EVENT;
        } else {
            auto event_function = remove action.event_function;
            if (!event_function.callp()) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"event_function\" "
                    "attribute; got type %y; expecting a callable value", action.app, action.action,
                    event_function.fullType());
            }
            hash<AsyncCallInfo> event = <AsyncCallInfo>{
                "app": app.name,
                "action": action.action,
                "type": "event_function",
                "label": sprintf("Async event function for app %y action %y", app.name, action.action),
                "async_call": event_function,
                # an event function runs until its events are stopped
                "unlimited": True,
                "single_poll": single_poll ?? False,
            };
            TsaiProcessState::registerAsyncCall(\event, "app", app.name, action.action);
            child = new TypeScriptActionEventDataProvider(action.action, event_id, event_info, get_example_event_data,
                get_dynamic_type, fctx, event);
            rv = AES_JS_EVENT;
        }

        TypeScriptActionInterface::registerActionProvider(action.app, action.action, child, \registered, removals);

        action.action_val = event_id;
        action.path = "/" + action.action;
        return rv;
    }

    #! Extracts app-level async closures in pool clone mode without modifying global state
    /** This method must be kept in sync with registerApp(hash, pool) and prepareAppConnection().
        It captures all closures that would normally be registered during app registration:
        - Table/record closures: get_table_list, get_record_type, search_records, create_records,
          update_records, upsert_records, delete_records (direct app attributes)
        - REST modifier closures: post_auth (rest_modifiers.set_options_post_auth),
          post_auth_code (rest_modifiers.set_options_post_auth_code),
          conn_update (rest_modifiers.connection_update_option.code)
    */
    private:internal static captureAppClosures(hash<auto> app, JavaScriptProgramPool pool) {
        string name = app.name;
        *date call_timeout = TypeScriptActionInterface::getCallTimeoutFor(app.io_timeout_secs, sprintf("app %y", name));

        # Extract table/record async attribute closures (direct app attributes)
        foreach string attr in ("get_table_list", "get_record_type", "search_records", "create_records",
                "update_records", "upsert_records", "delete_records") {
            tryGetAsyncAttribute(\app, attr, attr, pool, call_timeout, name);
        }

        # Extract REST modifier closures from their actual paths in the app hash
        if (*hash<auto> rest_modifiers = app.rest_modifiers) {
            if (rest_modifiers.set_options_post_auth.callp()) {
                hash<AsyncCallInfo> call = <AsyncCallInfo>{
                    "app": name,
                    "type": "post_auth",
                    "label": sprintf("clone: post_auth for app %y", name),
                    "async_call": rest_modifiers.set_options_post_auth,
                    "to": seconds(rest_modifiers.io_timeout_secs ?? DefaultPostAuthIoTimeoutSecs),
                };
                TsaiProcessState::registerAsyncCall(\call, "app", name);
            }
            if (rest_modifiers.set_options_post_auth_code.callp()) {
                hash<AsyncCallInfo> call = <AsyncCallInfo>{
                    "app": name,
                    "type": "post_auth_code",
                    "label": sprintf("clone: post_auth_code for app %y", name),
                    "async_call": rest_modifiers.set_options_post_auth_code,
                    "to": seconds(rest_modifiers.io_timeout_secs ?? DefaultPostAuthIoTimeoutSecs),
                };
                TsaiProcessState::registerAsyncCall(\call, "app", name);
            }
            if (rest_modifiers.connection_update_option.val()
                    && rest_modifiers.connection_update_option."code".callp()) {
                hash<AsyncCallInfo> call = <AsyncCallInfo>{
                    "app": name,
                    "type": "conn_update",
                    "label": sprintf("clone: conn_update for app %y", name),
                    "async_call": rest_modifiers.connection_update_option."code",
                    "to": seconds(rest_modifiers.io_timeout_secs ?? DefaultIoTimeoutSecs),
                };
                TsaiProcessState::registerAsyncCall(\call, "app", name);
            }
        }
    }

    #! Extracts action-level async closures in pool clone mode without modifying global state
    /** This method must be kept in sync with generateApiDataProvider() and generateEventDataProvider().
        It captures all closures that would normally be registered during action registration:
        - API closures: api_function, get_dynamic_request_type, get_dynamic_response_type,
          request_data_converter, response_data_converter
        - Event closures: get_dynamic_type, get_example_event_data, format_event_data, event_function
        - Webhook closures: webhook_register, webhook_deregister, webhook_find
        - Option closures: get_allowed_values, get_element_allowed_values, get_default_value,
          get_dependent_options, get_dependent_response_options, get_dynamic_type
        - The closures of the action's override options; see registerOverrideOptionCalls()
    */
    private:internal static captureActionClosures(hash<auto> action, JavaScriptProgramPool pool) {
        string app = action.app;
        string act = action.action;
        *date call_timeout = TypeScriptActionInterface::getCallTimeoutFor(action.io_timeout_secs,
            sprintf("app %y action %y", app, act));

        # API-level closures directly registered (matching key generation in generateApiDataProvider)
        if (action.api_function.callp()) {
            hash<AsyncCallInfo> call = <AsyncCallInfo>{
                "app": app,
                "action": act,
                "type": "api_function",
                "label": sprintf("clone: API function for app %y action %y", app, act),
                "async_call": action.api_function,
                "to": call_timeout,
            };
            TsaiProcessState::registerAsyncCall(\call, "app", app, act);
        }

        # Closures registered with extra arg in key (type = "api_function", extra arg distinguishes them)
        foreach string attr in ("get_dynamic_request_type", "get_dynamic_response_type",
                "request_data_converter", "response_data_converter") {
            if (action{attr}.callp()) {
                hash<AsyncCallInfo> call = <AsyncCallInfo>{
                    "app": app,
                    "action": act,
                    "type": "api_function",
                    "label": sprintf("clone: %s for app %y action %y", attr, app, act),
                    "async_call": action{attr},
                    "to": call_timeout,
                };
                TsaiProcessState::registerAsyncCall(\call, "app", app, act, attr);
            }
        }

        # Event-related closures (registered via tryGetAsyncAttribute or direct; type = attribute name)
        foreach string attr in ("get_dynamic_type", "get_example_event_data", "format_event_data") {
            tryGetAsyncAttribute(\action, attr, attr, pool, call_timeout, app, act);
        }

        # Event function (type = "event_function")
        if (action.event_function.callp()) {
            hash<AsyncCallInfo> call = <AsyncCallInfo>{
                "app": app,
                "action": act,
                "type": "event_function",
                "label": sprintf("clone: event function for app %y action %y", app, act),
                "async_call": action.event_function,
                # an event function runs until its events are stopped
                "unlimited": True,
            };
            TsaiProcessState::registerAsyncCall(\call, "app", app, act);
        }

        # Webhook closures (type = "webhook_register" / "webhook_deregister" / "webhook_find")
        foreach string attr in ("webhook_register", "webhook_deregister", "webhook_find") {
            if (action{attr}.callp()) {
                hash<AsyncCallInfo> call = <AsyncCallInfo>{
                    "app": app,
                    "action": act,
                    "type": attr,
                    "label": sprintf("clone: %s for app %y action %y", attr, app, act),
                    "async_call": action{attr},
                    "to": call_timeout,
                };
                TsaiProcessState::registerAsyncCall(\call, "app", app, act);
            }
        }

        # Option-level closures
        if (action.options.typeCode() == NT_HASH) {
            foreach hash<auto> i in (action.options.pairIterator()) {
                if (i.value.typeCode() != NT_HASH) {
                    continue;
                }
                # get_allowed_values, get_element_allowed_values, get_default_value
                foreach string opt_attr in ("get_allowed_values", "get_element_allowed_values",
                        "get_default_value") {
                    if (i.value{opt_attr}.callp()) {
                        hash<AsyncCallInfo> call = <AsyncCallInfo>{
                            "app": app,
                            "action": act,
                            "type": opt_attr,
                            "label": sprintf("clone: %s for app %y action %y option %y",
                                opt_attr, app, act, i.key),
                            "async_call": i.value{opt_attr},
                            "to": call_timeout,
                        };
                        TsaiProcessState::registerAsyncCall(\call, "app", app, act, i.key);
                    }
                }
                # Dependent option closures
                foreach string dep_attr in ("get_dependent_options", "get_dependent_response_options",
                        "get_dynamic_type") {
                    if (i.value{dep_attr}.callp()) {
                        hash<AsyncCallInfo> call = <AsyncCallInfo>{
                            "app": app,
                            "action": act,
                            "type": dep_attr,
                            "label": sprintf("clone: %s for app %y action %y option %y",
                                dep_attr, app, act, i.key),
                            "async_call": i.value{dep_attr},
                            "to": call_timeout,
                        };
                        TsaiProcessState::registerAsyncCall(\call, "app", app, act, i.key);
                    }
                }
            }
        }

        # The closures of the override options
        TypeScriptActionInterface::registerOverrideOptionCalls(app, act, action.override_options, pool);
    }

    #! Registers the calls of the functions in the override options of an action, without the REST schema of the app
    /** The options of an action with \c override_options are made from the REST schema when they are first used, which
        can be for a sandboxed caller, whose call needs the process-wide entry and the function in the program of its
        tenant.  So the calls are registered when the action is registered, and captured in pool clone mode, from the
        definitions alone: no type is made, which would cost much more, and which would need stack for each level of a
        nested type while the program of a tenant is built.

        The keys are those that TypeScriptActionApiWithSchemaDataProvider::overrideOptions() gives the calls, as the
        same code makes them.  It depends on the schema if an override changes an option or a field of an option, or
        adds an option, and the calls of these have different keys: they are registered for each of the two cases.

        An invalid definition is not reported here, but when the options are made.

        @param app the app
        @param action the action
        @param override_options the \c override_options of the action, if any
        @param pool the program pool of the app
    */
    private:internal static registerOverrideOptionCalls(string app, string action, auto override_options,
            JavaScriptProgramPool pool) {
        if (override_options.typeCode() != NT_HASH) {
            return;
        }
        foreach hash<auto> i in (override_options.pairIterator()) {
            if (i.value.typeCode() != NT_HASH) {
                continue;
            }
            *hash<auto> funcs = map {$1.key: $1.value}, i.value.pairIterator(), $1.value.callp();
            # the type of the elements of a list can also be given beside the type
            bool nested = i.value.type.typeCode() == NT_HASH || exists i.value.element_type;
            if (!funcs && !nested) {
                continue;
            }
            try {
                # the calls are kept in the call map or captured; this object is not used otherwise
                ActionFunctionContext fctx(app, action, pool);
                # the option itself
                if (funcs) {
                    hash<auto> action_ctx += {
                        "app": app,
                        "action": action,
                    };
                    hash<auto> h = i.value{"io_timeout_secs",} + funcs;
                    TypeScriptActionInterface::getOptionFunctionsUnchecked(\action_ctx, fctx, i.key, \h, True);
                }
                # its field: one of the schema, and a new one
                OverrideOptionHelper ooh(i.key);
                string name = i.key.split(".").last();
                foreach string path in (("option", TypeScriptActionInterface::appendProviderSchemaPath("option",
                        "field", name))) {
                    if (nested) {
                        TypeScriptActionInterface::registerFieldCalls(path, i.value.type, i.value.required,
                            i.value.element_type, fctx);
                    }
                    if (funcs) {
                        hash<auto> h = funcs;
                        TypeScriptActionInterface::getFieldHash(path, name, AbstractDataProviderTypeMap."auto", \h,
                            NOTHING, fctx);
                    }
                }
            } catch (hash<ExceptionInfo> ex) {
                # this is no fault of the definition: the registration has to fail, or the functions would be missing
                # as long as the process runs
                if (inlist(ex.err, TsaiProcessState::StopErrors)) {
                    rethrow;
                }
                TSAI::debug("app %y action %y override option %y: %s: %s", app, action, i.key, ex.err, ex.desc);
            }
        }
    }

    #! Registers the calls of the functions of the fields in the definition of a type, at any depth
    /** The calls get the keys that getType() gives them, whose paths this method makes in the same way, but the type is
        not made, and a nested definition does not need more stack.

        Of the errors that getType() raises for a definition, only an unknown type is reported.

        @param path the path of the field with the type
        @param type the definition of the type
        @param required if the field is required
        @param element_type the type of the elements, if it is given beside the type
        @param fctx the context that the calls are registered with

        @throw TYPE-ERROR a definition has an unknown type
    */
    private:internal static registerFieldCalls(string path, auto type, auto required, auto element_type,
            ActionFunctionContext fctx) {
        list<hash<auto>> todo();
        push todo, {"path": path, "type": type, "required": required, "element_type": element_type};
        while (todo) {
            hash<auto> i = pop todo;
            auto et = i.element_type;
            *hash<auto> fields;
            switch (i.type.typeCode()) {
                case NT_STRING:
                    if (!i.required && i.type !~ /^\*/ && i.type != "auto" && i.type != "any") {
                        i.type = "*" + i.type;
                    }
                    path = TypeScriptActionInterface::appendProviderSchemaPath(i.path, "type", i.type);
                    break;
                case NT_HASH:
                    if (i.type.google_input_type || i.type.google_output_type) {
                        continue;
                    }
                    if (i.type.type.typeCode() != NT_STRING) {
                        # the definition has the fields themselves
                        path = TypeScriptActionInterface::appendProviderSchemaPath(i.path, "type", "hash");
                        fields = i.type - ("required", "preselected", "readonly", "disabled");
                        remove et;
                        break;
                    }
                    path = TypeScriptActionInterface::appendProviderSchemaPath(i.path, "type", i.type.type);
                    switch (i.type.type) {
                        case "hash":
                            if (i.type.fields.typeCode() == NT_HASH && i.type.fields) {
                                fields = i.type.fields;
                                remove et;
                            }
                            break;
                        case "list":
                        case "softlist":
                            et = i.type.element_type ?? et;
                            break;
                        default:
                            # as getType(): the caller reports it
                            if (!DataTypeMap{i.type.type}) {
                                throw "TYPE-ERROR", sprintf("Cannot match type %y to a known Qore type", i.type.type);
                            }
                            remove et;
                    }
                    break;
                default:
                    continue;
            }
            if (exists et) {
                push todo, {"path": path + "/element", "type": et};
            }
            foreach hash<auto> f in (fields.pairIterator()) {
                if (f.value.typeCode() != NT_HASH) {
                    continue;
                }
                string field_path = TypeScriptActionInterface::appendProviderSchemaPath(path, "field", f.key);
                push todo, {"path": field_path} + f.value{"type", "required", "element_type"};
                if (*hash<auto> funcs = map {$1.key: $1.value}, f.value.pairIterator(), $1.value.callp()) {
                    TypeScriptActionInterface::getFieldHash(field_path, f.key, AbstractDataProviderTypeMap."auto",
                        \funcs, NOTHING, fctx);
                }
            }
        }
    }

    private:internal static *hash<AsyncCallInfo> tryGetAsyncAttribute(reference<hash<auto>> h, string key, string type,
            JavaScriptProgramPool pool, *date call_timeout, string app, *string action, *string option) {
        auto callable = remove h{key};
        if (!(exists callable)) {
            return;
        }
        code get_desc = string sub () {
            string desc = sprintf("App %y", app);
            if (exists action) {
                desc += sprintf(" action %y", action);
                if (exists option) {
                    desc += sprintf(" option %y", option);
                }
            }
            return desc;
        };
        if (!callable.callp()) {
            throw "TYPESCRIPT-ACTION-ERROR", sprintf("%s has an invalid %y attribute; got type %y; expecting a "
                "callable value", get_desc(), key, callable.fullType());
        }
        hash<AsyncCallInfo> rv = <AsyncCallInfo>{
            "app": app,
            "type": key,
            "label": sprintf("%s %s function", get_desc(), type),
            "async_call": callable,
            "to": call_timeout,
        };
        if (action) {
            rv.action = action;
            TsaiProcessState::registerAsyncCall(\rv, "app", app, action);
        } else {
            TsaiProcessState::registerAsyncCall(\rv, "app", app);
        }
        return rv;
    }

    private:internal static generateApiDataProvider(hash<DataProviderAppInfo> app, reference<hash<auto>> action,
            JavaScriptProgramPool pool, *AbstractRestSchemaValidator schema,
            reference<*hash<auto>> registered, *int removals) {
        string appname = app.name.lwr();
        hash<auto> google_action;
        if (auto h = remove action.google_action) {
            if (h.typeCode() != NT_HASH) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"google_action\" "
                    "attribute; got type %y; expecting \"hash\"", action.app, action.action,
                    h.fullType());
            }
            # must have a registered google app for this action
            *hash<GoogleAppInfo> gapp = google_app_map{appname};
            if (!gapp) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"google_action\" "
                    "attribute; app %y is not registered as a Google app", action.app, action.action, h.app);
            }

            if (h.resource.typeCode() != NT_STRING) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y \"google_action.resource\" must be a "
                    "string; got type %y instead", app.name, action.action, h.resource.fullType());
            }
            (*string category, *string name) = (h.resource =~ x/([^\/]+)\/([^\/]+)/);
            if (!category.val() || !name.val()) {
                throw "APP-ERROR", sprintf("Invalid resource %y for app %y action %y; must be of the form "
                    "category/resource", h.resource, app.name, action.action);
            }
            if (exists h.path_args && (h.path_args.typeCode() != NT_HASH)) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y \"google_action.path_args\" must be a "
                    "hash when present; got type %y instead", app.name, action.action, h.path_args.fullType());
            }
            if (exists h.query_args && (h.query_args.typeCode() != NT_HASH)) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y \"google_action.query_args\" must be a "
                    "hash when present; got type %y instead", app.name, action.action, h.query_args.fullType());
            }
            h.app = gapp;

            google_action = h;
        }
        # for each function of the action, and for its request if it has a REST schema
        *date call_timeout = TypeScriptActionInterface::getCallTimeoutFor(remove action.io_timeout_secs,
            sprintf("app %y action %y", action.app, action.action));
        hash<AsyncCallInfo> api;
        {
            auto api_function = remove action.api_function;
            if (!api_function.callp() && !schema && !google_action) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has no REST schema and has a missing or "
                    "invalid \"api_function\" attribute; got type %y; expecting a callable value", action.app,
                    action.action, api_function.fullType());
            }
            if (api_function) {
                api = <AsyncCallInfo>{
                    "app": app.name,
                    "action": action.action,
                    "type": "api_function",
                    "label": sprintf("API function for app %y action %y", app.name, action.action),
                    "async_call": api_function,
                    "to": call_timeout,
                };
                TsaiProcessState::registerAsyncCall(\api, "app", app.name, action.action);
            }
        }
        hash<AsyncCallInfo> get_dynamic_request_type;
        if (auto js_api = remove action.get_dynamic_request_type) {
            if (!js_api.callp()) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has no REST schema and has an invalid "
                    "\"get_dynamic_request_type\" attribute; got type %y; expecting a callable value", action.app,
                    action.action, js_api.fullType());
            }
            get_dynamic_request_type = <AsyncCallInfo>{
                "app": app.name,
                "action": action.action,
                "type": "api_function",
                "label": sprintf("Request type function for app %y action %y", app.name, action.action),
                "async_call": js_api,
                "to": call_timeout,
            };
            TsaiProcessState::registerAsyncCall(\get_dynamic_request_type, "app", app.name, action.action,
                "get_dynamic_request_type");
        }
        hash<AsyncCallInfo> get_dynamic_response_type;
        if (auto js_api = remove action.get_dynamic_response_type) {
            if (!js_api.callp()) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has no REST schema and has an invalid "
                    "\"get_dynamic_response_type\" attribute; got type %y; expecting a callable value", action.app,
                    action.action, js_api.fullType());
            }
            get_dynamic_response_type = <AsyncCallInfo>{
                "app": app.name,
                "action": action.action,
                "type": "api_function",
                "label": sprintf("Response type function for app %y action %y", app.name, action.action),
                "async_call": js_api,
                "to": call_timeout,
            };
            TsaiProcessState::registerAsyncCall(\get_dynamic_response_type, "app", app.name, action.action,
                "get_dynamic_response_type");
        }
        hash<AsyncCallInfo> request_data_converter;
        if (auto js_api = remove action.request_data_converter) {
            if (!js_api.callp()) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"request_data_converter\" "
                    "attribute; got type %y; expecting a callable value", action.app, action.action, js_api.fullType());
            }
            request_data_converter = <AsyncCallInfo>{
                "app": app.name,
                "action": action.action,
                "type": "api_function",
                "label": sprintf("Request type function for app %y action %y", app.name, action.action),
                "async_call": js_api,
                "to": call_timeout,
            };
            TsaiProcessState::registerAsyncCall(\request_data_converter, "app", app.name, action.action,
                "request_data_converter");
        }
        hash<AsyncCallInfo> response_data_converter;
        if (auto js_api = remove action.response_data_converter) {
            if (!js_api.callp()) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"response_data_converter\" "
                    "attribute; got type %y; expecting a callable value", action.app, action.action, js_api.fullType());
            }
            response_data_converter = <AsyncCallInfo>{
                "app": app.name,
                "action": action.action,
                "type": "api_function",
                "label": sprintf("Request type function for app %y action %y", app.name, action.action),
                "async_call": js_api,
                "to": call_timeout,
            };
            TsaiProcessState::registerAsyncCall(\response_data_converter, "app", app.name, action.action,
                "response_data_converter");
        }

        *AbstractDataProviderType request_type;

        ActionFunctionContext fctx(app.name, action.action, pool);
        if (*hash<auto> opts = remove action.options) {
            request_type = TypeScriptActionInterface::getType(
                TypeScriptActionInterface::actionProviderSchemaPath(
                    app.name, action.action, "request"),
                (map {$1.key: $1.value{TypeKeys}}, opts.pairIterator()),
                NOTHING, NOTHING, fctx);
            action.options = TypeScriptActionInterface::getOptions(app, \action, opts, fctx);
        }

        *AbstractDataProviderType response_type;
        if (action.response_type.val()) {
            response_type = TypeScriptActionInterface::getType(
                TypeScriptActionInterface::actionProviderSchemaPath(
                    app.name, action.action, "response"),
                remove action.response_type, NOTHING,
                NOTHING, fctx);
            action.output_type = response_type;
        } else if (action.hasKey("response_type")) {
            remove action.response_type;
        }

        TypeScriptActionApiDataProvider child;
        if ((*string openapi_path = remove action.openapi_path).val()) {
            if (!schema) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"openapi_path\" "
                    "attribute %y; this attribute can only be used when the application declares a REST schema",
                    action.app, action.action, openapi_path);
            }
            if (remove action.options) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"options\" property; "
                    "this property cannot be defined when \"openapi_path\" (%y) is also defined for the action",
                    action.app, action.action, openapi_path);
            }

            if (action.mutates_state.typeCode() != NT_BOOLEAN) {
                *string http_method = (openapi_path =~ x/\/([^\/]+)$/)[0];
                if (!http_method.val()) {
                    throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid \"openapi_path\" "
                        "attribute %y; the path must end with an HTTP method", action.app, action.action,
                        openapi_path);
                }
                action.mutates_state = !DataProviderReadOnlyHttpMethods{http_method.upr()};
            }

            *softlist<string> independent_path_vars = remove action.independent_path_vars;

            ActionFunctionContext openapi_fctx(action.app, action.action, pool);

            # check for path vars
            *hash<string, bool> path_vars = map {$1: True}, (openapi_path =~ x/\{([^\}]*)}/g);
            *hash<string, bool> double_encoded_path_vars;
            {
                on_error rethrow $1.err, sprintf("%s (in the \"double_encoded_path_vars\" attribute)", $1.desc);
                double_encoded_path_vars = map {$1: True},
                    cast<*softlist<string>>(remove action.double_encoded_path_vars);
            }
            if (*hash<string, bool> unknown = double_encoded_path_vars - keys path_vars) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y has an invalid "
                    "\"double_encoded_path_vars\" attribute; the path %y has no variables %y", action.app,
                    action.action, openapi_path, keys unknown);
            }
            # Get include_response_headers flag (default: True for backwards compatibility)
            bool include_response_headers = app_include_response_headers_map{appname} ?? True;
            # NOTE: all calls must be registered; the provider makes the override options only when they are used
            TypeScriptActionInterface::registerOverrideOptionCalls(action.app, action.action, action.override_options,
                pool);
            TypeScriptActionApiWithSchemaDataProvider dp(\action, openapi_path, api, path_vars,
                (map {$1: True}, independent_path_vars), app_conn_opt_map{appname},
                remove action.override_options, remove action.ignore_options, openapi_fctx, get_dynamic_request_type,
                get_dynamic_response_type, request_data_converter, response_data_converter, request_type,
                response_type, include_response_headers, double_encoded_path_vars, call_timeout);
            child = dp;

            action.output_type = child.getResponseType();
        } else if (google_action) {
            child = new TypeScriptActionGoogleApiDataProvider(action.action, google_action, api, fctx,
                get_dynamic_request_type, get_dynamic_response_type);
        } else {
            child = new TypeScriptActionApiDataProvider(action.action, api, request_type, response_type, fctx,
                get_dynamic_request_type, get_dynamic_response_type);
        }

        if (action.mutates_state.typeCode() != NT_BOOLEAN) {
            hash<DataProviderInfo> child_info = child.getInfo();
            if (child_info.mutates_state.typeCode() == NT_BOOLEAN) {
                action.mutates_state = child_info.mutates_state;
            }
        }

        TypeScriptActionInterface::registerActionProvider(action.app, action.action, child, \registered, removals);

        action.path = "/" + action.action;
    }

    #! Returns the data provider of an app
    /** The caller gets a copy of the provider: the provider itself is process-wide and serves every caller
        (qoretechnologies/qore#6749)

        @param app the name of the app

        @return the data provider of the app, without a connection

        @throw APP-SANDBOX-ACCESS-DENIED the caller is restricted and may not use the app; see
        @ref typescriptactioninterface_external_io
    */
    static TypeScriptActionAppDataProvider getAppDataProvider(string app) {
        if (appmap{app}) {
            # route pending-app initialization through initApp() so it is serialized by the per-app
            # in-progress marker; calling initAppIntern() directly here would bypass the marker and
            # race a concurrent initApp() for the same app
            TypeScriptActionInterface::initAppUnchecked(app);
        }
        # the root provider makes the copy and gives it its logger
        return cast<TypeScriptActionAppDataProvider>(root.getChildProviderEx(app.lwr()));
    }

    #! Returns the process-wide provider of an app, for the module's own code
    private:internal static TypeScriptActionAppDataProvider getSharedAppDataProvider(string app) {
        if (appmap{app}) {
            # see getAppDataProvider()
            TypeScriptActionInterface::initAppUnchecked(app);
        }
        return TsaiProcessState::Internal.rootGetShared(app.lwr());
    }

    #! Returns the data provider of an app with a connection of the app
    /** @param app the name of the app in lower case
        @param conn the connection

        @return the data provider of the app

        @throw APP-SANDBOX-ACCESS-DENIED the caller is restricted and may not use the app; see
        @ref typescriptactioninterface_external_io
    */
    static TypeScriptActionAppDataProvider getDataProvider(string app, TypeScriptAppRestConnection conn) {
        TypeScriptActionInterface::checkRootUnchecked();
        TypeScriptActionAppDataProvider parent = cast<TypeScriptActionAppDataProvider>(root.getChildProviderEx(app));
        return parent.copyWithParent(parent, conn);
    }

    #! Returns the data provider of an app with a REST connection
    /** @param app the name of the app in lower case
        @param conn the connection

        @return the data provider of the app

        @throw APP-SANDBOX-ACCESS-DENIED the caller is restricted and may not use the app; see
        @ref typescriptactioninterface_external_io
    */
    static TypeScriptActionAppDataProvider getDataProvider(string app, RestConnection conn) {
        TypeScriptActionInterface::checkRootUnchecked();
        TypeScriptActionAppDataProvider parent = cast<TypeScriptActionAppDataProvider>(root.getChildProviderEx(app));
        return parent.copyWithParent(parent, conn);
    }

    #! Creates the root data provider of the apps if it does not exist
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the provider is
        process-wide
    */
    static checkRoot() [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("create the root data provider of the TypeScript action interface");
        TypeScriptActionInterface::checkRootUnchecked();
    }

    #! The unchecked implementation of checkRoot(), for the module's own code
    private:internal static checkRootUnchecked() {
        if (root) {
            return;
        }
        call_function(create_root);
    }

    #! Creates the root provider, as the module's own code; run only through @ref create_root
    /** The provider is created without a lock: the first data provider of the process runs the static initializers,
        which need the root provider, too, and the catalogue's thread runs them for a sandboxed caller, which waits
        for it.  All objects of the class have the same children, so it does not matter which thread's object is kept
    */
    private:internal static createRoot() {
        TypeScriptActionRootDataProvider prov();
        prov.setLogger(TypeScriptActionInterfacePriv::getLogger());
        TypeScriptActionInterface::setRoot(prov);
    }

    #! Keeps the root provider that is created first
    private:internal static synchronized setRoot(TypeScriptActionRootDataProvider prov) {
        if (!root) {
            root = prov;
        }
    }

    static *bool getOptionAllowedValuesFunction(reference<hash<auto>> action, ActionFunctionContext fctx, string key,
            reference<hash<auto>> h, *date io_timeout, *bool keep_field_functions) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register an option function in the TypeScript action call map");
        return TypeScriptActionInterface::getOptionAllowedValuesFunctionUnchecked(\action, fctx, key, \h, io_timeout,
                keep_field_functions);
    }

    #! The unchecked implementation of getOptionAllowedValuesFunction(), for the module's own code
    private:internal static *bool getOptionAllowedValuesFunctionUnchecked(reference<hash<auto>> action,
            ActionFunctionContext fctx, string key,
            reference<hash<auto>> h, *date io_timeout, *bool keep_field_functions) {
        if (exists (auto get_allowed_values = remove h.get_allowed_values)) {
            if (!get_allowed_values.callp()) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y option %y has an invalid "
                    "\"get_allowed_values\" attribute; got type %y; expecting a callable value", action.app,
                    action.action, key, get_allowed_values.fullType());
            }
            if (!io_timeout) {
                io_timeout = seconds(remove h.io_timeout_secs ?? DefaultIoTimeoutSecs);
            }
            fctx.omap{key} = <AsyncCallInfo>{
                "app": action.app,
                "action": action.action,
                "type": "get_allowed_values",
                "label": sprintf("Reference data function for app %y action %y option %y", action.app,
                    action.action, key),
                "async_call": get_allowed_values,
                "to": io_timeout,
            };
            TsaiProcessState::registerAsyncCall(\fctx.omap{key}, "app", action.app, action.action, key);

            h.ref_data = key;
            action.data_dependent_options = True;
            # remove any manual allowed values
            remove h.allowed_values;
            return True;
        }
    }

    static *bool getOptionElementAllowedValuesFunction(reference<hash<auto>> action, ActionFunctionContext fctx, string key,
            reference<hash<auto>> h, *date io_timeout, *bool keep_field_functions) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register an option function in the TypeScript action call map");
        return TypeScriptActionInterface::getOptionElementAllowedValuesFunctionUnchecked(\action, fctx, key, \h,
                io_timeout, keep_field_functions);
    }

    #! The unchecked implementation of getOptionElementAllowedValuesFunction(), for the module's own code
    private:internal static *bool getOptionElementAllowedValuesFunctionUnchecked(reference<hash<auto>> action,
            ActionFunctionContext fctx, string key,
            reference<hash<auto>> h, *date io_timeout, *bool keep_field_functions) {
        if (exists (auto get_element_allowed_values = remove h.get_element_allowed_values)) {
            if (!get_element_allowed_values.callp()) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y option %y has an invalid "
                    "\"get_allowed_values\" attribute; got type %y; expecting a callable value", action.app,
                    action.action, key, get_element_allowed_values.fullType());
            }
            if (!io_timeout) {
                io_timeout = seconds(remove h.io_timeout_secs ?? DefaultIoTimeoutSecs);
            }
            fctx.eomap{key} = <AsyncCallInfo>{
                "app": action.app,
                "action": action.action,
                "type": "get_element_allowed_values",
                "label": sprintf("Element reference data function for app %y action %y option %y", action.app,
                    action.action, key),
                "async_call": get_element_allowed_values,
                "to": io_timeout,
            };
            TsaiProcessState::registerAsyncCall(\fctx.eomap{key}, "app", action.app, action.action, key);

            h.element_ref_data = key;
            action.data_dependent_options = True;
            # remove any manual allowed values
            remove h.element_allowed_values;
            return True;
        }
    }

    static *bool getOptionDefaultValueFunction(reference<hash<auto>> action, ActionFunctionContext fctx, string key,
            reference<hash<auto>> h, *date io_timeout, *bool keep_field_functions) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register an option function in the TypeScript action call map");
        return TypeScriptActionInterface::getOptionDefaultValueFunctionUnchecked(\action, fctx, key, \h, io_timeout,
                keep_field_functions);
    }

    #! The unchecked implementation of getOptionDefaultValueFunction(), for the module's own code
    private:internal static *bool getOptionDefaultValueFunctionUnchecked(reference<hash<auto>> action,
            ActionFunctionContext fctx, string key,
            reference<hash<auto>> h, *date io_timeout, *bool keep_field_functions) {
        if (exists (auto get_default_value = h.get_default_value)) {
            if (!get_default_value.callp()) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y option %y has an invalid "
                    "\"get_default_value\" attribute; got type %y; expecting a callable value", action.app,
                    action.action, key, get_default_value.fullType());
            }
            if (!io_timeout) {
                io_timeout = seconds(remove h.io_timeout_secs ?? DefaultIoTimeoutSecs);
            }
            fctx.dvmap{key} = <AsyncCallInfo>{
                "app": action.app,
                "action": action.action,
                "type": "get_default_value",
                "label": sprintf("Default value data function for app %y action %y option %y", action.app,
                    action.action, key),
                "async_call": get_default_value,
                "to": io_timeout,
            };
            TsaiProcessState::registerAsyncCall(\fctx.dvmap{key}, "app", action.app, action.action, key);
            h.default_ref_data = key;
            action.data_dependent_options = True;
            if (!keep_field_functions) {
                remove h.get_default_value;
            }
            return True;
        }
    }

    #! Returns True if any option functions were found
    static *bool getOptionFunctions(reference<hash<auto>> action, ActionFunctionContext fctx, string key,
            reference<hash<auto>> h, *bool keep_field_functions) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register the option functions in the TypeScript action call map");
        return TypeScriptActionInterface::getOptionFunctionsUnchecked(\action, fctx, key, \h, keep_field_functions);
    }

    #! The unchecked implementation of getOptionFunctions(), for the module's own code
    private:internal static *bool getOptionFunctionsUnchecked(reference<hash<auto>> action,
            ActionFunctionContext fctx, string key,
            reference<hash<auto>> h, *bool keep_field_functions) {
        on_error rethrow $1.err, sprintf("%s (while processing option %y)", $1.desc, key);
        date io_timeout = seconds(remove h.io_timeout_secs ?? DefaultIoTimeoutSecs);

        *bool found = getOptionAllowedValuesFunctionUnchecked(\action, fctx, key, \h, io_timeout, keep_field_functions);
        if (getOptionElementAllowedValuesFunctionUnchecked(\action, fctx, key, \h, io_timeout, keep_field_functions)
            && !found) {
            found = True;
        }
        if (getOptionDefaultValueFunctionUnchecked(\action, fctx, key, \h, io_timeout,
                keep_field_functions) && !found) {
            found = True;
        }

        if (exists (auto rest_get_allowed_values = remove h.rest_get_allowed_values)) {
            if (rest_get_allowed_values.typeCode() != NT_HASH) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y option %y has an invalid "
                    "\"rest_get_allowed_values\" attribute; got type %y; expecting \"hash\"", action.app,
                    action.action, key, rest_get_allowed_values.fullType());
            }
            if (fctx.omap{key}) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y option %y has an invalid "
                    "\"rest_get_allowed_values\" attribute; this option already has a \"get_allowed_values\" value; "
                    "cannot use both attributes for a single option", action.app, action.action, key);
            }
            hash<RestGetAllowedValuesInfo> info;
            {
                on_error if (!TypeScriptActionInterface::isStopOrLimitError($1)) {
                    rethrow "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y option %y has an invalid "
                        "\"rest_get_allowed_values\" attribute: %s: %s", action.app, action.action, key, $1.err,
                        $1.desc);
                }
                info = cast<hash<RestGetAllowedValuesInfo>>(rest_get_allowed_values);
            }
            if (*hash<auto> missing = (RestGetAllowedValuesRequiredKeys - keys info)) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y option %y has an invalid "
                    "\"rest_get_allowed_values\" attribute; the following required keys are missing: %y", action.app,
                    action.action, key, keys missing);
            }
            fctx.romap{key} = info;
            h.ref_data = key;
            # remove any manual allowed values
            remove h.allowed_values;
            found = True;
        }
        if (exists (auto rest_get_element_allowed_values = remove h.rest_get_element_allowed_values)) {
            if (rest_get_element_allowed_values.typeCode() != NT_HASH) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y option %y has an invalid "
                    "\"rest_get_element_allowed_values\" attribute; got type %y; expecting \"hash\"", action.app,
                    action.action, key, rest_get_element_allowed_values.fullType());
            }
            if (fctx.eomap{key}) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y option %y has an invalid "
                    "\"rest_get_element_allowed_values\" attribute; this option already has a "
                    "\"get_element_allowed_values\" value; cannot use both attributes for a single option",
                    action.app, action.action, key);
            }
            hash<RestGetAllowedValuesInfo> info;
            {
                on_error if (!TypeScriptActionInterface::isStopOrLimitError($1)) {
                    rethrow "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y option %y has an invalid "
                        "\"rest_get_element_allowed_values\" attribute: %s: %s", action.app, action.action, key, $1.err,
                        $1.desc);
                }
                info = cast<hash<RestGetAllowedValuesInfo>>(rest_get_element_allowed_values);
            }
            if (*hash<auto> missing = (RestGetAllowedValuesRequiredKeys - keys info)) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y option %y has an invalid "
                    "\"rest_get_element_allowed_values\" attribute; the following required keys are missing: %y",
                    action.app, action.action, key, keys missing);
            }
            fctx.reomap{key} = info;
            h.element_ref_data = key;
            # remove any manual allowed values
            remove h.element_allowed_values;
            if (!found) {
                found = True;
            }
        }
        if (exists (auto get_dependent_options = remove h.get_dependent_options)) {
            if (!get_dependent_options.callp()) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y option %y has an invalid "
                    "\"get_dependent_options\" attribute; got type %y; expecting a callable value", action.app,
                    action.action, key, get_dependent_options.fullType());
            }
            fctx.dmap{key} = <AsyncCallInfo>{
                "app": action.app,
                "action": action.action,
                "type": "get_dependent_options",
                "label": sprintf("Dependent option function for app %y action %y option %y", action.app,
                    action.action, key),
                "async_call": get_dependent_options,
                "to": io_timeout,
            };
            TsaiProcessState::registerAsyncCall(\fctx.dmap{key}, "app", action.app, action.action, key);
            action.data_dependent_options = True;
            if (!found) {
                found = True;
            }
        }
        if (exists (auto get_dependent_response_options = remove h.get_dependent_response_options)) {
            if (!get_dependent_response_options.callp()) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y option %y has an invalid "
                    "\"get_dependent_response_options\" attribute; got type %y; expecting a callable value", action.app,
                    action.action, key, get_dependent_response_options.fullType());
            }
            fctx.drmap{key} = <AsyncCallInfo>{
                "app": action.app,
                "action": action.action,
                "type": "get_dependent_response_options",
                "label": sprintf("Dependent response option function for app %y action %y option %y", action.app,
                    action.action, key),
                "async_call": get_dependent_response_options,
                "to": io_timeout,
            };
            TsaiProcessState::registerAsyncCall(\fctx.drmap{key}, "app", action.app, action.action, key);
            if (!found) {
                found = True;
            }
        }
        if (exists (auto get_dynamic_type = h.get_dynamic_type)) {
            if (!get_dynamic_type.callp()) {
                throw "TYPESCRIPT-ACTION-ERROR", sprintf("App %y action %y option %y has an invalid "
                    "\"get_dynamic_type\" attribute; got type %y; expecting a callable value", action.app,
                    action.action, key, get_dynamic_type.fullType());
            }
            fctx.dtmap{key} = <AsyncCallInfo>{
                "app": action.app,
                "action": action.action,
                "type": "get_dynamic_type",
                "label": sprintf("Dynamic option type function for app %y action %y option %y", action.app,
                    action.action, key),
                "async_call": get_dynamic_type,
                "to": io_timeout,
                "post_processing": \TypeScriptActionInterface::postProcessDynamicTypeInfo(),
            };
            TsaiProcessState::registerAsyncCall(\fctx.dtmap{key}, "app", action.app, action.action, key);
            h.dynamic_type = fctx.dtmap{key}.key;
            action.data_dependent_options = True;
            if (!keep_field_functions) {
                remove h.get_dynamic_type;
            }
            if (!found) {
                found = True;
            }
        }
        if (h.required && !h.preselected && !exists h.default_value) {
            h.preselected = True;
        }
        return found;
    }

    private:internal static *hash<string, hash<ActionOptionInfo>> getOptions(hash<DataProviderAppInfo> app,
            reference<hash<auto>> action, hash<auto> opts, ActionFunctionContext fctx) {
        TypeScriptActionInterface::sortOptions(app, action, \opts);
        hash<string, hash<ActionOptionInfo>> rv;
        foreach hash<auto> i in (opts.pairIterator()) {
            TypeScriptActionInterface::getOptionFunctionsUnchecked(\action, fctx, i.key, \i.value);
            rv{i.key} = TypeScriptActionInterface::getOptionInfo(
                TypeScriptActionInterface::appendProviderSchemaPath(
                    TypeScriptActionInterface::actionProviderSchemaPath(
                        app.name, action.action, "option"),
                    "option", i.key), i.value, fctx);
            if (fctx.dmap{i.key}) {
                rv{i.key}.structural_determinate = True;
            }
            # read defensively: a malformed descriptor must not stop the app's actions from registering
            if (i.value.metadata.typeCode() == NT_HASH && i.value.metadata.create_action.typeCode() == NT_HASH) {
                auto creator = i.value.metadata.create_action.action;
                if (creator.typeCode() == NT_STRING && creator.val()) {
                    TypeScriptActionInterface::registerCreatingActionUnchecked(app.name, creator);
                }
            }
            if ((*list<auto> deps = i.value.depends_on)
                && (hash<auto> dh = map {$1: True}, deps)
                && (*hash<auto> missing = (dh - keys opts))) {
                throw "ACTION-ERROR", sprintf("App %y action %y option %y depends on unknown options: %y",
                    action.app, action.action, i.key, keys missing);
            }
            map fctx.depmap{i.key}{$1} = True, i.value.depends_on;
        }
        return rv;
    }

    #! Records that an option of an app names an action as the one that creates its values (qorus#683)
    /** @param app the app
        @param action the action the option names in its \c metadata.create_action
    */
    static registerCreatingAction(string app, string action) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register a creating action in the TypeScript action interface");
        TypeScriptActionInterface::registerCreatingActionUnchecked(app, action);
    }

    #! The unchecked implementation of registerCreatingAction(), for the module's own code
    private:internal static registerCreatingActionUnchecked(string app, string action) {
        creating_actions_lock.lock();
        on_exit creating_actions_lock.unlock();
        creating_actions{app}{action} = True;
    }

    #! Called after an app action has run successfully
    /** When an option names the action as the one that creates its values, the app's cached choices are dropped:
        the value just created, a Slack channel created from a channel option for example, would otherwise be
        missing from them until the cache expires.

        @param app the app
        @param action the action that ran
    */
    static actionSucceeded(string app, string action) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("report a successful action to the TypeScript action interface");
        TypeScriptActionInterface::actionSucceededUnchecked(app, action);
    }

    #! The unchecked implementation of actionSucceeded(), for the module's own code
    private:internal static actionSucceededUnchecked(string app, string action) {
        bool creates;
        {
            creating_actions_lock.lock();
            on_exit creating_actions_lock.unlock();
            creates = creating_actions{app}{action} ?? False;
        }
        if (creates) {
            TsaiProcessState::Internal.clearAppCache(app);
        }
    }

    #! Sort options based on depends_on
    static sortOptions(hash<auto> app, hash<auto> action, reference<hash<auto>> opts) {
        hash<auto> new_opts;
        code check_dep = sub (string opt, string dep) {
            if (new_opts{dep}) {
                return;
            }
            *hash<auto> depval = opts{dep};
            if (!exists depval) {
                throw "ACTION-ERROR", sprintf("App %y action %y option %y claims a dependency on %y which is not "
                    "in the option set", app.name, action.action, opt, dep);
            }
            map check_dep(dep, $1), depval.depends_on;
            new_opts{dep} = depval;
        };
        foreach hash<auto> i in (opts.pairIterator()) {
            if (new_opts{i.key}) {
                continue;
            }
            map check_dep(i.key, $1), i.value.depends_on;
            new_opts{i.key} = i.value;
        }
        opts = new_opts;
    }

    #! Validates and removes the optional producer-boundary schema version
    /** An absent version is the backward-compatible version 1 contract. Empty, null, non-integral, and unsupported
        explicit versions are rejected rather than being treated as absence.
    */
    private:internal static normalizeProviderSchemaVersion(reference<hash<auto>> record,
            string kind, string identity) {
        if (!record.hasKey("provider_schema_version")) {
            return;
        }
        auto version = remove record.provider_schema_version;
        if (version.typeCode() != NT_INT
                || version != ProviderSchemaVersion) {
            throw "TYPESCRIPT-PROVIDER-SCHEMA-VERSION-ERROR", sprintf(
                "%s %y has unsupported provider_schema_version %y; expected %d",
                kind, identity, version, ProviderSchemaVersion);
        }
    }

    #! Normalizes one structurally declared list of provider choices
    /** Conversion is intentionally limited to declared allowed-value positions. A choice's exact \c value may be a
        scalar, list, or arbitrary raw hash (including a hash that itself contains a \c value member).
    */
    private:internal static list<hash<AllowedValueInfo>> normalizeAllowedValues(
            string boundary, auto values) {
        if (values.typeCode() != NT_LIST) {
            throw "TYPESCRIPT-PROVIDER-SCHEMA-ERROR", sprintf(
                "%s must be a list of AllowedValueInfo hashes; got %y",
                boundary, values.fullType());
        }
        list<hash<AllowedValueInfo>> normalized = ();
        foreach auto value in (values) {
            if (value.typeCode() != NT_HASH) {
                throw "TYPESCRIPT-PROVIDER-SCHEMA-ERROR", sprintf(
                    "%s entry must be an AllowedValueInfo hash with an exact value member; got type %y",
                    boundary, value.fullType());
            }
            hash<auto> value_hash = value;
            if (!value_hash.hasKey("value")) {
                throw "TYPESCRIPT-PROVIDER-SCHEMA-ERROR", sprintf(
                    "%s entry must be an AllowedValueInfo hash with an exact value member; got a hash with the "
                    "keys %y",
                    boundary, keys value);
            }
            try {
                normalized += cast<hash<AllowedValueInfo>>(value_hash);
            } catch (hash<ExceptionInfo> ex) {
                throw "TYPESCRIPT-PROVIDER-SCHEMA-ERROR", sprintf(
                    "%s entry is invalid: %s", boundary, ex.desc);
            }
        }
        return normalized;
    }

    #! Records one lightweight producer identity before schema materialization
    private:internal static rememberDiscoveryIdentity(string app,
            *string action = NOTHING) {
        bool changed;
        {
            AutoLock al(discovery_inventory_lock);
            TypeScriptActionInterface::noteDynamicInventory(app);
            if (action) {
                changed = !exists discovery_inventory_map{app}{action};
                discovery_inventory_map{app}{action} = True;
            } else if (!exists discovery_inventory_map{app}) {
                changed = True;
                discovery_inventory_map{app} = {};
            }
            if (changed) {
                # Publish the associated revision before a qualification
                # callback can read the updated producer inventory.
                DataProviderActionCatalog::markDiscoveryInventoryChanged(
                    DiscoveryInventoryProviderName);
            }
        }
    }

    #! Consumes the complete-batch marker paired with one app registration attempt
    private:internal static bool consumeDiscoveryInventoryBatch(string app) {
        AutoLock al(discovery_inventory_lock);
        TypeScriptActionInterface::noteDynamicInventory(app);
        bool rv = exists discovery_inventory_batch_map{app};
        remove discovery_inventory_batch_map{app};
        return rv;
    }

    #! Checks one JavaScript app registration against the producer identity contract
    /** Called only from the JavaScript registration boundary, where the action script is the caller and the
        contract applies: the complete identity batch must already have been published for \a app_data.
        Registrations made directly from %Qore (dynamic apps, tests) do not go through here.

        @param app_data the app hash converted from JavaScript
        @param pool the pool whose action script is registering the app
        @param first whether this is the first registration for the pool's program
    */
    private:internal static checkDiscoveryInventoryContract(hash<auto> app_data, JavaScriptProgramPool pool,
            *bool first) {
        # clone-mode registrations intentionally skip inventory publication
        if (!first || _pool_clone_mode || app_data.name.typeCode() != NT_STRING || !app_data.name.val()) {
            return;
        }
        if (TypeScriptActionInterface::hasDiscoveryInventoryBatch(app_data.name)) {
            return;
        }
        TypeScriptActionInterface::reportMissingDiscoveryInventoryBatch(app_data.name,
            TsaiProcessState::Internal.poolGetPath(pool));
    }

    #! Returns whether a complete identity batch is waiting for \a app, leaving the marker in place
    /** Used at the JavaScript registration boundary to detect an action script that predates
        registerDiscoveryInventory(); the marker itself is consumed later by the app registration.
    */
    private:internal static bool hasDiscoveryInventoryBatch(string app) {
        AutoLock al(discovery_inventory_lock);
        return exists discovery_inventory_batch_map{app};
    }

    #! Reports one action script registering an app without publishing its identity batch first
    /** Reported once per source: the condition is a property of the script, not of the app, and a catalogue
        registers many apps.  This is a warning and not an error because such a script is otherwise
        functional -- raising here would break action scripts built against an earlier producer contract.

        @param app the app being registered without a complete identity batch
        @param source the action script path registering it
    */
    private:internal static reportMissingDiscoveryInventoryBatch(string app, string source) {
        {
            AutoLock al(discovery_inventory_lock);
            if (incomplete_inventory_source_map{source}) {
                return;
            }
            incomplete_inventory_source_map{source} = True;
        }
        # logged outside the inventory lock: the logger is not in this lock's order
        TSAI::warn("TypeScriptActionInterface: action script %y registered app %y without publishing a "
            "complete producer identity batch first; it predates the registerDiscoveryInventory() API in "
            "this module, so qualified discovery has no exact inventory for its apps; rebuild the action "
            "script from the same source revision as this module", source, app);
    }

    #! Appends one unambiguous typed component to a producer schema path
    private:internal static string appendProviderSchemaPath(string path, string kind,
            string identity) {
        if (!kind.val() || !identity.val()) {
            throw "TYPESCRIPT-PROVIDER-SCHEMA-ERROR", sprintf(
                "provider schema path components cannot be empty: kind=%y identity=%y",
                kind, identity);
        }
        return path + "/" + kind + "/"
            + convert_encoding(identity, "UTF-8").toBase64Url();
    }

    #! Returns the canonical path root for one exact app/action schema role
    private:internal static string actionProviderSchemaPath(string app, string action,
            string role) {
        string path = TypeScriptActionInterface::appendProviderSchemaPath(
            "provider-schema-v1", "app", app);
        path = TypeScriptActionInterface::appendProviderSchemaPath(path,
            "action", action);
        return TypeScriptActionInterface::appendProviderSchemaPath(path,
            "role", role);
    }

    #! Retains failures occurring before a JavaScript record reaches the canonical Qore hash boundary
    private:internal static reportProducerRegistrationFailure(string kind,
            auto app, auto action, hash<ExceptionInfo> ex) {
        if (_pool_clone_mode || app.typeCode() != NT_STRING
                || !app.val() || (kind == "action"
                    && (action.typeCode() != NT_STRING || !action.val()))) {
            return;
        }
        TypeScriptActionInterface::rememberDiscoveryIdentity(app,
            kind == "action" ? action : NOTHING);
        if (kind == "app") {
            # Pool lookup or JavaScript conversion can fail before registerApp()
            # consumes the marker. The exact inventory remains authoritative,
            # but a later legacy per-record retry must not mistake it for a new
            # replacement batch.
            TypeScriptActionInterface::consumeDiscoveryInventoryBatch(app);
        }
        TypeScriptActionInterface::reportRegistrationFailure(kind, app, kind == "action" ? action : NOTHING, ex);
    }

    static hash<auto> getOptionHashInfo(string path, hash<auto> opt, *ActionFunctionContext fctx,
            *bool resolve_dynamic) {
        opt.type = TypeScriptActionInterface::getType(path, opt.type, opt.required, remove opt.element_type, fctx,
            NOTHING, resolve_dynamic);
        if (opt.hasKey("allowed_values")) {
            opt.allowed_values = TypeScriptActionInterface::normalizeAllowedValues(
                path + " allowed_values", opt.allowed_values);
        }
        if (opt.hasKey("element_allowed_values")) {
            opt.element_allowed_values = TypeScriptActionInterface::normalizeAllowedValues(
                path + " element_allowed_values", opt.element_allowed_values);
        }
        if (opt.required_groups) {
            opt.required_groups = cast<list<string>>(opt.required_groups);
        }
        if (opt.messages) {
            opt.messages = map cast<hash<UiMessageInfo>>($1), opt.messages;
        }
        return opt;
    }

    static hash<ActionOptionInfo> getOptionInfo(string path, hash<auto> opt, *ActionFunctionContext fctx,
            *bool resolve_dynamic) {
        return cast<hash<ActionOptionInfo>>(getOptionHashInfo(path, opt, fctx, resolve_dynamic));
    }

    static AbstractDataProviderType getType(string path, string name, *bool required, auto element_type,
            *ActionFunctionContext fctx, *bool ignore_dup, *bool resolve_dynamic) {
        if (!required) {
            if (name !~ /^\*/ && name != "auto" && name != "any") {
                name = "*" + name;
            }
        } else if (name =~ /^\*/) {
            throw "TYPE-ERROR", sprintf("Cannot use an \"or-nothing\" type like %y when \"required\" is set; use "
                "type %y instead", TypeScriptActionInterface::getTypeName(name),
                TypeScriptActionInterface::getTypeName(name[1..]));
        }
        path = TypeScriptActionInterface::appendProviderSchemaPath(path,
            "type", name);
        if (exists element_type) {
            AbstractDataProviderType et = TypeScriptActionInterface::getType(path + "/element",
                element_type, NOTHING, NOTHING, fctx, ignore_dup, resolve_dynamic);
            if (name =~ /^\*?list$/) {
                ListDataType rv(et, !required);
                rv.setPath(path);
                return rv;
            } else if (name =~ /^\*?hash$/) {
                HashDataType rv(required ? AutoHashType : AutoHashOrNothingType);
                rv.setDefaultOtherFieldType(et);
                rv.setPath(path);
                return rv;
            } else {
                throw "TYPE-ERROR", sprintf("Cannot use an element type with type %y",
                    TypeScriptActionInterface::getTypeName(name));
            }
        }
        *AbstractDataProviderType type = AbstractDataProviderTypeMap{name};
        if (!type) {
            throw "TYPE-ERROR", sprintf("Cannot match type %y to a known Qore type",
                TypeScriptActionInterface::getTypeName(name));
        }
        return type;
    }

    static AbstractDataProviderType getGoogleType(bool input, string path, hash<auto> h, *bool required,
            auto element_type, *ActionFunctionContext fctx, *bool ignore_dup) {
        on_error rethrow $1.err, sprintf("%s (type: %y)", $1.desc, TypeScriptActionInterface::getTypeNames(h));
        string key = input ? "google_input_type" : "google_output_type";
        if (h{key}.typeCode() != NT_HASH) {
            throw "TYPE-ERROR", sprintf("Expecting %y to be type \"hash\"; got %y instead", key, h{key}.fullType());
        }
        if (h{key}.app.typeCode() != NT_STRING) {
            throw "TYPE-ERROR", sprintf("Expecting %y.\"app\" to be type \"string\"; got %y instead", key,
                h{key}.app.fullType());
        }
        string app = h{key}.app;
        if (h{key}.type.typeCode() != NT_STRING) {
            throw "TYPE-ERROR", sprintf("Expecting %y.\"type\" to be type \"string\"; got %y instead", key,
                h{key}.type.fullType());
        }
        string type = h{key}.type;
        if (h.size() > 1) {
            throw "TYPE-ERROR", sprintf("Google type description has unsupported keys: %y", keys (h - key));
        }
        if (element_type) {
            throw "TYPE-ERROR", sprintf("Cannot use an element type with Google %s type %y %y",
                input ? "input" : "output", TypeScriptActionInterface::getTypeName(app),
                TypeScriptActionInterface::getTypeName(type));
        }
        # the text of the error has the two names; they are kept if they look like names
        AbstractDataProviderType rv;
        try {
            rv = input
                ? GoogleDataProviderBase::getInputTypeForSchema(app, type)
                : GoogleDataProviderBase::getTypeForSchema(app, type);
        } catch (hash<ExceptionInfo> ex) {
            if (TypeScriptActionInterface::getTypeName(type) == type
                && TypeScriptActionInterface::getTypeName(app) == app) {
                rethrow;
            }
            TSAI::rethrowTypeError(ex);
        }
        if (!required) {
            rv = rv.getOrNothingType();
        }
        return rv;
    }

    static AbstractDataProviderType getType(string path, hash<auto> h, *bool required, auto element_type,
            *ActionFunctionContext fctx, *bool ignore_dup, *bool resolve_dynamic) {
        if (h.google_input_type) {
            return getGoogleType(True, path, h, required, element_type, fctx, ignore_dup);
        } else if (h.google_output_type) {
            return getGoogleType(False, path, h, required, element_type, fctx, ignore_dup);
        }

        if (h.required.typeCode() == NT_BOOLEAN) {
            required = h.required;
        }
        hash<auto> orig = h;
        string type_identity = h.type.typeCode() == NT_STRING
            ? h.type : "hash";
        path = TypeScriptActionInterface::appendProviderSchemaPath(path,
            "type", type_identity);
        hash<auto> tags;
        if (exists h.required) {
            tags.required = remove h.required;
        }
        if (remove h.preselected) {
            tags.preselected = True;
        }
        if (remove h.readonly) {
            tags.readonly = True;
        }
        if (remove h.disabled) {
            tags.disabled = True;
        }

        if (h.type.typeCode() != NT_STRING) {
            return TypeScriptActionInterface::getHashType(path, h, required, fctx, ignore_dup, tags, resolve_dynamic);
        }

        *Type type = DataTypeMap{(!required ? "*" : "") + remove h.type};
        if (!type) {
            throw "TYPE-ERROR", sprintf("Cannot match type %y to a known Qore type",
                TypeScriptActionInterface::getTypeName(orig.type));
        }
        hash<NameDescInfo> attr();
        map attr{$1.key} = $1.value, (remove h{"name", "display_name", "short_desc", "desc"}).pairIterator();
        auto default_value = remove h.default_value;
        AbstractDataProviderType rv;
        if (orig.type == "hash") {
            *hash<auto> f = remove h.fields;
            HashDataType ht;
            try {
                ht = new HashDataType(type, attr.name, NOTHING, tags, default_value, attr);
            } catch (hash<ExceptionInfo> ex) {
                TSAI::rethrowTypeError(ex);
            }
            if (f) {
                TypeScriptActionInterface::getHashTypeIntern(path, ht, f, required, fctx, ignore_dup,
                    resolve_dynamic);
            } else if (exists element_type) {
                ht.setDefaultOtherFieldType(TypeScriptActionInterface::getType(path + "/element", element_type,
                    NOTHING, NOTHING, fctx, ignore_dup, resolve_dynamic));
            }
            rv = ht;
        } else if (orig.type == "list") {
            rv = getListType(path, \h, orig.required, element_type, fctx, ignore_dup, tags, default_value, attr,
                resolve_dynamic);
        } else if (orig.type == "softlist") {
            rv = getListType(path, \h, orig.required, element_type, fctx, ignore_dup, tags, default_value, attr,
                resolve_dynamic, True);
        } else {
            if (*hash<auto> f = remove h.fields) {
                throw "TYPE-ERROR", sprintf("Type %y cannot support fields; use type \"hash\" with fields",
                    orig.type);
            }
            if (auto t = (remove h.element_type ?? element_type)) {
                throw "TYPE-ERROR", sprintf("Type %y cannot support an element type", orig.type);
            }
            try {
                rv = new QoreDataType(type, NOTHING, tags, default_value, attr);
            } catch (hash<ExceptionInfo> ex) {
                TSAI::rethrowTypeError(ex);
            }
        }
        if (h) {
            throw "TYPE-ERROR", sprintf("Type description at path %y has unknown keys: %y", path, keys h);
        }
        rv.setPath(path);
        return rv;
    }

    static AbstractDataProviderType getListType(string path, reference<hash<auto>> h, *bool required,
            auto element_type, *ActionFunctionContext fctx, *bool ignore_dup, *hash<auto> tags,
            auto default_value, hash<NameDescInfo> attr, *bool resolve_dynamic, *bool soft) {
        AbstractDataProviderType et;
        if (auto t = (remove h.element_type ?? element_type)) {
            et = TypeScriptActionInterface::getType(path + "/element", t, NOTHING, NOTHING, fctx, ignore_dup,
                resolve_dynamic);
            if (!required) {
                et = et.getOrNothingType();
            }
        }
        hash<QoreTypeInfo> info = <QoreTypeInfo>{
            "type": required ? AutoListType : AutoListOrNothingType,
            "name": attr.name,
            "display_name": attr.display_name,
            "short_desc": attr.short_desc,
            "desc": attr.desc,
            "tags": tags,
            "default_value": default_value,
        };
        if (soft) {
            SoftListDataType rv;
            try {
                rv = new SoftListDataType(info, et ?? AutoType);
            } catch (hash<ExceptionInfo> ex) {
                TSAI::rethrowTypeError(ex);
            }
            rv.setPath(path);
            return rv;
        }
        ListDataType rv;
        try {
            rv = new ListDataType(info, et ?? AutoType);
        } catch (hash<ExceptionInfo> ex) {
            TSAI::rethrowTypeError(ex);
        }
        rv.setPath(path);
        return rv;
    }

    #! Returns the name of a type if it looks like one, for the text of an error, and the type of the value otherwise
    private:internal static string getTypeName(string name) {
        return name.size() <= 80 && name =~ /^\*?[A-Za-z][A-Za-z0-9_-]*(<[A-Za-z0-9_*:<>, ]*>)?$/
            ? name
            : name.fullType();
    }

    #! Returns the names and types of the fields of a type description, for the text of an error
    /** The description can come from a function of an app, and its default values and choices can be data of an account:
        the text of the error can be logged

        @param desc the description: a type name, a description of one type, or of the fields of a hash

        @return the names and types without any other value; a name that is not that of a type is not returned
    */
    private:internal static auto getTypeNames(auto desc) {
        switch (desc.typeCode()) {
            case NT_STRING:
                return exists DataTypeMap{desc} || exists AbstractDataProviderTypeMap{desc} ? desc : "unknown type";
            case NT_HASH:
                break;
            default:
                return desc.fullType();
        }
        # a field whose type is a description itself
        if (desc.type.typeCode() == NT_HASH
            && (desc.display_name ?? desc.short_desc ?? desc.desc).typeCode() == NT_STRING) {
            return TypeScriptActionInterface::getTypeNames(desc.type);
        }
        if (desc.type.typeCode() != NT_STRING) {
            return map {$1.key: TypeScriptActionInterface::getTypeNames($1.value)}, desc.pairIterator();
        }
        string type = TypeScriptActionInterface::getTypeNames(desc.type);
        if (desc.fields.typeCode() == NT_HASH) {
            return {"type": type, "fields": TypeScriptActionInterface::getTypeNames(desc.fields)};
        }
        if (exists desc.element_type) {
            return {"type": type, "element_type": TypeScriptActionInterface::getTypeNames(desc.element_type)};
        }
        return type;
    }

    static HashDataType getHashType(string path, hash<auto> h, *bool required, *ActionFunctionContext fctx,
            *bool ignore_dup, *hash<auto> tags, *bool resolve_dynamic) {
        on_error rethrow $1.err, sprintf("%s (type: %y)", $1.desc, TypeScriptActionInterface::getTypeNames(h));
        HashDataType type(required ? AutoHashType : AutoHashOrNothingType, NOTHING, NOTHING, tags);
        HashDataType rv = TypeScriptActionInterface::getHashTypeIntern(path,
            type, h, required, fctx, ignore_dup, resolve_dynamic);
        rv.setPath(path);
        return rv;
    }

    static HashDataType getHashTypeIntern(string path, HashDataType type, hash<auto> h, *bool required,
            *ActionFunctionContext fctx, *bool ignore_dup, *bool resolve_dynamic) {
        on_error rethrow $1.err, sprintf("%s (fields: %y)", $1.desc, TypeScriptActionInterface::getTypeNames(h));
        if (*hash<auto> err = (map {$1.key: $1.value.fullType()}, h.pairIterator(), (
            $1.value.typeCode() != NT_HASH && $1.value.typeCode () != NT_STRING))) {
            throw "TYPE-ERROR", sprintf("%y: the following fields could not be parsed: %y", path, err);
        }
        map type.addField(TypeScriptActionInterface::getField(path, $1.key, $1.value, fctx, ignore_dup,
            resolve_dynamic)), h.pairIterator();
        checkFieldDependencies(type);
        return type;
    }

    static AbstractDataProviderType getType(string path, auto v, *bool required, auto element_type,
            *ActionFunctionContext fctx, *bool ignore_dup, *bool resolve_dynamic) {
        throw "TYPE-ERROR", sprintf("Expecting \"string\" or \"hash\" for the option \"type\"; got %y "
            "instead", v.fullType());
    }

    static TypeScriptDataField getField(string path, string name, string type, *ActionFunctionContext fctx,
            *bool ignore_dup, *bool resolve_dynamic) {
        on_error rethrow $1.err, sprintf("%s (field: %y)", $1.desc, name);
        bool req;
        if (type =~ /^\*/) {
            type = type[1..];
        } else {
            req = True;
        }
        return new TypeScriptDataField({
            "name": name,
            "type": TypeScriptActionInterface::getType(path, type, req, NOTHING, fctx, ignore_dup, resolve_dynamic),
        }, fctx);
    }

    static TypeScriptDataField getField(string path, string name, hash<auto> h, *ActionFunctionContext fctx,
            *bool ignore_dup, *bool resolve_dynamic) {
        hash<auto> rv;
        {
            hash<auto> orig = h;
            on_error rethrow $1.err, sprintf("%s (field: %y)", $1.desc,
                {name: TypeScriptActionInterface::getTypeNames(orig)});
            *bool req = remove h.required;
            path = TypeScriptActionInterface::appendProviderSchemaPath(path,
                "field", name);
            AbstractDataProviderType type = TypeScriptActionInterface::getType(path, remove h.type, req,
                remove h.element_type, fctx, ignore_dup, resolve_dynamic);
            rv = TypeScriptActionInterface::getFieldHash(path, name, type, \h, req, fctx, ignore_dup,
                resolve_dynamic);
            if (h) {
                throw "FIELD-ERROR", sprintf("Description for field %y has unknown keys: %y", name, keys h);
            }
        }
        on_error rethrow $1.err, sprintf("%s (field: %y attributes: %y)", $1.desc, name, keys rv);
        TypeScriptDataField field;
        try {
            field = new TypeScriptDataField(rv, fctx);
        } catch (hash<ExceptionInfo> ex) {
            TSAI::rethrowTypeError(ex);
        }
        return field;
    }

    static checkFieldDependencies(HashDataType type) {
        *hash<string, AbstractDataField> fields = type.getFields();
        foreach AbstractDataField f in (fields.iterator()) {
            foreach string dep in (f.getAttributes().depends_on) {
                *AbstractDataField df = fields{dep};
                if (!df) {
                    throw "FIELD-ERROR", sprintf("Field %y depends on unknown field %y; known fields: %y",
                        f.getName(), dep, keys fields);
                }
                df.setAttributes({"has_dependents": True});
            }
        }
    }

    static hash<auto> getFieldHash(string path, string name, AbstractDataProviderType type,
            reference<hash<auto>> type_hash, *bool req, *ActionFunctionContext fctx, *bool ignore_dup,
            *bool resolve_dynamic) {
        hash<auto> info += {
            "name": name,
            "type": type,
        };

        if (req) {
            if (!type.isMandatory()) {
                info.type = type.getMandatoryType();
            }
            info.attr.required = True;
        }

        if (remove type_hash.preselected) {
            info.attr.preselected = True;
        }
        if (remove type_hash.sensitive) {
            info.attr.sensitive = True;
        }
        if (remove type_hash.readonly) {
            info.attr.readonly = True;
        }
        if (remove type_hash.disabled) {
            info.attr.disabled = True;
        }
        if ((*string str = remove type_hash.ref_data).val()) {
            info.attr.ref_data = str;
        }
        if ((*string str = remove type_hash.element_ref_data).val()) {
            info.attr.element_ref_data = str;
        }
        if ((*string str = remove type_hash.default_ref_data).val()) {
            info.attr.default_ref_data = str;
        }
        if ((*string str = remove type_hash.dynamic_type).val()) {
            info.attr.dynamic_type = str;
        }
        if (*list<auto> l = remove type_hash.required_groups) {
            info.attr.required_groups = l;
        }
        if (*softlist<auto> l = remove type_hash.depends_on) {
            info.attr.depends_on = l;
        }
        if ((*string str = remove type_hash.validation_regex).val()) {
            info.attr.validation_regex = str;
        }
        if ((*string str = remove type_hash.validation_regex_desc).val()) {
            info.attr.validation_regex_desc = str;
        }
        if (exists (auto v = remove type_hash.on_change)) {
            info.attr.on_change = v;
        }
        if (type_hash.hasKey("allowed_values")) {
            info.allowed_values = TypeScriptActionInterface::normalizeAllowedValues(
                path + "/" + name + " allowed_values",
                remove type_hash.allowed_values);
        }
        if (remove type_hash.allowed_values_creatable) {
            info.allowed_values_creatable = True;
        }
        if (type_hash.hasKey("element_allowed_values")) {
            info.element_allowed_values = TypeScriptActionInterface::normalizeAllowedValues(
                path + "/" + name + " element_allowed_values",
                remove type_hash.element_allowed_values);
        }
        if (remove type_hash.element_allowed_values_creatable) {
            info.element_allowed_values_creatable = True;
        }
        if ((*string str = remove type_hash.display_name).val()) {
            info.display_name = str;
        }
        if ((*string str = remove type_hash.short_desc).val()) {
            info.short_desc = str;
        }
        if ((*string str = remove type_hash.desc).val()) {
            info.desc = str;
        }
        if (exists (auto v = remove type_hash.default_value)) {
            info.default_value = v;
        } else if (!exists info.default_value) {
            try {
                v = info.type.getDefaultValue();
            } catch (hash<ExceptionInfo> ex) {
                TSAI::rethrowTypeError(ex);
            }
            if (exists v) {
                info.default_value = v;
            }
        }
        if (exists (auto v = remove type_hash.example_value)) {
            info.example_value = v;
        }
        if (fctx) {
            if (exists (*code c = remove type_hash.get_allowed_values)) {
                string key = OverrideOptionHelper::getFunctionKey(path, name);
                fctx.omap{key} = <AsyncCallInfo>{
                    "key": key,
                    "app": fctx.app,
                    "action": fctx.action,
                    "type": "get_allowed_values",
                    "label": sprintf("Reference data function for app %y action %y option %y", fctx.app, fctx.action,
                        key),
                    "async_call": c,
                    "to": fctx.io_timeout,
                };
                TsaiProcessState::registerAsyncCall(ignore_dup, \fctx.omap{key}, "app", fctx.app,
                    fctx.action, key);

                # remove any manual allowed values
                remove info.allowed_values;
                if (resolve_dynamic) {
                    info.allowed_values = cast<AbstractDataProvider>(fctx).getReferenceDataSafe(key,
                        TSAI::getDataContextHash());
                } else {
                    info.attr.ref_data = key;
                    info.attr.dynamic = True;
                }
            }
            if (exists (*code c = remove type_hash.get_element_allowed_values)) {
                string key = OverrideOptionHelper::getFunctionKey(path, name);
                fctx.eomap{key} = <AsyncCallInfo>{
                    "key": key,
                    "app": fctx.app,
                    "action": fctx.action,
                    "type": "get_element_allowed_values",
                    "label": sprintf("Element reference data function for app %y action %y option %y", fctx.app,
                        fctx.action, key),
                    "async_call": c,
                    "to": fctx.io_timeout,
                };
                TsaiProcessState::registerAsyncCall(ignore_dup, \fctx.eomap{key}, "app", fctx.app,
                    fctx.action, key);

                # remove any manual allowed values
                remove info.element_allowed_values;
                if (resolve_dynamic) {
                    info.element_allowed_values = cast<AbstractDataProvider>(fctx).getElementReferenceDataSafe(key,
                        TSAI::getDataContextHash());
                } else {
                    info.attr.element_ref_data = key;
                    info.attr.dynamic = True;
                }
            }
            if (exists (*code c = remove type_hash.get_dynamic_type)) {
                string key = OverrideOptionHelper::getFunctionKey(path, name);
                fctx.dtmap{key} = <AsyncCallInfo>{
                    "key": key,
                    "app": fctx.app,
                    "action": fctx.action,
                    "type": "get_dynamic_type",
                    "label": sprintf("Dynamic type function for app %y action %y option %y", fctx.app, fctx.action,
                        key),
                    "async_call": c,
                    "to": fctx.io_timeout,
                    "post_processing": \TypeScriptActionInterface::postProcessDynamicTypeInfo(),
                };
                TsaiProcessState::registerAsyncCall(ignore_dup, \fctx.dtmap{key}, "app", fctx.app,
                    fctx.action, key);

                # NOTE: this must be the full key to the call and not the index in fctx.dtmap
                info.attr.dynamic_type = fctx.dtmap{key}.key;
                info.attr.dynamic = True;
            }
            if (exists (*code c = remove type_hash.get_dependent_options)) {
                string key = OverrideOptionHelper::getFunctionKey(path, name);
                fctx.dmap{key} = <AsyncCallInfo>{
                    "key": key,
                    "app": fctx.app,
                    "action": fctx.action,
                    "type": "get_dependent_options",
                    "label": sprintf("Dependent option function for app %y action %y option %y", fctx.app,
                        fctx.action, key),
                    "async_call": c,
                    "to": fctx.io_timeout,
                };
                TsaiProcessState::registerAsyncCall(ignore_dup, \fctx.dmap{key}, "app", fctx.app,
                    fctx.action, key);
                info.attr.data_dependent_options = True;
                info.attr.dynamic = True;
            }
            if (exists (*code c = remove type_hash.get_default_value)) {
                string key = OverrideOptionHelper::getFunctionKey(path, name);
                fctx.dvmap{key} = <AsyncCallInfo>{
                    "key": key,
                    "app": fctx.app,
                    "action": fctx.action,
                    "type": "get_default_value",
                    "label": sprintf("Default value data function for app %y action %y option %y", fctx.app,
                        fctx.action, key),
                    "async_call": c,
                    "to": fctx.io_timeout,
                    "info": {
                        "subtype": True,
                    },
                };
                string ix = TsaiProcessState::registerAsyncCall(ignore_dup, \fctx.dvmap{key}, "app",
                    fctx.app, fctx.action, key);
                if (resolve_dynamic) {
                    info.default_value = cast<AbstractDataProvider>(fctx).getReferenceDataValueSafe(ix,
                        TSAI::getDataContextHash());
                } else {
                    info.attr.get_default_value = ix;
                    info.attr.dynamic = True;
                }
            }
        }
        if (info.attr.dynamic) {
            info.type = info.type.copy();
            info.type.setDynamicTag();
        }

        return info;
    }

    #! Returns the catalogue protocol supported by this module
    /** @return the integer protocol version for the JavaScript catalogue handshake
        @note Install the module and catalogue from the same source revision.
        @par Example
        @code{.py}
        int protocol = TypeScriptActionInterface::getCatalogueProtocolVersion();
        @endcode
    */
    #! Returns the directory of the implementation of an app registered from the index, if any
    /** @param app the name of the app

        @return the directory, or @ref nothing if the app was not registered from the index

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the directories
        are those of the catalogues that trusted code loaded for the whole process
    */
    static *string getAppLoadPath(string app) [dom=PROCESS_CONTROL] {
        # the paths are those of the host's catalogue (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("get the load path of an app of the TypeScript action interface");
        return TsaiProcessState::app_load_paths{app};
    }

    #! Records the directory of the implementation of an app that the master catalogue loaded
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the directories
        are process-wide, and tenants' programs load the apps from them
    */
    static recordAppLoadPath(string app, string path) [dom=PROCESS_CONTROL] {
        # the paths are process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("record the load path of an app of the TypeScript action "
            "interface");
        bool moved = TsaiProcessState::app_load_paths{app} != path;
        TsaiProcessState::app_load_paths{app} = path;
        TenantAppStatuses::note(app, basename(path), moved);
    }

    #! Returns the pool of the catalogue that registered an app, if any
    /** @param app the name of the app

        @return the pool, or @ref nothing if no catalogue registered the app

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the pools hold the
        catalogues that trusted code loaded for the whole process
    */
    static *JavaScriptProgramPool getAppPool(string app) [dom=PROCESS_CONTROL] {
        # the pools hold the host's catalogues (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("get the program pool of an app of the TypeScript action "
            "interface");
        return TsaiProcessState::app_pools{app};
    }

    #! Returns the names of the apps that a catalogue registered, or that are registered from the index
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the catalogues
        are those that trusted code loaded for the whole process
    */
    static list<string> getCatalogueAppNames() [dom=PROCESS_CONTROL] {
        # the catalogues are the host's (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("get the names of the catalogue apps of the TypeScript "
            "action interface");
        return TsaiProcessState::getCatalogueAppNames();
    }

    static int getCatalogueProtocolVersion() {
        return CatalogueProtocolVersion;
    }

    #! Returns the interface that a JavaScript app catalogue registers its apps with
    /** The interface is a hash of the calls that register apps, actions and the discovery inventory in the
        process-wide registries of the module (ex: \c registerApp); trusted code gives it to a catalogue that it loads.

        @return the interface: call name -> call

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the interface
        changes the process-wide registries of the module, which serve every caller

        @note replaces the public static member \c Api, which is no longer public
    */
    static hash<string, code> getInterface() [dom=PROCESS_CONTROL] {
        # its calls register in the process-wide registries of the module (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("get the registration interface of the TypeScript action "
            "interface");
        return TsaiProcessState::Api;
    }

    #! Returns the interface that the JavaScript app tests use
    /** @return the interface: call name -> call

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the interface
        creates connections and runs actions of the apps that trusted code registered for the whole process

        @note replaces the public static member \c TestApi, which is no longer public
    */
    static hash<string, code> getTestInterface() [dom=PROCESS_CONTROL] {
        # its calls use the process-wide registries of the module (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("get the test interface of the TypeScript action interface");
        return TsaiProcessState::TestApi;
    }

    #! Returns the root data provider of the apps of the module
    /** @return the root data provider of the apps

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the provider
        holds the providers of the apps that trusted code registered for the whole process, and changes to it apply
        to every caller

        @note replaces the public static member \c root, which is no longer public
    */
    static TypeScriptActionRootDataProvider getRoot() [dom=PROCESS_CONTROL] {
        # the provider is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("get the root data provider of the TypeScript action "
            "interface");
        TypeScriptActionInterface::checkRootUnchecked();
        return root;
    }

    #! Creates a connection for the given app
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the connections
        created with createConnection() are process-wide (qoretechnologies/qore#7185)
    */
    static string createConnection(string app, JavaScriptObject opts) [dom=PROCESS_CONTROL] {
        # the connection map is process-wide; refused before the options are read (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("create a connection in the TypeScript action connection map");
        return TypeScriptActionInterface::createConnection(app, opts.toData());
    }

    #! Creates a connection for the given app
    /**
        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the connections
        created with createConnection() are process-wide and hold the options, including the credentials, that
        trusted code gave them
    */
    static string createConnection(string app, *hash<auto> opts) [dom=PROCESS_CONTROL] {
        # the connection map is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("create a connection in the TypeScript action connection map");
        hash<auto> config;
        if (opts) {
            map config{$1.key} = $1.value, opts.pairIterator();
        }
        if (!config.name.val()) {
            config.name = sprintf("app-%s", get_random_string());
        }
        if (!config.url.val()) {
            config.url = sprintf("tsrest-%s://", app);
        }
        if (cmap{config.name}) {
            throw "TYPESCRIPT-CONNECTION-ERROR", sprintf("Duplicate connection name %y", config.name);
        }
        TypeScriptAppRestConnection conn = aws_app_map{app.lwr()}
            ? new TypeScriptAwsAppRestConnection(config)
            : new TypeScriptAppRestConnection(config);
        cmap{config.name} = conn;
        return config.name;
    }

    #! Returns the connection object created with createConnection()
    /**
        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the connections
        created with createConnection() are process-wide and hold the options, including the credentials, that
        trusted code gave them
    */
    static AbstractConnection getConnection(string name) [dom=PROCESS_CONTROL] {
        # the connection map is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("get a connection from the TypeScript action connection map");
        if (*AbstractConnection rv = cmap{name}) {
            return rv;
        }
        throw "TYPESCRIPT-CONNECTION-ERROR", sprintf("No connection %y is available", name);
    }

    #! Executes the given app action with the given arguments
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the connections
        created with createConnection() are process-wide (qoretechnologies/qore#7185)
    */
    static auto execAppAction(string app, string action, string connection, *JavaScriptObject opts,
            *JavaScriptObject request_options, *bool silent) [dom=PROCESS_CONTROL] {
        # the connection map is process-wide; refused before the options are read (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("execute an action with a TypeScript action test connection");
        on_error if (!silent) {
            printf("%s\n", TSAI::getExceptionText($1));
        }
        return TypeScriptActionInterface::execAppActionIntern(app, action, connection, opts ? opts.toData() : NOTHING,
            request_options ? request_options.toData() : NOTHING);
    }

    #! Executes the given app action with the given arguments
    /**
        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the connections
        created with createConnection() are process-wide and hold the options, including the credentials, that
        trusted code gave them
    */
    static auto execAppActionIntern(string app, string action, string connection, auto req,
            *hash<auto> request_options) [dom=PROCESS_CONTROL] {
        # the connection map is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("use a connection of the TypeScript action connection map");
        *TypeScriptAppRestConnection conn = cmap{connection};
        if (!conn) {
            throw "TYPESCRIPT-ACTION-ERROR", sprintf("Unknown connection %y; known connections: %y",
                connection, keys cmap);
        }

        TypeScriptActionApiDataProvider p =
            TypeScriptActionInterface::getDataProvider(app, conn).getChildProviderEx(action);
        try {
            return p.makeNormalizedRequest(req, request_options);
        } catch (hash<ExceptionInfo> ex) {
            #printf("%s\n", get_exception_string(ex));
            rethrow;
        }
    }

    #! Returns any URL template options for the given application
    static *hash<string, bool> getUrlTemplateOptions(string app) {
        return atmap{app.lwr()};
    }

    #! Returns REST options for the given app
    static hash<auto> getRestConfig(string app, *hash<auto> config) {
        string appname = app.lwr();
        # read first: setConnectionMaps() stores this entry after those of the other maps
        *hash<auto> opts = armap{appname};
        if (!opts) {
            # the registered apps are listed only for trusted code (qoretechnologies/qore#6749)
            if (!SandboxManager::isProcessWideRegistrationAllowed()) {
                throw "TYPESCRIPT-APP-ERROR", sprintf("Cannot find any REST options for app %y", app);
            }
            throw "TYPESCRIPT-APP-ERROR", sprintf("Cannot find any REST options for app %y (apps with REST options "
                "registered: %y)", app, keys armap);
        }
        if ((*string url = aumap{appname}).val()) {
            config.url = url;
        }
        *hash<auto> conn_opts = config.opts;
        config.opts = (map {$1.key: $1.value}, opts.pairIterator(), exists $1.value) + conn_opts;
        # an app's token arguments are the provider's own, and a connection's are added to them key by key instead
        # of replacing them as a whole: Qorus writes "oauth2_app" into a connection's token arguments for a client
        # whose secret it does not hold, and with that the app's (Shopify's "expiring") were never sent
        # (qoretechnologies/qorus#1125).  A connection's value of the same key still wins
        if (opts.oauth2_token_args.typeCode() == NT_HASH && conn_opts.oauth2_token_args.typeCode() == NT_HASH) {
            config.opts.oauth2_token_args = opts.oauth2_token_args + conn_opts.oauth2_token_args;
        }
        if (*hash<string, bool> url_template_options = atmap{appname}) {
            if (config.url.val()) {
                config.url = TypeScriptActionInterface::processUrl(config.url, config.opts, url_template_options);
            }
        }
        return config;
    }

    #! Substitutes the URL template options of an app's connection into a URL
    /** @param url the URL, with \c {{option}} placeholders
        @param opts the connection's options
        @param url_template_options the options that the app substitutes into its URLs

        @return the URL with the placeholders replaced

        Every option value must be a scalar; container values (\c hash, \c list, \c object) are refused.

        A placeholder in the host name of an absolute URL, as in \c https://{{shop}}.myshopify.com, is given the
        host name part that its value names: the value can be the part alone (\c mystore) or the complete host
        name (\c mystore.myshopify.com), with or without \c https:// and a trailing \c /.  The value must then be
        a host name part: letters, digits, \c - and \c ., with a port only when the placeholder ends the host
        name, so that a value cannot direct the connection or its OAuth2 authorization to another host.

        A value with an \c https:// scheme in the host name of an \c http:// or \c https:// URL gives the URL its
        scheme; a value with an \c http:// scheme gives an \c https:// URL its scheme only when the placeholder
        names the whole host (as in \c https://{{host}}/jsonrpc for a local or self-hosted server) — for templates
        with fixed text around the placeholder (such as \c https://{{shop}}.myshopify.com), a value's \c http://
        scheme is ignored so the template keeps \c https://.  URLs with other schemes (such as
        \c tsrest-shopify://) are not rewritten and keep their scheme.

        A placeholder outside a host name, in a path or a query, is converted to a string and checked before and
        after substitution: values that are URLs or network-path references (including substitutions that turn a
        relative URL into a network-path reference starting with \c //, an absolute URL, or a hostless \c scheme:path
        URI), ASCII control characters and \c # (anywhere outside a host), \c & (in a query), and \c ?, backslashes,
        \c %00, and literal, percent-encoded, double-encoded, encoded-backslash, or parameter-delimited dot-segment
        traversal (\c .., \c %2e%2e, \c .%2e, \c %2e., \c ..;, \c ..%5c, \c %252e%252e, \c ..%252f) in a path are
        refused.

        @throw CONNECTION-OPTION-ERROR the value of a placeholder is not a scalar, is not a valid host name part
        (in a host name), is a URL or turns a relative URL into a network-path, absolute, or scheme-prefixed URL, or
        contains refused path, query, fragment, or control characters (outside a host name)
    */
    static string processUrl(string url, hash<auto> opts, hash<string, bool> url_template_options) {
        foreach string pat in (keys url_template_options) {
            if (exists opts{pat}) {
                int tc = opts{pat}.typeCode();
                if (tc == NT_HASH || tc == NT_LIST || tc == NT_OBJECT) {
                    throw "CONNECTION-OPTION-ERROR", sprintf("connection option %y has an invalid %s value; "
                        "expected a scalar value", pat, opts{pat}.type());
                }
            }
            string tag = "{{" + pat + "}}";
            *string host = (url =~ x/\A[A-Za-z][A-Za-z0-9+.-]*:\/\/([^\/?#]*)/)[0];
            if (host && host.find(tag) >= 0) {
                # a value with an https:// scheme upgrades an http(s) URL; an http:// value sets the scheme only
                # when the placeholder names the entire host (e.g. a local or self-hosted server), so templates
                # with fixed host text (such as *.myshopify.com) keep https://.  regex_subst() only matches
                # "\A[Hh][Tt][Tt][Pp][Ss]?://", so non-http schemes keep their own scheme
                *string scheme = (opts{pat}.typeCode() == NT_STRING)
                    ? (opts{pat} =~ x/\A\s*([Hh][Tt][Tt][Pp][Ss]?):\/\//)[0]
                    : NOTHING;
                url = replace(url, tag, TypeScriptActionInterface::getHostTemplateValue(pat, opts{pat}, host,
                    tag));
                if (scheme && (scheme.lwr() == "https" || host == tag)) {
                    url = regex_subst(url, "\\A[Hh][Tt][Tt][Pp][Ss]?://", scheme.lwr() + "://");
                }
                continue;
            }
            string val = exists opts{pat} ? opts{pat}.toString() : "";
            # outside a host name, a value that is a URL would replace the host before it, or be taken as the
            # URL of a relative path, and send the request elsewhere
            if (val =~ /\A\s*([A-Za-z][A-Za-z0-9+.-]*:)?\/\//) {
                throw "CONNECTION-OPTION-ERROR", sprintf("connection option %y has a value that is a URL; "
                    "the option is not a host name, so enter its value alone", pat);
            }
            int tag_pos = url.find(tag);
            if (tag_pos >= 0 && val.val()) {
                if (val =~ /[\x00-\x1f\x7f#]/) {
                    throw "CONNECTION-OPTION-ERROR", sprintf("connection option %y contains invalid URL characters",
                        pat);
                }
                int qpos = url.find("?");
                bool in_path = qpos < 0 || tag_pos < qpos;
                bool in_query = qpos >= 0 && url.find(tag, qpos + 1) >= 0;
                if (in_query && val.find("&") >= 0) {
                    throw "CONNECTION-OPTION-ERROR", sprintf("connection option %y contains an invalid query "
                        "delimiter", pat);
                }
                if (in_path && (val.find("?") >= 0 || val.find("\\") >= 0
                        || val =~ /%00/
                        || val =~ /(?:\A|\/|%2[Ff]|%5[Cc]|%252[Ff]|%255[Cc])(?:\.|%2[Ee]|%252[Ee]){2}(?:\/|%2[Ff]|%5[Cc]|%252[Ff]|%255[Cc]|;|\z)/)) {
                    throw "CONNECTION-OPTION-ERROR", sprintf("connection option %y contains invalid path characters "
                        "or traversal", pat);
                }
            }
            string new_url = replace(url, tag, val);
            if ((new_url =~ /\A\s*(?:[A-Za-z][A-Za-z0-9+.-]*:)?\/\//
                    && url !~ /\A\s*(?:[A-Za-z][A-Za-z0-9+.-]*:)?\/\//)
                || (new_url =~ /\A\s*[A-Za-z][A-Za-z0-9+.-]*:/
                    && url !~ /\A\s*[A-Za-z][A-Za-z0-9+.-]*:/)) {
                throw "CONNECTION-OPTION-ERROR", sprintf("connection option %y has a value that is a URL; "
                    "the option is not a host name, so enter its value alone", pat);
            }
            url = new_url;
        }
        return url;
    }

    #! Returns the host name part that the value of a URL template option in a host name names
    /** @param pat the option
        @param value the option's value
        @param host the host name of the URL template, with its placeholders
        @param tag the option's placeholder

        @return the host name part, or an empty string for no value

        @throw CONNECTION-OPTION-ERROR the value is not a host name part
    */
    private:internal static string getHostTemplateValue(string pat, auto value, string host, string tag) {
        if (!exists value || value === "") {
            return "";
        }
        string str = trim(value.toString());
        # a complete URL or host name: the scheme and a trailing "/" are not part of the host name
        str = regex_subst(str, "\\A[Hh][Tt][Tt][Pp][Ss]?://", "");
        str = regex_subst(str, "/+\\z", "");
        # the text that the template puts after the placeholder in the host name, as ".myshopify.com" in
        # "{{shop}}.myshopify.com"; a value that already ends with it is the complete host name
        string prefix = host.substr(0, host.find(tag));
        string suffix = host.substr(host.find(tag) + tag.size());
        if (suffix.val() && suffix.find("{{") < 0 && str.size() > suffix.size()
            && str.substr(-suffix.size()).lwr() == suffix.lwr()) {
            str = str.substr(0, str.size() - suffix.size());
            # and with it the text before the placeholder, as "sqs." in "sqs.{{region}}.amazonaws.com"
            if (prefix.val() && prefix.find("}}") < 0 && str.size() > prefix.size()
                && str.substr(0, prefix.size()).lwr() == prefix.lwr()) {
                str = str.substr(prefix.size());
            }
        }
        # a port can follow only a placeholder that ends the host name; ASCII-only and \A..\z so neither
        # trailing newlines nor Unicode caseless folds (e.g. U+212A KELVIN SIGN) match
        if (str !~ /\A[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*\z/
            && (suffix.val()
                || str !~ /\A[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*:[0-9]{1,5}\z/)) {
            string example = suffix.val() && suffix.find("{{") < 0
                ? sprintf("; enter the name alone (for example \"mystore\") or the complete host name (for "
                    "example \"mystore%s\")", suffix)
                : "; enter a host name, for example \"example.com\"";
            throw "CONNECTION-OPTION-ERROR", sprintf("connection option %y is not a valid host name%s", pat, example);
        }
        return str;
    }

    static *string getDynamicAppPath(*string app) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("get the path of a dynamic app of the TypeScript action "
            "interface");
        return TypeScriptActionInterface::getDynamicAppPathUnchecked(app);
    }

    #! The unchecked implementation of getDynamicAppPath(), for the module's own code
    private:internal static *string getDynamicAppPathUnchecked(*string app) {
        if (!app) {
            return;
        }
        if (exists (*string rn = appcasemap{app})) {
            app = rn;
        }
        return initialized_appmap{app}.app.info.path ?? appmap{app}.app.info.path;
    }

    static *string getUrlOptionForApp(string app) {
        return app_url_option_map{app.lwr()};
    }

    #! Returns the secret URL path masking configuration for an app, or @ref nothing
    /** Controls how @ref TypeScriptAppRestConnection masks secret segments in the connection URL path in
        connection info, \c safe_url, \c getSafeUrl(), ping results, and error texts:
        - @ref True (or automatically when an app has no fixed \c rest.url and its \c url option is marked
          \c sensitive: \c True): the entire non-root path is replaced with \c "/<masked>" (and any query with
          \c "?<masked>")
        - a non-empty regex string: if the regex has capture group(s), each non-empty captured group is replaced
          with \c "<masked>"; if the regex has no capture group, everything from the start of the match to the
          end of the path is replaced with \c "<masked>"; if the regex does not match or raises a regex error,
          masking fails closed to \c "/<masked>"
        - @ref False "False": explicitly disables automatic masking
    */
    static auto getSecretUrlPathForApp(string app) {
        return app_secret_url_path_map{app.lwr()};
    }

    #! Returns the rules that fail a ping of an app's connection whose successful response reports an error
    /** @param app the app name

        @return the app's \c ping_response_errors REST modifier, as getPingResponseErrorRules() checked it, or
        @ref nothing if the app has none

        @see TypeScriptAppRestConnection::validatePingResponse()

        @since %TypeScriptActionInterface 1.1
    */
    static *list<hash<auto>> getPingResponseErrors(string app) {
        return app_ping_response_error_map{app.lwr()};
    }

    #! Returns the checked \c ping_response_errors REST modifier of an app
    /** Each rule is a hash with:
        - \c path (required string): the dot-separated path of a value in the deserialized response body; a
          numeric part indexes a list
        - \c value (optional string, number or boolean): the value at \c path that reports the error; without it,
          any value at \c path other than \c null reports it
        - \c message (required string): the error message for the user
        - \c message_path (optional string): the path of a string in the body that is added to the message

        @param app the app name, for the error message
        @param rules the REST modifier's value

        @return the rules, with only the keys above

        @throw REST-MODIFIER-ERROR the value is not a list of such rules
    */
    private:internal static list<hash<auto>> getPingResponseErrorRules(string app, auto rules) {
        if (rules.typeCode() != NT_LIST) {
            throw "REST-MODIFIER-ERROR", sprintf("app %y: the 'ping_response_errors' REST modifier option must be a "
                "list of rules; got type %y instead", app, rules.fullType());
        }
        list<hash<auto>> rv = ();
        foreach auto rule in (rules) {
            string label = sprintf("app %y: 'ping_response_errors' rule %d", app, $#);
            if (rule.typeCode() != NT_HASH) {
                throw "REST-MODIFIER-ERROR", sprintf("%s must be a hash; got type %y instead", label,
                    rule.fullType());
            }
            if (*hash<auto> unknown = rule - ("path", "value", "message", "message_path")) {
                throw "REST-MODIFIER-ERROR", sprintf("%s has unknown keys %y; expecting \"path\", \"value\", "
                    "\"message\" and \"message_path\"", label, keys unknown);
            }
            foreach string key in ("path", "message") {
                if (rule{key}.typeCode() != NT_STRING || !rule{key}.val()) {
                    throw "REST-MODIFIER-ERROR", sprintf("%s needs a non-empty string %y; got %y", label, key,
                        rule{key});
                }
            }
            if (exists rule.message_path && (rule.message_path.typeCode() != NT_STRING || !rule.message_path.val())) {
                throw "REST-MODIFIER-ERROR", sprintf("%s: \"message_path\" must be a non-empty string; got %y",
                    label, rule.message_path);
            }
            if (rule.hasKey("value") && exists rule.value && !inlist(rule.value.typeCode(),
                    (NT_STRING, NT_INT, NT_FLOAT, NT_NUMBER, NT_BOOLEAN))) {
                throw "REST-MODIFIER-ERROR", sprintf("%s: \"value\" must be a string, number or boolean; got type "
                    "%y", label, rule.value.fullType());
            }
            hash<auto> checked = rule{"path", "message"};
            if (exists rule.value) {
                checked.value = rule.value;
            }
            if (exists rule.message_path) {
                checked.message_path = rule.message_path;
            }
            rv += checked;
        }
        return rv;
    }

    #! Returns the connection post-auth function of an app from the module's process-wide call map
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the call map is
        process-wide and holds the calls of the apps that trusted code registered; the module's own connections make
        the calls for sandboxed code
    */
    static *hash<AsyncCallInfo> getPostAuthCall(string app) [dom=PROCESS_CONTROL] {
        # the call map is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("get a post-auth call from the TypeScript action call map");
        return TsaiProcessState::getPostAuthCall(app);
    }

    #! Returns the connection post-auth-code function of an app from the module's process-wide call map
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the call map is
        process-wide and holds the calls of the apps that trusted code registered; the module's own connections make
        the calls for sandboxed code
    */
    static *hash<AsyncCallInfo> getPostAuthCodeCall(string app) [dom=PROCESS_CONTROL] {
        # the call map is process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("get a post-auth-code call from the TypeScript action call map");
        return TsaiProcessState::getPostAuthCodeCall(app);
    }

    static bool appSupportsEvents(string app) {
        return exists emap{app.lwr()};
    }

    static bool appSupportsRecords(string app) {
        string appname = app.lwr();
        return exists smap{appname} || exists crmap{appname} || exists updmap{appname} || exists upsmap{appname}
            || dmap{appname};
    }

    #! Returns the connection update options of an app, which include a function of the app
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the options are
        process-wide and hold a call of an app that trusted code registered; the module's own data providers make the
        call for sandboxed code
    */
    static *hash<auto> getConnectionUpdateOptions(string app) [dom=PROCESS_CONTROL] {
        # the options hold a process-wide call (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("get the connection update options of an app of the "
            "TypeScript action interface");
        return TsaiProcessState::getConnectionUpdateOptions(app);
    }

    static setupConsoleLogger(LoggerLevel level = LoggerLevel::LevelInfo) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("set the logger of the TypeScript action interface");
        Logger logger("qore-ts-api-console", level);
        logger.addAppender(new StdoutAppender());
        DataProvider::setGlobalLogger(logger);
    }

    static registerLogger(LoggerInterface logger) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("set the logger of the TypeScript action interface");
        DataProvider::setGlobalLogger(logger);
    }

    #! Registers an API for creating a webhook
    /** @param create a callable value taking a hash argument with the following keys:
        - method (string): the HTTP method for the webhook
        - auth (int): one of:
          - QAUTH_NONE = 0 -> no auth required
          - QAUTH_QORUS = 1 -> authentication required
        - perms (list of strings): an optional list of string permissions when \c auth is 1
        - callback (code): a callback taking the arguments passed to the webhook to generate events
        This callback must return a hash with \c url and \c ctx keys providing a URL string for the URL used for the
        webhook, and a context object for destroying the webhook, respectively
        @param destroy a callable value taking the hash returned by the \a create callback
    */
    static registerWebhookCreateDestroyApis(code create, code destroy) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("register the webhook APIs of the TypeScript action interface");
        if (WebhookCreate) {
            throw "WEBHOOK-API-ERROR", "There are already webhook creation and deletion APIs in place";
        }
        WebhookCreate = create;
        WebhookDelete = destroy;
    }

    #! Create a webhook and return the public URL for it
    /** @param h hash with the following keys for the webhook
        - method (string): the HTTP method for the webhook
        - auth (int): one of:
          - QAUTH_NONE = 0 -> no auth required
          - QAUTH_QORUS = 1 -> authentication required
        - perms (list of strings): an optional list of string permissions when \c auth is 1
        - callback (code): a callback taking the arguments passed to the webhook to generate events

        @return the hash returned by the create callback with \c url and \c ctx keys

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the webhook APIs
        are those that trusted code registered for the whole process
    */
    static hash<auto> createWebhook(hash<auto> h) [dom=PROCESS_CONTROL] {
        # the webhook API is the host's (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("create a webhook with the host's webhook API");
        if (!WebhookCreate) {
            throw "WEBHOOK-API-ERROR", "Cannot create a webhook; there is no webhook creation API in place";
        }
        return TypeScriptActionInterface::WebhookCreate(h);
    }

    #! Destroy a webhook identified by the URL given as an argument
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the webhook APIs
        are those that trusted code registered for the whole process
    */
    static deleteWebhook(hash<auto> info) [dom=PROCESS_CONTROL] {
        # the webhook API is the host's (qoretechnologies/qore#6749)
        TsaiProcessState::checkHostScope("delete a webhook with the host's webhook API");
        if (!WebhookDelete) {
            throw "WEBHOOK-API-ERROR", "Cannot delete a webhook; there is no webhook deletion API in place";
        }
        TypeScriptActionInterface::WebhookDelete(info);
    }

    #! Returns a REST schema data provider for the given app (supports Swagger 2.0 and OpenAPI 3.0/3.1)
    /** @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the provider that
        the module keeps for the app is shared by every caller (its REST client, logger and debug collector can be
        set), and so is the app's schema, which any provider of it gives out with \c getSchema()
        (qoretechnologies/qore#7185); the module's own providers use the schema for sandboxed callers
    */
    static RestSchemaDataProvider getSchemaDataProvider(string app, *string schema_name) [dom=PROCESS_CONTROL] {
        # process-wide (qoretechnologies/qore#7185)
        TsaiProcessState::checkHostScope("get the REST schema data provider of a TypeScript app");
        return TypeScriptActionInterface::getSchemaDataProviderUnchecked(app, schema_name);
    }

    #! Returns the schema of an app
    private:internal static AbstractRestSchemaValidator getAppSchema(string app, *string schema_name) {
        string appname = app.lwr();
        *AbstractRestSchemaValidator schema = exists schema_name
            ? app_schema_schema_map{appname}{schema_name}
            : app_schema_map{appname};
        if (!schema) {
            if (exists schema_name) {
                throw "APP-ERROR", sprintf("App %y has no REST schema %y", app, schema_name);
            } else {
                throw "APP-ERROR", sprintf("App %y has no REST schema", app);
            }
        }
        return schema;
    }

    #! The unchecked implementation of getSchemaDataProvider(), for the module's own code: the shared provider
    private:internal static RestSchemaDataProvider getSchemaDataProviderUnchecked(string app, *string schema_name) {
        string appname = app.lwr();
        *RestSchemaDataProvider rv = exists schema_name
            ? app_schema_schema_dp{appname}{schema_name}
            : app_schema_dp{appname};
        if (!rv) {
            rv = new RestSchemaDataProvider(TypeScriptActionInterface::getAppSchema(app, schema_name));
            if (exists schema_name) {
                app_schema_schema_dp{appname}{schema_name} = rv;
            } else {
                app_schema_dp{appname} = rv;
            }
        }
        return rv;
    }

    private:internal static postProcessDynamicTypeInfo(*LoggerInterface logger, hash<AsyncCallInfo> call,
            *softlist<auto> args, reference<auto> info) {
        if (info.type != "hash") {
            return;
        }
        postProcessDynamicTypeInfoIntern(logger, call, args, \info);
    }

    private:internal static postProcessDynamicTypeInfoIntern(*LoggerInterface logger, hash<AsyncCallInfo> call,
            *softlist<auto> args, reference<*hash<auto>> info) {
        if (args[0].conn_name && (auto req = TSAI::getDataContext())) {
            TSAI::info("postProcessDynamicTypeInfoIntern(): using the %s of the context", req.type());
            if (req.typeCode() == NT_LIST) {
                # can be a list when the context data is set as the acutal args from ts-proxy
                args = req;
            } else if (req.typeCode() == NT_HASH) {
                # can be a hash when the context data is set in the local process as the options
                args[0].opts = req;
            }
        }
        postProcessTypeFields(logger, call, args, \info.fields);
    }

    #! Replaces the functions of the fields, and of the fields in their types, with the values that they return
    /** The functions exist only in the program that returned the type: a type that leaves it has the values
    */
    private:internal static postProcessTypeFields(*LoggerInterface logger, hash<AsyncCallInfo> call,
            *softlist<auto> args, reference<*hash<auto>> fields) {
        foreach hash<auto> i in (fields.pairIterator()) {
            postProcessFieldType(logger, call, args, \fields{i.key});
            if (i.value.get_allowed_values.callp()) {
                code c = remove fields{i.key}.get_allowed_values;
                hash<AsyncCallInfo> new_call = call;
                new_call.type = "get_allowed_values";
                new_call.label = sprintf("Ad-hoc reference data function for app %y action %y option %y field %y",
                    call.app, call.action, call.key, i.key),
                new_call.async_call = c;
                fields{i.key}.allowed_values = callFieldFunction(logger, new_call, args);
            }
            if (i.value.get_element_allowed_values.callp()) {
                code c = remove fields{i.key}.get_element_allowed_values;
                hash<AsyncCallInfo> new_call = call;
                new_call.type = "get_element_allowed_values";
                new_call.label = sprintf("Ad-hoc element reference data function for app %y action %y option %y "
                    "field %y", call.app, call.action, call.key, i.key),
                new_call.async_call = c;
                fields{i.key}.element_allowed_values = callFieldFunction(logger, new_call, args);
            }
            if (i.value.get_default_value.callp()) {
                code c = remove fields{i.key}.get_default_value;
                hash<AsyncCallInfo> new_call = call;
                new_call.type = "get_default_value";
                new_call.label = sprintf("Ad-hoc default value function for app %y action %y option %y field %y",
                    call.app, call.action, call.key, i.key),
                new_call.async_call = c;
                fields{i.key}.default_value = callFieldFunction(logger, new_call, args);
            }
        }
    }

    #! Replaces the functions in the type and in the element type of a description, if they have fields
    /** As for TypeScriptActionInterface::getType(), a type is a name, a description with the name in \c type, or a hash
        of fields
    */
    private:internal static postProcessFieldType(*LoggerInterface logger, hash<AsyncCallInfo> call,
            *softlist<auto> args, reference<auto> desc) {
        if (desc.typeCode() != NT_HASH) {
            return;
        }
        foreach string key in (("type", "element_type")) {
            if (desc{key}.typeCode() != NT_HASH) {
                continue;
            }
            if (desc{key}.type.typeCode() != NT_STRING) {
                postProcessTypeFields(logger, call, args, \desc{key});
                continue;
            }
            if (desc{key}.fields.typeCode() == NT_HASH) {
                postProcessTypeFields(logger, call, args, \desc{key}.fields);
            }
            postProcessFieldType(logger, call, args, \desc{key});
        }
    }

    #! Calls a function of a field of a dynamic type directly, in the program that returned it: it has no call key
    private:internal static auto callFieldFunction(*LoggerInterface logger, hash<AsyncCallInfo> call,
            *softlist<auto> args) {
        on_error rethrow $1.err, sprintf("%s (context: %s)", $1.desc, call.label);
        return TsaiProcessState::Internal.execAsyncValueDirect(logger, call, args);
    }

    #! Returns a copy of the type whose fields have the allowed values and default values for the request
    /** The type itself is not changed: it can be the type of the action, which is used for every request

        @param prov the data provider that the values are requested with
        @param req the option values of the request
        @param type the type to resolve

        @return the copy, which belongs to the request
    */
    static HashDataType getResolvedType(TypeScriptActionDataProviderBase prov, auto req, HashDataType type) {
        hash<string, AbstractDataProviderType> done = {};
        HashDataType rv = cast<HashDataType>(TsaiProcessState::copyType(type, \done));
        TypeScriptActionInterface::resolveDynamicType(prov, req, rv);
        return rv;
    }

    #! Sets the allowed values and default values for a request in the fields of the type
    /** The type is changed, so it must belong to the request; see getResolvedType()
    */
    static resolveDynamicType(TypeScriptActionDataProviderBase prov, auto req, HashDataType type) {
        hash<string, bool> done = {};
        TypeScriptActionInterface::resolveDynamicTypeIntern(prov, req, type, \done);
    }

    #! Sets the values in each type once: a type of a schema can contain itself
    private:internal static resolveDynamicTypeIntern(TypeScriptActionDataProviderBase prov, auto req,
            HashDataType type, reference<hash<string, bool>> done) {
        if (done{type.uniqueHash()}) {
            return;
        }
        done{type.uniqueHash()} = True;
        # find allowed values; the fields of a type of a schema have other classes
        foreach AbstractDataField f in (type.getFields().iterator()) {
            *hash<auto> attr = f.getAttributes();
            if (attr.ref_data.val()) {
                f.setAllowedValues(prov.getReferenceData(attr.ref_data, req) ?? (), f.getAllowedValuesCreatable());
                attr -= "ref_data";
                f.replaceAttributes(attr);
            }
            if (attr.element_ref_data.val()) {
                f.setElementAllowedValues(prov.getElementReferenceData(attr.element_ref_data, req) ?? (),
                    f.getElementAllowedValuesCreatable());
                attr -= "element_ref_data";
                f.replaceAttributes(attr);
            }
            if (AnswerFunctionsHelper::isAnswerKey(attr.get_default_value)) {
                # only this process has the function of an answer: the field has the value itself instead
                auto v;
                {
                    DataProviderContextHelper current(prov);
                    v = f.getDefaultValue();
                }
                attr -= ("get_default_value", "default_ref_data");
                f.replaceAttributes(attr);
                try {
                    f.setDefaultValue(v);
                } catch (hash<ExceptionInfo> ex) {
                    TSAI::error("Failed to set the default value of field %y: %s", f.getName(),
                        TSAI::getExceptionText(ex));
                }
            } else if (attr.default_ref_data) {
                # a call registered for a sandboxed caller is kept in its own provider (see
                # TsaiProcessState::registerAsyncCallArgs()), so the call is looked up there first
                *hash<AsyncCallInfo> call;
                try {
                    call = TsaiProcessState::findCall(prov, attr.get_default_value);
                    auto v = prov.getAsyncValueWithCache(call, req, prov.getCallContextInfo(req));
                    f.setDefaultValue(v);
                    # the field returns the value of the request, and does not call the function again
                    attr -= "get_default_value";
                } catch (hash<ExceptionInfo> ex) {
                    TSAI::error("Failed to retrieve default value for field %y: %y: %s", f.getName(),
                        call.label ?? attr.get_default_value, TSAI::getExceptionText(ex));
                }
                attr -= "default_ref_data";
                f.replaceAttributes(attr);
            }
            AbstractDataProviderType t;
            if (AnswerFunctionsHelper::isAnswerKey(attr.dynamic_type)) {
                # as for the default value: the field has the type itself instead
                {
                    # the functions of the retrieved type belong to the provider as well
                    DataProviderContextHelper current(prov);
                    t = f.getType();
                }
                attr -= "dynamic_type";
                f.replaceAttributes(attr);
                cast<QoreDataField>(f).updateFieldType(t);
            } else {
                t = f.getType();
            }
            if (t instanceof HashDataType) {
                resolveDynamicTypeIntern(prov, req, cast<HashDataType>(t), \done);
            }
            if (t instanceof ListDataType) {
                ListDataType ldt = cast<ListDataType>(t);
                if (ldt.getElementType() instanceof HashDataType) {
                    resolveDynamicTypeIntern(prov, req, cast<HashDataType>(ldt.getElementType()), \done);
                }
            }
        }
    }

    private:internal static overrideTypes(string app, AbstractRestSchemaValidator schema, hash<auto> type_overrides) {
        foreach hash<auto> i in (type_overrides.pairIterator()) {
            list<string> l = i.key.split(".");
            string n = shift l;
            AbstractDataProviderType t = schema.getTypeForReference(n);
            if (!l) {
                # override existing type
                t = TypeScriptActionInterface::getModifiedType(app, n, t, i.value);
                schema.replaceTypeForReference(n, t);
            } else {
                TypeScriptActionApiWithSchemaDataProvider::overrideOptionType("schema-" + i.key, {
                    "app": app,
                    "action": "<all>",
                }, t, l, i.value, i.key);
            }
        }
    }

    static AbstractDataProviderType getModifiedType(string app, string opt, AbstractDataProviderType t,
            hash<auto> h, *ActionFunctionContext fctx) {
        if (h.type) {
            return TypeScriptActionInterface::getType("type", h.type, h.required, NOTHING, fctx);
        }

        QoreDataType rv;
        if (!(t instanceof QoreDataType)) {
            rv = new QoreDataType(new Type((rv ?? t).getBaseTypeName()));
        } else {
            rv = t.copy();
        }

        if (exists (*bool req = remove h.required)) {
            if (req) {
                if (!t.isMandatory()) {
                    TyeScriptTypeEditor::setMandatory(rv);
                }
            } else if (t.isMandatory()) {
                TyeScriptTypeEditor::setOrNothing(rv);
            }
        }

        map TyeScriptTypeEditor::setProp(rv, $1.key, $1.value),
            (remove h{"name", "display_name", "desc", "short_desc", "default_value"}).pairIterator();

        if (h) {
            throw "APP-ERROR", sprintf("App %y: cannot update the following attributes on REST schema types: %y", app, h);
        }

        return rv;
    }
}
}

namespace Priv {
class TyeScriptTypeEditor inherits QoreDataType {
    static setProp(QoreDataType t, string prop, auto val) {
        t{prop} = val;
    }

    static setMandatory(QoreDataType t) {
        if (t.name && t.name =~ /^\*/) {
            t.name = t.name[1..];
        }
        if (t.display_name && t.display_name =~ /^\*/) {
            t.display_name = t.display_name[1..];
        }
        t.or_nothing_type = False;
        remove t.accept_type_hash_simple."nothing";
        remove t.accept_type_hash."nothing";
        remove t.accept_type_hash_simple."null";
        remove t.accept_type_hash."null";
        remove t.return_type_hash_simple."nothing";
        remove t.return_type_hash."nothing";
        remove t.return_type_hash_simple."null";
        remove t.return_type_hash."null";
        remove t.base_type_hash{NT_NOTHING};
        remove t.base_type_hash{NT_NULL};
        t.type = t.type.getMandatoryType();
    }

    static setOrNothing(QoreDataType t) {
        if (t.name && t.name !~ /^\*/) {
            t.name = "*" + t.name;
        }
        if (t.display_name && t.display_name !~ /^\*/) {
            t.display_name = "*" + t.display_name;
        }
        t.or_nothing_type = True;
        t.accept_type_hash_simple."nothing" = t.accept_type_hash."nothing" = True;
        t.return_type_hash_simple."nothing" = t.return_type_hash."nothing" = True;
        if (!t.options."qore.no_null") {
            t.accept_type_hash_simple."null" = t.accept_type_hash."null" = True;
        }
        t.type = t.type.getOrNothingType();
    }
}

# For delayed app initialization
hashdecl AppInfo {
    #! The app info from JavaScript
    hash<auto> app;

    #! Synchronous local schema metadata refresher; owned by this app's JavaScript pool
    *code<auto()> schema_metadata;

    #! The current working directory
    string cwd = getcwd();

    #! Lazy-manifest apps: directory holding the app's index.js, loaded on first init
    /** When set, this AppInfo carries only lightweight manifest metadata (name,
        display_name, short_desc, desc) and no JS pool/closures; the real app
        implementation (and its SDK) is loaded from this path on demand by
        initAppIntern().  This lets the catalogue register all apps cheaply and
        only load the ones actually used (see registerPendingAppsFromIndex()).
    */
    *string pending_path;

    #! Callback to list tables for the app; required for apps that support record-based actions
    *hash<AsyncCallInfo> get_table_list;

    #! Callback to begine a transaction in the app; only supported for apps that support record-based actions
    *hash<AsyncCallInfo> begin_transaction;

    #! Callback to begin a transaction in the app; only supported for apps that support record-based actions
    /** must be declared if the app declares a begin_transaction callback
    */
    *hash<AsyncCallInfo> commit;

    #! Callback to roll back a transaction in the app; only supported for apps that support record-based actions
    /** must be declared if the app declares commit or begin_transaction callbacks
    */
    *hash<AsyncCallInfo> rollback;

    #! Callback to retrieve the record type for a given table; required for apps that support record-based actions
    /** must be declared if the app declares a get_table_list callback
    */
    *hash<AsyncCallInfo> get_record_type;

    #! Callback to make native searches for the app
    /** May only be declared if the app declares a get_table_list callback
    */
    *hash<AsyncCallInfo> search_records;

    #! Callback to create record(s) for the app
    /** May only be declared if the app declares a get_table_list callback
    */
    *hash<AsyncCallInfo> create_records;

    #! Callback to update record(s) for the app
    /** May only be declared if the app declares a get_table_list callback
    */
    *hash<AsyncCallInfo> update_records;

    #! Callback to upsert record(s) for the app
    /** May only be declared if the app declares a get_table_list callback
    */
    *hash<AsyncCallInfo> upsert_records;

    #! Callback to delete record(s) for the app
    /** May only be declared if the app declares a get_table_list callback
    */
    *hash<AsyncCallInfo> delete_records;

    #! Supported expressions with record-based options for the app
    /** May only be declared if the app declares a get_table_list callback
    */
    *hash<auto> expressions;

    #! Search options for the app
    /** May only be declared if the app declares \a get_table_list and \a search_records callbacks
    */
    *hash<auto> search_options;

    #! Create options for the app
    /** May only be declared if the app declares \a get_table_list and \a create_records callbacks
    */
    *hash<auto> create_options;

    #! Upsert options for the app
    /** May only be declared if the app declares \a get_table_list and \a upsert_records callbacks
    */
    *hash<auto> upsert_options;

    # The program pool info
    JavaScriptProgramPool pool;
}

# For delayed action initialization
hashdecl ActionInfo {
    # The action info from JavaScript
    hash<auto> action;

    # The program pool info
    JavaScriptProgramPool pool;

    # The catalogue has the action as waiting
    bool waiting = False;

    # The number of the call that is giving the action to the catalogue; the start of the app leaves the action to it
    *int owner;

    # A start that loaded the app's code entered the action
    bool loaded = False;

    # The host's own code registered the action, not the code of an app or a script
    bool host = False;

    # The number of removals of the app when the entry was taken to register the action
    int removals = 0;
}

#! What a start prepared of an app's identity and connection (see TypeScriptActionInterface::publishApp())
hashdecl AppConnectionInfo {
    #! The app for the catalogue; none if another module registers it there
    *hash<DataProviderAppInfo> app_info;
    #! The app's provider in the root provider
    *TypeScriptActionAppDataProvider prov;
    #! Actions that are registered with the app
    *list<hash<DataProviderActionInfo>> actions;
    #! The Google API of the app
    *hash<GoogleAppInfo> google_app;

    #! The name of the connection scheme, if the app has one
    *string scheme_name;
    *hash<ConnectionSchemeInfo> scheme;

    # the entries of the module's maps that a connection of the app needs; see setConnectionMaps()
    *hash<auto> rest_options;
    *string url;
    *hash<AsyncCallInfo> post_auth;
    *hash<AsyncCallInfo> post_auth_code;
    *hash<auto> conn_update;
    *hash<string, string> conn_opt_map;
    *string url_from_option;
    auto secret_url_path;
    *list<hash<auto>> ping_response_errors;
    bool aws = False;
    *hash<string, bool> url_template_options;
    #! the declaration of the app with the operator's client secret (see TypeScriptOperatorOAuth2::take())
    *hash<auto> operator_oauth2;
}

#! What a start prepared of an app (see TypeScriptActionInterface::publishApp())
hashdecl AppStartInfo {
    hash<AppInfo> info;
    #! The app's identity and connection, unless an earlier start registered the app without its action schemas
    *hash<AppConnectionInfo> conn;

    *AbstractRestSchemaValidator schema;
    *RestSchemaDataProvider schema_dp;
    *hash<string, AbstractRestSchemaValidator> schema_map;
    *hash<string, RestSchemaDataProvider> schema_map_dp;
    *bool include_response_headers;
    #! The app is registered without its action schemas
    *hash<ExceptionInfo> schema_error;

    #! The actions of the app's tables
    *list<hash<DataProviderActionInfo>> actions;
    *TypeScriptActionTablesDataProvider tables;
}
}

# private namespace
namespace TSAI {
# private class with convenience methods
class TSAI inherits TypeScriptActionInterface {
    #! Returns the value of a key of an exception's argument, which can be of any type
    /** Only a hash that has the key gives a value: a typed hash (such as the argument of a runtime error of %Qore) and
        an object raise an exception for a member that they do not have, which must not replace the original error;
        nothing is read of an object

        @param arg the argument of an exception, or a value in it
        @param key the key

        @return the value of the key, or @ref nothing "NOTHING" if \a arg is no hash or does not have the key
    */
    static auto getArgValue(auto arg, string key) {
        return arg.typeCode() == NT_HASH && arg.hasKey(key) ? arg{key} : NOTHING;
    }

    #! Returns the in-process server for the module's own code, which also serves sandboxed callers
    /** The public TypeScriptActionInterface::checkInProcessServer() refuses sandboxed code
    */
    static *JavaScriptInProcessPool checkInProcessServer() {
        return TsaiProcessState::checkInProcessServer();
    }

    #! Returns True if the process server runs, starting it on demand, for the module's own code
    /** The public TypeScriptActionInterface::checkServer() refuses sandboxed code
    */
    static bool checkServer() {
        return TsaiProcessState::checkServer();
    }

    static debug(string fmt, ...) {
        TSAI::logIntern(LoggerLevel::LevelDebug, fmt, argv, stdout);
    }

    static info(string fmt, ...) {
        TSAI::logIntern(LoggerLevel::LevelInfo, fmt, argv, stdout);
    }

    #! Only the status crosses the script boundary: a request error can include headers, URLs or response data
    static reportPoll(string app, string action, int state) {
        if (!state) {
            TSAI::warn("Polling recovered for @%s/%s", app, action);
        } else {
            string reason = state >= 100 && state <= 599 ? sprintf("HTTP %d", state)
                : state == -1 ? "no response from server" : "event function error";
            TSAI::warn("Polling failed for @%s/%s: %s", app, action, reason);
        }
    }

    static warn(string fmt, ...) {
        TSAI::logIntern(LoggerLevel::LevelWarn, fmt, argv, stderr);
    }

    #! Writes the warning that a search ended at a short page that the app gave again unchanged
    /** The app is not given an offset, so a real second page that is the same can't be told apart from a repeat: the
        end of the search is written (qoretechnologies/qore#10000).  The warning is written with the provider's logger,
        or with the module's if the provider has none.  The text names the app, the action, the provider and the number
        of records of the page that was dropped, and no value of a record.  A logger that fails because the thread is
        stopped doesn't end the search; the stop is raised by the next operation that checks for it

        @param prov the provider of the search
        @param records the number of records of the page that was dropped
    */
    static warnRepeatedPage(TypeScriptActionRecordBasedDataProvider prov, int records) {
        string fmt = "@%s/%s %y: the search ended at a page of %d record(s) that the app gave again unchanged after the "
            "page before it; the page given again was dropped.  An app must give an empty answer after its last record "
            "(see the record-based app development guide)";
        *LoggerInterface logger = prov.getLogger();
        if (!logger) {
            TSAI::warn(fmt, prov.app, prov.action, prov.getName(), records);
            return;
        }
        try {
            logger.logArgs(LoggerLevel::LevelWarn, fmt, (prov.app, prov.action, prov.getName(), records));
        } catch () {
            if (!TSAI::isStopped()) {
                rethrow;
            }
        }
    }

    static error(string fmt, ...) {
        TSAI::logIntern(LoggerLevel::LevelError, fmt, argv, stderr);
    }

    static fatal(string fmt, ...) {
        TSAI::logIntern(LoggerLevel::LevelFatal, fmt, argv, stderr);
    }

    #! Returns the text of an exception for a log, without the data of errors (see TypeScriptProxy::exceptionText())
    static string getExceptionText(hash<ExceptionInfo> ex) {
        try {
            ex = TSAI::withoutChildData(ex);
        } catch (hash<ExceptionInfo> reason) {
            return TypeScriptProxy::errorCodeText(ex, reason);
        }
        return TypeScriptProxy::exceptionText(ex);
    }

    #! Returns the code and the text of an exception for a log, on one line and without the data of errors
    /** Only the codes if the text cannot be made (see TypeScriptProxy::exceptionText())
    */
    static string getErrorLine(hash<ExceptionInfo> ex) {
        try {
            ex = TypeScriptProxy::withoutErrorData(TSAI::withoutChildData(ex));
            return sprintf("%s: %s", ex.err, TSAI::firstLine(ex.desc));
        } catch (hash<ExceptionInfo> reason) {
            return TypeScriptProxy::errorCodeText(ex, reason);
        }
    }

    #! The error of a search while a call of it runs, and after one that ended before its own error could be kept
    const SearchEndedError = {
        "err": "SEARCH-ERROR",
        "desc": "another call of this search is running, or the last one did not end normally; start the search again",
    };

    #! The error of a search after a call that ended as its thread was cancelled or its program was stopped
    const SearchCancelledError = {
        "err": "SEARCH-ERROR",
        "desc": "an earlier call of this search was cancelled or stopped; start the search again",
    };

    #! Returns the error that every further call of a search raises after the given one: its code and its text
    /** The data of errors are left out.  A cancelled thread and a stopped program concern only the call that they ended:
        the code would tell a later caller that it is cancelled itself
    */
    static hash<auto> getSearchFailure(hash<ExceptionInfo> ex) {
        if (ex.err == "THREAD-CANCELLED" || ex.err == "PROGRAM-INTERRUPTED") {
            return SearchCancelledError;
        }
        ex = TypeScriptProxy::withoutErrorData(TSAI::withoutChildData(ex));
        return {"err": ex.err, "desc": ex.desc};
    }

    #! Raises the error of a search that has ended with one; if the calling thread is cancelled, that comes first
    static throwSearchFailure(hash<auto> failure) {
        if (thread_cancelled()) {
            hash<ExceptionInfo> ex = <ExceptionInfo>{
                "err": "THREAD-CANCELLED",
                "desc": "the thread was cancelled while it read the records of a search",
            };
            TSAI::raiseStop(ex);
            # the cancellation is deferred
            throw ex.err, ex.desc;
        }
        throw failure.err, failure.desc;
    }

    #! The codes of errors whose text has names only, and is kept in the error of a type; see rethrowTypeError()
    const TypeErrorsKept = {
        "APP-ERROR": True,
        "DATA-PROVIDER-REGISTRATION-DENIED": True,
        "PROGRAM-INTERRUPTED": True,
        "SANDBOX-REGISTRATION-ERROR": True,
        "THREAD-CANCELLED": True,
    };

    #! Raises an error of a type or field that is made from a description, without the values in its text
    /** The texts of the types and fields have the default value or the choice that is not accepted, and those can be
        data of an account; only the texts of the errors in @ref TypeErrorsKept are kept.  Called in a catch block and
        not in an "on_error" statement, where this exception would be added to the original one
    */
    static rethrowTypeError(hash<ExceptionInfo> ex) {
        TSAI::raiseStop(ex);
        if (TypeErrorsKept{ex.err}) {
            throw ex.err, ex.desc;
        }
        throw ex.err, "the default value, a choice or another attribute is not accepted with this type";
    }

    #! Replaces the text of an error of a helper process, which has the data of the error, by the one for a log
    private:internal static hash<ExceptionInfo> withoutChildData(hash<ExceptionInfo> ex) {
        if (*string desc = _ts_child_error.desc) {
            # text can have been added to it on the way to here
            if (ex.desc.typeCode() == NT_STRING && ex.desc.find(desc) >= 0) {
                ex.desc = replace(ex.desc, desc, _ts_child_error.text);
                if (ex.err == "JAVASCRIPT-ASYNC-ERROR") {
                    # the text of this error is made from the message in its argument
                    ex.arg = {"message": ex.desc};
                }
            }
        }
        if (ex.next) {
            ex.next = TSAI::withoutChildData(ex.next);
        }
        return ex;
    }

    static logArgs(Logger::LoggerLevel level, string fmt, *list<auto> args) {
        TSAI::logIntern(level, fmt, args, stderr);
    }

    #! Returns the data context of the thread; the module's code reads it only here
    /** In a tenant's call, it is a plain-data copy (see TenantActionRunner)

        @throw TS-TENANT-ERROR a tenant's call reads a data context that is not plain data
    */
    static auto getDataContext() {
        auto rv = DataProviderDataContextHelper::get();
        if (!exists rv && (*hash<auto> err = _tenant_call.data_context_error)) {
            # the call fails with this error also if the code between here and the runner handles or wraps it
            _tenant_call.data_context_read = True;
            throw "TS-TENANT-ERROR", err.desc, err.arg;
        }
        return rv;
    }

    #! Returns the data context of the thread if it is a hash; see getDataContext()
    static *hash<auto> getDataContextHash() {
        auto rv = TSAI::getDataContext();
        return rv.typeCode() == NT_HASH ? rv : NOTHING;
    }

    #! Maximum length of a message of a tenant's call in the host's log; see logIntern()
    const MaxTenantMessage = 512;

    #! Returns True if the current code serves a tenant: sandboxed code, or a tenant's call in its own program
    static bool forTenant() {
        return _ts_tenant_calls || _tenant_call || !SandboxManager::isProcessWideRegistrationAllowed() ? True : False;
    }

    #! Logs a message with the module's logger
    /** A message logged while serving a tenant can hold text that the tenant controls (its errors, field names and
        call stacks): only its first line goes to the host's log, bounded and marked as a tenant's, so that a tenant
        can neither flood the host's log nor write lines of its own to it (qoretechnologies/qore#7185).

        Each string of the arguments, also in their lists and hashes, is cut at its first line before the message is
        formatted, as a format such as \c "%y" can write a line break of a string escaped, which keeps the text after
        it on the message's first line; only as much of the arguments is copied as the message can have

        In a thread that was stopped (see isStopped()) the message is not written if the logging raises an error, and
        the code after the message runs; any other error of the logging is raised
    */
    static logIntern(Logger::LoggerLevel level, string fmt, *list<auto> args, File out) {
        try {
            TSAI::writeMessage(level, fmt, args, out);
        } catch () {
            if (!TSAI::isStopped()) {
                rethrow;
            }
        }
    }

    #! Returns True if the thread was stopped: cancelled, or its program was interrupted or has reached a limit
    /** The error of the stop is not hidden by this: the next operation that checks for it raises it again.  The message
        of a log is not written with defer_thread_cancel(), as a logger can wait without a limit, for example for a
        reader of the standard output, and nothing could then end the thread.

        The few lines that belong to the end of a tenant's function are the exception, as its error or its count would
        be lost: its rejections, a refused builtin (once for each action), the memory limit, and what the storing of a
        connection's changed options logs (TenantActionRunner::applyConnectionUpdate()), which also the caller's end
        must not stop
    */
    static bool isStopped() {
        # taking a lock checks for each kind of stop; this one is made for the check, so no thread waits for another
        Mutex m();
        try {
            m.lock();
        } catch () {
            return True;
        }
        m.unlock();
        return False;
    }

    #! Returns True for the error code of a stop that was requested, and stays pending until its code has ended
    static bool isStopRequest(string err) {
        return err == "THREAD-CANCELLED" || err == "PROGRAM-INTERRUPTED";
    }

    #! Raises the stop that ended the caller's code, if the error is that of a stop and the stop is still pending
    /** Only a cancellation and an interrupt are requests, which stay pending.  The error of a limit is not always
        raised again by the next check: that of the stack never is, that of the memory only while too much is in use,
        and that of the time only in the call that has the limit.  So it stays the caller's error, and a cancellation
        that came after it is raised by the next check of the caller.

        Called before an error is raised again without its argument, or with a copy of it: a CancellationScope of the
        caller knows its own cancellation only by the argument itself (CancellationScope::isOwn()).  The pending stop
        raises itself, with its own text; nothing of the given error is in it.  Otherwise the method returns, and the
        caller raises the error as any other one.  With more than one cancelled scope, the outermost one raises itself,
        which can be another one than that of the given error: its stop ends the inner code as well.

        @param ex the error; the code of a stop can also be one that an app gave to an error of its own
    */
    static raiseStop(hash<ExceptionInfo> ex) {
        if (TSAI::isStopRequest(ex.err)) {
            # taking a lock checks for each kind of stop (see isStopped())
            Mutex m();
            AutoLock al(m);
        }
    }

    #! Writes a message with the module's logger; see logIntern()
    private:internal static writeMessage(Logger::LoggerLevel level, string fmt, *list<auto> args, File out) {
        if (TSAI::forTenant()) {
            # the arguments are summarized first (see argsSummary()): the message is formatted whatever the level
            int left = MaxTenantMessage + 1;
            string msg = vsprintf(fmt, TSAI::firstLines(TSAI::argsSummary(args), \left));
            msg = TSAI::firstLine(msg);
            if (msg.length() > MaxTenantMessage) {
                msg = msg.substr(0, MaxTenantMessage) + "...";
            }
            fmt = "tenant call: %s";
            args = (msg,);
        }
        if (*LoggerInterface logger = TypeScriptActionInterfacePriv::getLogger()) {
            logger.logArgs(level, fmt, args);
        } else {
            out.vprintf(fmt + "\n", args);
        }
    }

    #! The most values that argsSummary() walks in the arguments of a message
    const MaxSummaryValues = 100;

    #! The most elements of a list or a hash that argsSummary() gives
    const MaxSummaryElements = 20;

    #! The deepest nesting that argsSummary() gives
    const MaxSummaryDepth = 8;

    #! Returns the summary of each argument of a log message: at most 100 of their values, 20 elements of a list or a
    #! hash and 8 levels of nesting
    /** A format such as \c "%y" walks every path of a value, and a value that holds its lists or hashes more than once
        (n levels of a list that holds the level below it twice) has 2^n paths, which it would walk all, also when the
        message is not logged (qoretechnologies/qore#9266).  Strings are cut as LoggerUtil::getArgSummary() cuts them,
        and an object is given as the name of its class.  The values are shown: a value of a caller is logged with
        TypeScriptProxy::valueNames()
    */
    static *list<auto> argsSummary(*list<auto> args) {
        int budget = MaxSummaryValues;
        return map TSAI::argSummaryIntern($1, 0, \budget), args;
    }

    #! Returns the summary of a value (see argsSummary()); \a budget is the number of values that may still be walked
    private:internal static auto argSummaryIntern(auto v, int depth, reference<int> budget) {
        switch (v.typeCode()) {
            case NT_LIST: {
                if (depth >= MaxSummaryDepth || budget <= 0) {
                    return sprintf("list (%d elements)", v.size());
                }
                list<auto> rv = ();
                int n = 0;
                foreach auto e in (v) {
                    if (n == MaxSummaryElements || budget <= 0) {
                        push rv, sprintf("remaining %d elements omitted", v.size() - n);
                        break;
                    }
                    ++n;
                    --budget;
                    push rv, TSAI::argSummaryIntern(e, depth + 1, \budget);
                }
                return rv;
            }
            case NT_HASH: {
                if (depth >= MaxSummaryDepth || budget <= 0) {
                    return sprintf("hash (%d keys)", v.size());
                }
                hash<auto> rv = {};
                int n = 0;
                foreach hash<auto> i in (v.pairIterator()) {
                    if (n == MaxSummaryElements || budget <= 0) {
                        rv."_info_" = sprintf("%d keys omitted", v.size() - n);
                        break;
                    }
                    ++n;
                    --budget;
                    rv{LoggerUtil::getArgSummary(i.key)} = TSAI::argSummaryIntern(i.value, depth + 1, \budget);
                }
                return rv;
            }
        }
        return LoggerUtil::getArgSummary(v);
    }

    #! Returns the value with each string, also in its lists and hashes (keys included), cut at its first line
    /** @param v the value
        @param left the number of characters that the message still takes: each value has at least one; what comes
        after them is left out
    */
    private:internal static auto firstLines(auto v, reference<int> left) {
        switch (v.typeCode()) {
            case NT_STRING: {
                v = TSAI::firstLine(v.substr(0, MaxTenantMessage + 1));
                left -= v.length() + 1;
                return v;
            }
            case NT_LIST: {
                list<auto> rv = ();
                foreach auto e in (v) {
                    if (left <= 0) {
                        break;
                    }
                    push rv, TSAI::firstLines(e, \left);
                }
                --left;
                return rv;
            }
            case NT_HASH: {
                hash<auto> rv = {};
                foreach hash<auto> i in (v.pairIterator()) {
                    if (left <= 0) {
                        break;
                    }
                    string key = TSAI::firstLine(i.key.substr(0, MaxTenantMessage + 1));
                    left -= key.length();
                    rv{key} = TSAI::firstLines(i.value, \left);
                }
                --left;
                return rv;
            }
        }
        --left;
        return v;
    }

    #! Returns the first line of a string
    private:internal static string firstLine(string str) {
        return (str =~ x/^([^\r\n]*)/)[0] ?? "";
    }
}

class ActionFunctionContext {
    # the pool of the catalogue is process-wide; it is not readable by the code that has a provider
    # (qoretechnologies/qore#7185)
    private:internal {
        # the program pool for JS execution
        *JavaScriptProgramPool pool;
    }

    public {
        string app;
        string action;

        # maps from options to "get_allowed_values" code
        *hash<string, hash<AsyncCallInfo>> omap;
        # maps from options to "get_element_allowed_values" code
        *hash<string, hash<AsyncCallInfo>> eomap;
        # maps from options to "get_dependent_options" code
        *hash<string, hash<AsyncCallInfo>> dmap;
        # maps from options to "get_dependent_response_options" code
        *hash<string, hash<AsyncCallInfo>> drmap;
        # maps from options to "get_dynamic_type" code
        *hash<string, hash<AsyncCallInfo>> dtmap;
        # maps from options to "rest_get_allowed_values" descriptions
        *hash<string, hash<RestGetAllowedValuesInfo>> romap;
        # maps from options to "rest_get_element_allowed_values" descriptions
        *hash<string, hash<RestGetAllowedValuesInfo>> reomap;
        # maps from options to "get_default_value" code
        *hash<string, hash<AsyncCallInfo>> dvmap;
        # maps from dependent options -> option -> True
        *hash<string, hash<string, bool>> depmap;

        date io_timeout;
    }

    constructor(string app) {
        self.app = app;
        action = "none";
    }

    constructor(string app, string action, JavaScriptProgramPool pool,
            date io_timeout = seconds(TypeScriptActionInterface::DefaultIoTimeoutSecs)) {
        self.app = app;
        self.action = action;
        self.pool = pool;
        self.io_timeout = io_timeout;
   }

    constructor(ActionFunctionContext fctx) {
        app = fctx.app;
        action = fctx.action;
        pool = fctx.pool;
        omap = fctx.omap;
        eomap = fctx.eomap;
        dmap = fctx.dmap;
        drmap = fctx.drmap;
        dtmap = fctx.dtmap;
        romap = fctx.romap;
        reomap = fctx.reomap;
        dvmap = fctx.dvmap;
        depmap = fctx.depmap;
        io_timeout = fctx.io_timeout;
    }
}
}
