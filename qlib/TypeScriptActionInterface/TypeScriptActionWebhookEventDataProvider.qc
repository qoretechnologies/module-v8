# -*- mode: qore; indent-tabs-mode: nil -*-

/*  TypeScriptActionWebhookEventDataProvider.qc Copyright (C) 2023 - 2026 Qore Technologies s.r.o.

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

#! Main module namespace
public namespace TypeScriptActionInterface {
#! The action webhook event data provider
public class TypeScriptActionWebhookEventDataProvider inherits TypeScriptActionEventDataProviderBase {
    public {
        #! Provider info
        const ProviderInfo = <DataProviderInfo>{
            "type": "TypeScriptActionWebhookEventDataProvider",
            "supports_observable": True,
        };

        #! The time limit of the search for a webhook after a registration that failed
        const FindTimeout = 1m;
    }

    # the calls of the app are not readable by subclasses (qoretechnologies/qore#6749)
    private:internal {
        hash<AsyncCallInfo> webhook_register;
        hash<AsyncCallInfo> webhook_deregister;
        #! Optional async function that finds the webhook of an address at the service
        *hash<AsyncCallInfo> webhook_find;
        #! Optional async function to transform or filter webhook event data
        *hash<AsyncCallInfo> format_event_data;
    }

    private:internal {
        string method;
        *int webhook_auth;
        *list<auto> webhook_perms;
        *string webhook_event_loc;
        *string webhook_echo_header;
        *softlist<string> webhook_echo_body_keys;
        *string webhook_confirmation_key_loc;
        auto webhook_confirmation_value;
        *string webhook_confirmation_url_loc;
        *string webhook_confirmation_method;
        *string webhook_assume_json;

        #! The service keeps only one webhook for an account: a new one replaces it, and a removal removes it
        bool webhook_single;

        #! Event options for the webhook register and deregister calls
        *hash<auto> event_opts;

        #! The state of the trigger: which start or stop deletes a webhook (qoretechnologies/qore#10472)
        /** Its methods that delete a webhook use the webhook API of the DataProvider module; this module has an API of
            its own, so only the methods that change the state are used
        */
        WebhookTriggerState state();

        #! The number of the last start, which tells if the trigger is started
        *int last_start;

        #! True while the last start waits for the end of an update: nothing is registered for it yet
        bool start_waits = False;

        #! What the registration function of the app returned, by the key that the state has for it
        *hash<string, *hash<auto>> registrations;

        #! Webhooks of the host that could not be deleted; the next stop or the destructor tries it again
        list<hash<auto>> left = ();

        #! The number of registrations, for the keys in \c registrations
        int reg_no = 0;

        #! Protects \c state, \c last_start, \c start_waits, \c registrations, \c reg_no and \c left
        /** An update changes the connection and the state in one step under this lock
        */
        Mutex reg_lock();

        #! Makes starts and updates of the connection one after the other; held while the service is asked
        /** A stop does not take it, and neither does a start of a trigger that is started already
        */
        Mutex update_lock();

        #! Runs updateWebhook() as the module's own code for the host's own code that a sandbox governs, and for code
        #! that only its parse options limit
        static code update_webhook
            = SandboxManager::createTrustedBuildCall(\TypeScriptActionWebhookEventDataProvider::updateWebhook());

        #! Runs startWebhook() as the module's own code for code that only its parse options limit
        static code start_webhook
            = SandboxManager::createTrustedBuildCall(\TypeScriptActionWebhookEventDataProvider::startWebhook());

        #! Runs stopWebhook() as the module's own code for code that only its parse options limit
        static code stop_webhook
            = SandboxManager::createTrustedBuildCall(\TypeScriptActionWebhookEventDataProvider::stopWebhook());

        #! The options of a connection that a renewed OAuth2 login changes
        const OAuth2LoginOptions = ("token", "token_type", "oauth2_refresh_token", "oauth2_token_expiry");

        #! The OAuth2 grant types with which a connection gets a new token without a refresh token
        /** The options that tell the account, such as the client ID or the user name, are compared as any others
        */
        const RenewedGrantTypes = {
            "client_credentials": True,
            "password": True,
        };

        #! The names of options, and of values in them, that are not shown in an error
        const HiddenOptions = "secret|password|passphrase|token|assertion|credential|key|signature|authorization"
            "|cookie";

        #! Values with less bytes are not hidden: they can be a part of any text
        const MinHiddenSize = 6;
    }

    #! Creates the object from the arguments
    constructor(string name, string event_id, hash<DataProviderMessageInfo> event,
            *hash<AsyncCallInfo> get_example_event_data, *hash<AsyncCallInfo> get_dynamic_type,
            ActionFunctionContext fctx, string method, hash<AsyncCallInfo> webhook_register,
            hash<AsyncCallInfo> webhook_deregister, *int webhook_auth,
            *list<auto> webhook_perms, *string webhook_event_loc, *string webhook_echo_header,
            *softlist<string> webhook_echo_body_keys, *string webhook_confirmation_key_loc,
            auto webhook_confirmation_value, *string webhook_confirmation_url_loc,
            *string webhook_confirmation_method, *string webhook_assume_json,
            *hash<AsyncCallInfo> format_event_data, bool webhook_single = False,
            *hash<AsyncCallInfo> webhook_find)
            : TypeScriptActionEventDataProviderBase(name, event_id, event, get_example_event_data, get_dynamic_type,
                fctx) {
        self.method = method;
        self.webhook_register = webhook_register;
        self.webhook_deregister = webhook_deregister;
        self.webhook_auth = webhook_auth;
        self.webhook_event_loc = webhook_event_loc;
        self.webhook_echo_header = webhook_echo_header;
        self.webhook_echo_body_keys = webhook_echo_body_keys;
        self.webhook_confirmation_key_loc = webhook_confirmation_key_loc;
        self.webhook_confirmation_value = webhook_confirmation_value;
        self.webhook_confirmation_url_loc = webhook_confirmation_url_loc;
        self.webhook_confirmation_method = webhook_confirmation_method;
        self.webhook_assume_json = webhook_assume_json;
        self.format_event_data = format_event_data;
        self.webhook_single = webhook_single;
        self.webhook_find = webhook_find;
    }

    #! Copies the object
    /** The webhook of a provider is not that of its copy: the copy is not started
    */
    copy() {
        state = new WebhookTriggerState();
        reg_lock = new Mutex();
        update_lock = new Mutex();
        remove last_start;
        start_waits = False;
        remove registrations;
        left = ();
    }

    destructor() {
        stop(True);
    }

    #! Called when all observers have been added to the object
    /** This method is meant to trigger event generation

        It does nothing if the trigger is started already, also if that start still waits for the service.  If the
        registration fails, the webhook of the host is deleted before the error is raised: a webhook that the service
        has all the same, as only its answer was lost, gives no event then (qoretechnologies/qore#10472).  If the
        trigger has the function \c webhook_find, the module looks for such a webhook once and deletes it at the
        service as well

        A start waits for the end of an update of the connection that is running, and registers with the new connection;
        see updateConnectionObjects()

        @throw UPDATE-CONNECTION-ERROR another update or start of the trigger is running, and the calling code must not
        wait for it, as it is called by this update or start or by the function of an app; the trigger is not started
    */
    observersReady() {
        *hash<auto> options = TSAI::getDataContextHash();
        if (TsaiProcessState::Internal.runnerIsLimitedByOptions()) {
            call_function(start_webhook, self, options);
        } else {
            TypeScriptActionWebhookEventDataProvider::startWebhook(self, options);
        }
    }

    #! Starts a trigger; see observersReady()
    /** @param prov the trigger
        @param options the options of the event
    */
    private:internal static startWebhook(TypeScriptActionWebhookEventDataProvider prov, *hash<auto> options) {
        prov.startWebhookIntern(options);
    }

    #! Starts the trigger; see observersReady()
    private:internal startWebhookIntern(*hash<auto> options) {
        WebhookTriggerState state;
        *int start;
        {
            AutoLock al(reg_lock);
            state = self.state;
            start = state.start();
            if (!exists start) {
                return;
            }
            last_start = start;
            start_waits = True;
        }
        # also if the wait for the update is cancelled: the trigger can be started again
        on_error dropWebhook(state, start);
        lockForUpdate("started", "the trigger is not started");
        on_exit update_lock.unlock();
        {
            AutoLock rl(reg_lock);
            if (!state.isCurrent(start)) {
                # stopped meanwhile; "start_waits" can be that of a later start
                return;
            }
            start_waits = False;
        }
        makeWebhook(state, start, self, NOTHING, options);
    }

    #! Acquires \c update_lock: waits for the end of another update or start, unless the caller must not wait
    /** Code that an app's function has called keeps the program of the app until it returns, and the other update can
        need this program to register the webhook: each would wait for the other one.  Code that the other update calls
        would wait for itself

        @param action what the caller wants to do, for the error
        @param state the state of the trigger, for the error
    */
    private:internal lockForUpdate(string action, string state) {
        # only the calling thread can change that it has the lock
        bool refused = update_lock.lockOwner();
        if (!refused && !update_lock.trylock()) {
            return;
        }
        if (refused || TsaiProcessState::Internal.isCalledByApp()) {
            throw "UPDATE-CONNECTION-ERROR", sprintf("data provider %y cannot be %s now: another update or start of it "
                "is running, and the calling code is called by that one or by the function of an app, so it cannot "
                "wait for the end; %s; repeat the call after the calling code has returned", name, action, state);
        }
        update_lock.lock();
    }

    #! Makes a webhook of the host and registers it with the service
    /** If the registration fails, the webhook of the host is deleted before the error is raised

        @param state the state that the webhook belongs to
        @param start the number of the start in this state
        @param src the provider whose connection is used: this one, or a copy of it with another connection
        @param hidden for an update of the connection: what the error of the service must not show; the address of the
        webhook is not shown either.  If not given, the error has the address
        @param options for a start: the options of the event; an update keeps those of the start
    */
    private:internal makeWebhook(WebhookTriggerState state, int start, TypeScriptActionWebhookEventDataProvider src,
            *list<auto> hidden, *hash<auto> options) {
        hash<auto> webhook;
        try {
            webhook = TypeScriptActionInterface::createWebhook({
                "method": method,
                "auth": webhook_auth,
                "perms": webhook_perms,
                "event_loc": webhook_event_loc,
                "echo_header": webhook_echo_header,
                "echo_body_keys": webhook_echo_body_keys,
                "confirmation_key_loc": webhook_confirmation_key_loc,
                "confirmation_value": webhook_confirmation_value,
                "confirmation_url_loc": webhook_confirmation_url_loc,
                "confirmation_method": webhook_confirmation_method,
                "assume_json": webhook_assume_json,
                "callback": sub (*hash<auto> event) {
                    # an event can come before the answer to the registration, but not after a stop or a failed start,
                    # and not while the trigger still has the webhook of its former connection
                    if (state.isCurrent(start) && hasState(state)) {
                        callback(event);
                    }
                },
            });
        } catch (hash<ExceptionInfo> ex) {
            state.fail(start);
            if (exists hidden && !WebhookDelivery::isStop(ex)) {
                throw ex.err, WebhookDelivery::getMaskedText(ex.desc, hidden);
            }
            rethrow;
        }
        if (!state.setWebhook(start, webhook)) {
            # stopped meanwhile
            deleteWebhooks((webhook,));
            return;
        }

        # the connection can change while the service is asked
        *hash<DataContextInfo> ctx;
        *hash<auto> reginfo;
        try {
            # the webhook's address is not logged: whoever has it may be able to send events
            info("Registered the webhook of data provider %y", name);
            if (!exists hidden) {
                event_opts += options;
            }
            ctx = src.getCallContextInfo(event_opts);
            debug("Registering webhook for data provider %y opts %y", name, TypeScriptProxy::valueNames(event_opts));
            reginfo = src.getAsyncValue(webhook_register, ctx, webhook.url);
        } catch (hash<ExceptionInfo> ex) {
            # nothing if a stop has deleted it
            if (*hash<auto> failed = state.fail(start)) {
                deleteWebhooks((failed,));
            }
            deleteFailedRegistration(ex, src, ctx, webhook.url, hidden);
            if (exists hidden) {
                if (WebhookDelivery::isStop(ex)) {
                    rethrow;
                }
                # without the argument, which can have what is hidden here
                throw ex.err, sprintf("%s (while registering the webhook of data provider %y for the new connection)",
                    WebhookDelivery::getMaskedText(ex.desc, hidden + webhook.url), name);
            }
            rethrow ex.err, sprintf("%s (while registering webhook URL %y with the server; options: %y)", ex.desc,
                webhook.url, TypeScriptProxy::valueNames(event_opts));
        }

        # also if the thread is cancelled: nothing else knows what the service returned
        *string key = defer_thread_cancel(\keepRegistration(), state, start, reginfo);
        if (key) {
            # stopped meanwhile: the stop could not know what the service returned
            deregister(webhook.url, key, ctx);
            return;
        }
        # an update must not be ended here, for example by a cancellation: the new webhook is not in use yet
        if (!exists hidden) {
            debug("Webhook for data provider %y registered (opts: %y, reginfo: %y)", name,
                TypeScriptProxy::valueNames(event_opts), TypeScriptProxy::valueNames(reginfo));
        }
    }

    #! Deletes a webhook that the service has although its registration failed, as only the answer was lost
    /** The function \c webhook_find of the app looks for it once by its address, which no other webhook has.  An error
        is only logged: the caller raises that of the registration.  If the thread is ended meanwhile, this is raised
        instead.  Nothing is done if the thread was to end before, as each call would end at once

        @param ex the error of the registration
        @param src the provider whose connection is used
        @param ctx the context of the registration
        @param url the address of the webhook
        @param hidden what the log must not show; if not given, the values of the connection; the address is not shown
        either
    */
    private:internal deleteFailedRegistration(hash<ExceptionInfo> ex, TypeScriptActionWebhookEventDataProvider src,
            *hash<DataContextInfo> ctx, string url, *list<auto> hidden) {
        # without a context nothing was sent
        if (!webhook_find || !ctx || WebhookDelivery::isStop(ex)) {
            return;
        }
        try {
            if (*hash<auto> reginfo = src.getAsyncValue(webhook_find, ctx, url)) {
                src.getAsyncValue(webhook_deregister, ctx, url, reginfo);
                info("@%s/%s: the webhook of a registration that failed was found at the service and deleted", app,
                    name);
            }
        } catch (hash<ExceptionInfo> ex0) {
            if (WebhookDelivery::isStop(ex0)) {
                rethrow;
            }
            warn("@%s/%s: cannot look for the webhook of a registration that failed, or delete it; the service can "
                "still have it: %s: %s", app, name, ex0.err,
                WebhookDelivery::getMaskedText(ex0.desc, (hidden ?? getHiddenValues(src.conn)) + url));
        }
    }

    #! Keeps what the registration function of the app returned; returns its key if the trigger was stopped meanwhile
    private:internal *string keepRegistration(WebhookTriggerState state, int start, *hash<auto> reginfo) {
        string key;
        {
            AutoLock al(reg_lock);
            key = (++reg_no).toString();
            registrations{key} = reginfo;
        }
        return state.setRegistration(start, key) ? NOTHING : key;
    }

    #! Returns @ref True if the trigger has the given state: an update of the connection gives it another one
    private:internal bool hasState(WebhookTriggerState state) {
        AutoLock al(reg_lock);
        return self.state === state;
    }

    #! Returns the number of the start that has a webhook, if any; called with \c update_lock held
    /** A start that waits for the end of an update has none: it gets the connection that the provider has then
    */
    private:internal *int getRegisteredStart() {
        AutoLock al(reg_lock);
        return exists last_start && !start_waits && state.isCurrent(last_start) ? last_start : NOTHING;
    }

    #! Returns @ref True if the trigger is started, also if the start still waits for the service
    private:internal bool isStarted() {
        AutoLock al(reg_lock);
        return exists last_start && state.isCurrent(last_start);
    }

    #! Updates the connection; the webhook of a trigger that is started is registered again with the new connection
    /** @param conn the new RestConnection object
        @param connobj the new RestClient object of this connection

        If only the values that a renewed OAuth2 login changes are different (the access token with its type and its
        expiry, and the refresh token), and if the trigger is not started, the provider gets the connection, and nothing
        is registered.
        The provider cannot see if such a login was made for another account: the webhook stays with the account that it
        was registered for, and the trigger must be started again then.

        Otherwise a new webhook is registered with the new connection first.  If this fails, the provider keeps its
        connection and its webhook, and the error of the service is raised.  Then the provider gets the connection and
        takes the events of the new webhook only, and the former webhook is deregistered with the former connection, or
        with the new one if this fails.  An event that the service sends to only one of the two webhooks during this
        change can be lost, and one that it sends to both can be given twice: by the former webhook before the change,
        and by the new one after it.

        A service can refuse a second webhook for an account; its error is raised then, and nothing has changed.  If a
        service keeps only one webhook for an account, so that a new one replaces it, the action has the attribute
        \c webhook_single: its former webhook is deregistered before the new one is registered.  Events that come
        between these two steps are lost, and if the registration fails, the trigger is stopped and has the new
        connection; observersReady() starts it.

        The host's own code can update the connection also when a sandbox governs it, if that sandbox does not limit
        connections, binds or the file system, and the parse options of the code allow the network and the file system.
        Other sandboxed code is refused before anything changes.  Code that no sandbox governs can update it with any
        parse options.

        Starts and updates in several threads run one after the other: an update waits until the service has answered a
        start, and a start until an update has ended.  An update waits for a start that is still running, normally for
        no longer than the time limit of the call that registers the webhook (see
        TypeScriptActionInterface::setCallTimeout()); if the trigger is stopped during this call, the start also
        deregisters the webhook before the update goes on.  A stop does not wait.  A trigger that is stopped during an
        update stays stopped, with the new connection if it was not refused.

        Code that the function of an app calls does not wait for another update or start of the trigger, which can need
        the program that this function has: it gets an error at once, and can repeat the call after it has returned, for
        example in another thread that gets the connection from a queue.  The same applies to code that the other update
        or start calls in its own thread.

        If the calling thread is cancelled, the trigger is never left started without a webhook: it keeps the former
        one, has the new one, or is stopped, and can be started again.  If the update is done when the thread is
        cancelled, it returns, and the cancellation stays pending.  Otherwise the cancellation is raised, also in place
        of an error of the service, which is logged then.

        No error has the address of a webhook or a credential of the connections.

        @throw TS-TENANT-ERROR the calling code is a tenant's, or it is sandboxed and has limits that the app's code
        would not have; nothing has been changed, and the host can update the connection
        @throw UPDATE-CONNECTION-ERROR \a conn is no RestConnection object or \a connobj is no RestClient object, or
        another update or start of the trigger is running, and the calling code must not wait for it, as it is called by
        this update or start or by the function of an app; nothing has been changed
        @throw WEBHOOK-DEREGISTRATION-ERROR the update is done, but the service did not delete the former webhook; it
        can still be registered there, and its events are not taken

        @since TypeScriptActionInterface 1.8
    */
    updateConnectionObjects(object conn, object connobj) {
        if (TenantActionRunner::isTenantCode()) {
            throw "TS-TENANT-ERROR", "sandboxed code cannot update the connection of an event data provider";
        }
        # decided here, as no sandbox is seen in the update
        bool sandboxed = SandboxManager::isSandboxed();
        if (sandboxed && !TsaiProcessState::Internal.runnerIsHostWithoutLimits()) {
            throw "TS-TENANT-ERROR", sprintf("the calling code cannot update the connection of event data provider %y: "
                "the update registers the webhook again, which would run outside the limits of the calling code; the "
                "host can update the connection", name);
        }
        if (!(conn instanceof RestConnection) || !(connobj instanceof RestClient)) {
            throw "UPDATE-CONNECTION-ERROR", sprintf("Data provider %y requires a \"RestConnection\" object and a "
                "\"RestClient\" object; got %y and %y instead", self.className(), conn.className(),
                connobj.className());
        }
        if (sandboxed || TsaiProcessState::Internal.runnerIsLimitedByOptions()) {
            call_function(update_webhook, self, conn, connobj);
        } else {
            TypeScriptActionWebhookEventDataProvider::updateWebhook(self, cast<RestConnection>(conn),
                cast<RestClient>(connobj));
        }
    }

    #! Updates the connection of a provider; see updateConnectionObjects()
    private:internal static updateWebhook(TypeScriptActionWebhookEventDataProvider prov, RestConnection conn,
            RestClient client) {
        prov.lockForUpdate("updated", "nothing has been changed");
        on_exit prov.update_lock.unlock();
        prov.updateWebhookIntern(conn, client);
    }

    #! Updates the connection; called with \c update_lock held
    private:internal updateWebhookIntern(RestConnection conn, RestClient client) {
        # the calls for each connection are made for a provider that has it: the provider itself changes meanwhile
        TypeScriptActionWebhookEventDataProvider before = copy();
        *int former_start = getRegisteredStart();
        if (!exists former_start || isSameRegistration(before.conn, conn)) {
            # a start that comes meanwhile waits, and registers with this connection
            setUpdatedConnection(conn, client);
            return;
        }
        TypeScriptActionWebhookEventDataProvider after
            = cast<TypeScriptActionWebhookEventDataProvider>(copyForConnection(conn));
        list<auto> hidden = getHiddenValues(before.conn) + getHiddenValues(conn)
            + WebhookDelivery::getClientCredentials(client);
        WebhookTriggerState former;
        {
            AutoLock al(reg_lock);
            former = state;
        }
        WebhookTriggerState next();
        int start = next.start();

        # set in the deferred call itself: a cancellation can be raised when that ends
        bool changed = False;
        code change = sub () {
            changed = changeState(conn, client, former, former_start, next, start);
        };

        *hash<ExceptionInfo> error;
        if (webhook_single) {
            # True when the former webhook is no longer registered
            bool removed = False;
            try {
                # whatever ends the update from here on: a trigger that has the new state has its webhook, too, or is
                # not started
                on_error dropWebhook(next, start);
                defer_thread_cancel(change);
                if (!changed) {
                    # stopped meanwhile
                    return;
                }
                error = endState(former, before, after, hidden);
                removed = !error;
                # the new webhook is not registered yet: the update is not done
                if (*hash<ExceptionInfo> stop = getStop(error)) {
                    throw stop.err, stop.desc, stop.arg;
                }
                makeWebhook(next, start, after, hidden);
            } catch (hash<ExceptionInfo> ex) {
                if (!changed) {
                    rethrow;
                }
                throw ex.err, sprintf("%s; the trigger is stopped%s", ex.desc,
                    removed ? "" : ", and its former webhook may still be registered at the service"), ex.arg;
            }
        } else {
            {
                on_error dropWebhook(next, start);
                makeWebhook(next, start, after, hidden);
            }
            try {
                defer_thread_cancel(change);
            } catch (hash<ExceptionInfo> ex) {
                if (!changed) {
                    # the provider does not have the new webhook: nothing else would remove it
                    endState(next, after, NOTHING, hidden);
                    rethrow;
                }
                # the update is done; if the thread is cancelled, the next step ends with that error
            }
            # one that is stopped meanwhile has no webhook, also not the new one
            error = changed
                ? endState(former, before, after, hidden)
                : endState(next, after, NOTHING, hidden);
        }
        # without an error the update is done: a cancellation that has come meanwhile stays pending
        if (error) {
            # a stop of the thread comes first, and its error keeps its code and its argument
            if (*hash<ExceptionInfo> ex = getStop(error)) {
                error = ex;
            }
            bool stop = WebhookDelivery::isStop(error);
            throw stop ? error.err : "WEBHOOK-DEREGISTRATION-ERROR", sprintf("the connection of data provider %y was "
                "updated, but a webhook that it no longer uses may still be registered at the service: %s", name,
                error.desc), stop ? error.arg : NOTHING;
        }
    }

    #! Returns the error of a stop of the thread, if there is one: the given error, or a stop that is still pending
    /** The cancellation of a thread can come after the last step that checks for it, such as while the host deletes a
        webhook.  An error of the service is logged if that of a stop is raised in its place

        @param error the error of the last step, if any; its description has nothing that must be hidden
    */
    private:internal *hash<ExceptionInfo> getStop(*hash<ExceptionInfo> error) {
        if (error && WebhookDelivery::isStop(error)) {
            return error;
        }
        # taking a lock checks for each kind of stop
        Mutex m();
        try {
            AutoLock al(m);
        } catch (hash<ExceptionInfo> ex) {
            if (error) {
                defer_thread_cancel(sub () {
                    warn("@%s/%s: the former webhook may still be registered at the service: %s: %s", app, name,
                        error.err, error.desc);
                });
            }
            return ex;
        }
    }

    #! Deletes the webhook that the host still has for a registration that failed, whatever ended it
    /** The state can be started again then; a later start that has come already is not touched
    */
    private:internal dropWebhook(WebhookTriggerState next, int start) {
        defer_thread_cancel(sub () {
            if (*hash<auto> failed = next.fail(start)) {
                deleteWebhooks((failed,));
            }
        });
    }

    #! Gives the provider the connection of an update
    private:internal setUpdatedConnection(RestConnection conn, RestClient client) {
        changeConnection(conn, client);
        resetConnectionData();
    }

    #! Gives the provider the connection of an update and the state of its webhook; called with the stop deferred
    /** A stop sees the former connection and the former state, or the new connection and the new state

        @return @ref False if the trigger was stopped meanwhile: it has the connection, but not the state; a start that
        came after the stop waits, and registers with this connection
    */
    private:internal bool changeState(RestConnection conn, RestClient client, WebhookTriggerState former,
            int former_start, WebhookTriggerState next, int start) {
        AutoLock al(reg_lock);
        # only an update changes the state, and they run one after the other
        @assert(state === former);
        setUpdatedConnection(conn, client);
        if (last_start != former_start || !former.isCurrent(former_start)) {
            return False;
        }
        state = next;
        last_start = start;
        return True;
    }

    #! Ends a state that the trigger no longer has: deletes its webhook at the service, and then that of the host
    /** If a start in this state still waits for the service, that start deletes the webhook at the service

        @param former the state
        @param src the provider whose connection is used for the deregistration
        @param second the provider whose connection is used if this fails
        @param hidden what the error must not show; the address of the webhook is not shown either

        @return nothing if the webhook was deregistered, otherwise the first error, or that of a stop of the thread;
        no error is raised, so that the caller can bring the trigger to a definite state
    */
    private:internal *hash<ExceptionInfo> endState(WebhookTriggerState former,
            TypeScriptActionWebhookEventDataProvider src, *TypeScriptActionWebhookEventDataProvider second,
            list<auto> hidden) {
        try {
            return endStateIntern(former, src, second, hidden);
        } catch (hash<ExceptionInfo> ex) {
            # only the end of the thread's work: a cancellation can come at any step
            return ex;
        }
    }

    #! Ends a state; see endState()
    private:internal *hash<ExceptionInfo> endStateIntern(WebhookTriggerState former,
            TypeScriptActionWebhookEventDataProvider src, *TypeScriptActionWebhookEventDataProvider second,
            list<auto> hidden) {
        hash<auto> stopped = defer_thread_cancel(\takeState(), former);
        if (!stopped.webhook_info) {
            return;
        }
        on_exit deleteWebhooks((stopped.webhook_info,));
        if (!exists stopped.registration) {
            return;
        }
        *hash<ExceptionInfo> error = tryDeregister(src, stopped);
        if (error && second && !WebhookDelivery::isStop(error)) {
            *hash<ExceptionInfo> ex = tryDeregister(second, stopped);
            if (!ex || WebhookDelivery::isStop(ex)) {
                error = ex;
            }
        }
        # that of a stop has nothing of the service, and a stopped thread cannot check it
        if (error && !WebhookDelivery::isStop(error)) {
            error.desc = WebhookDelivery::getMaskedText(error.desc, hidden + stopped.webhook_info.url);
        }
        return error;
    }

    #! Deletes a webhook at the service with the connection of the given provider; returns the error, if any
    private:internal *hash<ExceptionInfo> tryDeregister(TypeScriptActionWebhookEventDataProvider src,
            hash<auto> stopped) {
        try {
            src.getAsyncValue(webhook_deregister, src.getCallContextInfo(event_opts), stopped.webhook_info.url,
                stopped.reginfo);
        } catch (hash<ExceptionInfo> ex) {
            return ex;
        }
    }

    #! Returns what a state had, with what the registration returned as \c reginfo; called with the stop deferred
    private:internal hash<auto> takeState(WebhookTriggerState former) {
        hash<auto> rv = former.stop();
        if (exists rv.registration) {
            AutoLock al(reg_lock);
            rv.reginfo = remove registrations{rv.registration};
        }
        return rv;
    }

    #! Returns @ref True if two connections differ in nothing but the values that a renewed OAuth2 login changes
    /** Many apps have an option \c token for a key that their users enter: it is a value of a login only if both
        connections can renew it
    */
    private:internal static bool isSameRegistration(*RestConnection former, RestConnection conn) {
        # an object that was changed itself does not tell what it had before
        if (!former || former === conn || former.real_url != conn.real_url) {
            return False;
        }
        hash<auto> l = former.getRealOptions() ?? {};
        hash<auto> r = conn.getRealOptions() ?? {};
        if (TypeScriptActionWebhookEventDataProvider::hasRenewedLogin(l)
            && TypeScriptActionWebhookEventDataProvider::hasRenewedLogin(r)) {
            l -= OAuth2LoginOptions;
            r -= OAuth2LoginOptions;
        }
        return l == r;
    }

    #! Returns @ref True if the token of a connection comes from an OAuth2 login that can be renewed
    private:internal static bool hasRenewedLogin(hash<auto> opts) {
        return opts.oauth2_refresh_token.val()
            || (opts.oauth2_grant_type.val() && RenewedGrantTypes{opts.oauth2_grant_type});
    }

    #! Returns the values of a connection that an error must not have
    private:internal static list<auto> getHiddenValues(*RestConnection conn) {
        if (!conn) {
            return ();
        }
        list<auto> rv = getHiddenStrings(conn.getRealOptions());
        # a login in the address
        if (*string login = (conn.real_url =~ x/^[^:\/]+:\/\/([^\/?#]*)@/)[0]) {
            rv += select login.split(":"), $1.size() >= MinHiddenSize;
        }
        return rv;
    }

    #! Returns the strings of a value that an error must not have, each also without the name of its method
    /** @param value an option, or a value in it, such as the headers of the connection
        @param hidden @ref True if the name of the value says that it is not shown: this counts for all values in it
    */
    private:internal static list<string> getHiddenStrings(auto value, bool hidden = False) {
        list<string> rv = ();
        switch (value.typeCode()) {
            case NT_HASH:
                foreach hash<auto> i in (value.pairIterator()) {
                    rv += getHiddenStrings(i.value,
                        hidden || (regex(i.key, HiddenOptions, RE_Caseless) && i.key !~ /(url|type)$/));
                }
                break;
            case NT_LIST:
                foreach auto element in (value) {
                    rv += getHiddenStrings(element, hidden);
                }
                break;
            case NT_STRING:
                if (hidden) {
                    # "Bearer <token>" is hidden, and so is the token alone
                    rv = select (value,) + value.split(" "), $1.size() >= MinHiddenSize;
                }
                break;
        }
        return rv;
    }

    #! Called to stop generating events
    /** Deregisters and deletes the webhook

        @throw SANDBOX-REGISTRATION-ERROR the trigger is started, and the calling code is sandboxed or acts for
        sandboxed code; the trigger and its webhook have not been changed
    */
    stopEvents() {
        if (isStarted()) {
            # the webhook API refuses such a caller: checked before the webhook is given up.  If the host starts the
            # trigger only after this check, the stop of such a caller can still end that start; its webhook is kept in
            # "left" then, and the next stop of the host deletes it
            TsaiProcessState::checkHostScope("delete a webhook with the host's webhook API");
        }
        stop();
    }

    #! Stops the trigger: deletes the webhook at the service, and then that of the host in any case
    /** An error of the host is only logged, see deleteWebhooks()

        @param last @ref True in the destructor: the trigger cannot be started again

        @throw WEBHOOK-DEREGISTRATION-ERROR the service did not delete its webhook
    */
    private stop(bool last = False) {
        if (TsaiProcessState::isLimitedStop()) {
            call_function(stop_webhook, self, last);
        } else {
            TypeScriptActionWebhookEventDataProvider::stopWebhook(self, last);
        }
    }

    #! Stops a trigger; see stop()
    private:internal static stopWebhook(TypeScriptActionWebhookEventDataProvider prov, bool last) {
        prov.stopWebhookIntern(last);
    }

    #! Stops the trigger; see stop()
    private:internal stopWebhookIntern(bool last) {
        hash<auto> stopped;
        # the connection that the webhook was registered with, or that of a renewed login
        *RestConnection used;
        code take = sub () {
            # an update changes both in one step
            AutoLock al(reg_lock);
            stopped = state.stop(last);
            used = conn;
        };
        if (last) {
            # also if the thread is cancelled: there is no next stop
            defer_thread_cancel(take);
        } else {
            take();
        }
        on_exit deleteWebhooks(stopped.webhook_info ? (stopped.webhook_info,) : (), True, last);
        if (exists stopped.registration) {
            deregister(stopped.webhook_info.url, stopped.registration,
                used ? getConnectionContextInfo(used, event_opts) : getCallContextInfo(event_opts));
        }
    }

    #! Deletes a webhook at the service
    /** @param url the address of the webhook
        @param key the key of what the registration returned
        @param ctx the context of the call, with the connection that the webhook was registered with

        @throw WEBHOOK-DEREGISTRATION-ERROR the service did not delete it
    */
    private:internal deregister(string url, string key, *hash<DataContextInfo> ctx) {
        *hash<auto> reginfo;
        {
            AutoLock al(reg_lock);
            reginfo = remove registrations{key};
        }
        try {
            debug("Deregistering webhook for data provider %y (opts: %y, reginfo: %y)", name,
                TypeScriptProxy::valueNames(event_opts), TypeScriptProxy::valueNames(reginfo));
            getAsyncValue(webhook_deregister, ctx, url, reginfo);
        } catch (hash<ExceptionInfo> ex) {
            error("WEBHOOK-DEREGISTRATION-ERROR", "Error in data provider %y deregistering webhook %y: %s", name,
                url, TSAI::getExceptionText(ex));
        }
    }

    #! Deletes webhooks of the host; an error is only logged, and the webhook is kept for the next stop
    /** The caller raises the error of the service, if there is one.  The text of the host's error can have the address
        of the webhook, so the line has only its code

        @param webhooks the webhooks to delete
        @param with_left @ref True to delete the webhooks that are left from earlier calls as well
        @param last @ref True in the destructor: there is no next stop
    */
    private:internal deleteWebhooks(list<hash<auto>> webhooks, bool with_left = False, bool last = False) {
        # also if the thread is cancelled: nothing else knows of the webhooks any more
        defer_thread_cancel(sub () {
            if (with_left) {
                AutoLock al(reg_lock);
                webhooks += left;
                left = ();
            }
            foreach hash<auto> info in (webhooks) {
                try {
                    TypeScriptActionInterface::deleteWebhook(info);
                } catch (hash<ExceptionInfo> ex) {
                    {
                        AutoLock al(reg_lock);
                        push left, info;
                    }
                    warn("@%s/%s: a webhook could not be deleted at the host%s: %s", app, name,
                        last ? "" : "; the next stop tries it again", ex.err);
                }
            }
        });
    }

    private callback(*hash<auto> event) {
        if (format_event_data) {
            try {
                # Call format_event_data with context and event data
                auto formatted = getAsyncValue(format_event_data, getCallContextInfo(event_opts), event);
                # null/undefined means skip this event
                if (!exists formatted) {
                    debug("Event skipped by format_event_data for provider %y", name);
                    return;
                }
                if (formatted.typeCode() != NT_HASH) {
                    throw "FORMAT-EVENT-DATA-ERROR", sprintf("format_event_data must return a hash or null/undefined; "
                        "got %y", formatted.fullType());
                }
                event = formatted;
            } catch (hash<ExceptionInfo> ex) {
                TSAI::error("Error in format_event_data for provider %y: %s; event skipped",
                    name, TSAI::getExceptionText(ex));
                return;
            }
        }
        notifyObservers(event_id, event ?? {});
    }

    private hash<DataProviderInfo> getStaticInfoImpl() {
        return ProviderInfo;
    }
}
}
