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
    }

    # the calls of the app are not readable by subclasses (qoretechnologies/qore#6749)
    private:internal {
        hash<AsyncCallInfo> webhook_register;
        hash<AsyncCallInfo> webhook_deregister;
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

        #! Event options for the webhook register and deregister calls
        *hash<auto> event_opts;

        #! The state of the trigger: which start or stop deletes a webhook (qoretechnologies/qore#10472)
        /** Its methods that delete a webhook use the webhook API of the DataProvider module; this module has an API of
            its own, so only the methods that change the state are used
        */
        WebhookTriggerState state();

        #! The number of the last start, which tells if the trigger is started
        *int last_start;

        #! What the registration function of the app returned, by the key that the state has for it
        *hash<string, *hash<auto>> registrations;

        #! Webhooks of the host that could not be deleted; the next stop or the destructor tries it again
        list<hash<auto>> left = ();

        #! Protects \c last_start, \c registrations and \c left
        Mutex reg_lock();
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
            *hash<AsyncCallInfo> format_event_data)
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
    }

    #! Copies the object
    /** The webhook of a provider is not that of its copy: the copy is not started
    */
    copy() {
        state = new WebhookTriggerState();
        reg_lock = new Mutex();
        remove last_start;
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
        has all the same, as only its answer was lost, gives no event then (qoretechnologies/qore#10472)
    */
    observersReady() {
        WebhookTriggerState state = self.state;
        *int start;
        {
            AutoLock al(reg_lock);
            start = state.start();
            if (!exists start) {
                return;
            }
            last_start = start;
        }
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
                    # an event can come before the answer to the registration, but not after a stop or a failed start
                    if (state.isCurrent(start)) {
                        callback(event);
                    }
                },
            });
        } catch (hash<ExceptionInfo> ex) {
            state.fail(start);
            rethrow;
        }
        if (!state.setWebhook(start, webhook)) {
            # stopped meanwhile
            deleteWebhooks((webhook,));
            return;
        }

        *hash<auto> reginfo;
        try {
            # the webhook's address is not logged: whoever has it may be able to send events
            info("Registered the webhook of data provider %y", name);
            event_opts += TSAI::getDataContextHash();
            debug("Registering webhook for data provider %y opts %y", name, TypeScriptProxy::valueNames(event_opts));
            reginfo = getAsyncValue(webhook_register, getCallContextInfo(event_opts), webhook.url);
        } catch (hash<ExceptionInfo> ex) {
            # nothing if a stop has deleted it
            if (*hash<auto> failed = state.fail(start)) {
                deleteWebhooks((failed,));
            }
            rethrow ex.err, sprintf("%s (while registering webhook URL %y with the server; options: %y)", ex.desc,
                webhook.url, TypeScriptProxy::valueNames(event_opts));
        }

        string key = start.toString();
        {
            AutoLock al(reg_lock);
            registrations{key} = reginfo;
        }
        if (!state.setRegistration(start, key)) {
            # stopped meanwhile: the stop could not know what the service returned
            deregister(webhook.url, key);
            return;
        }
        debug("Webhook for data provider %y registered (opts: %y, reginfo: %y)", name,
            TypeScriptProxy::valueNames(event_opts), TypeScriptProxy::valueNames(reginfo));
    }

    #! Called to stop generating events
    /** Deregisters and deletes the webhook

        @throw SANDBOX-REGISTRATION-ERROR the trigger is started, and the calling code is sandboxed or acts for
        sandboxed code; the trigger and its webhook have not been changed
    */
    stopEvents() {
        bool started;
        {
            AutoLock al(reg_lock);
            started = exists last_start && state.isCurrent(last_start);
        }
        if (started) {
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
        hash<auto> stopped = state.stop(last);
        on_exit deleteWebhooks(stopped.webhook_info ? (stopped.webhook_info,) : (), True, last);
        if (exists stopped.registration) {
            deregister(stopped.webhook_info.url, stopped.registration);
        }
    }

    #! Deletes a webhook at the service
    /** @param url the address of the webhook
        @param key the key of what the registration returned

        @throw WEBHOOK-DEREGISTRATION-ERROR the service did not delete it
    */
    private:internal deregister(string url, string key) {
        *hash<auto> reginfo;
        {
            AutoLock al(reg_lock);
            reginfo = remove registrations{key};
        }
        try {
            debug("Deregistering webhook for data provider %y (opts: %y, reginfo: %y)", name,
                TypeScriptProxy::valueNames(event_opts), TypeScriptProxy::valueNames(reginfo));
            getAsyncValue(webhook_deregister, getCallContextInfo(event_opts), url, reginfo);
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
