# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
#
# The cases of webhook-address-log.qtest, which parses this file in a Program of its own after it has set its logger:
# the TypeScript module takes the global logger when it initializes, which it can do while it is loaded (when an app
# file is given with QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT), so the module is loaded only here

%modern
%enable-all-warnings

%requires TypeScriptActionInterface
%requires v8

class NoObserver inherits Observer {
    update(string event_id, hash<auto> data_) {
    }
}

const App = "webhook-address";

#! Registers the test's app from its catalogue, and the server's functions that make and remove a webhook
sub setUpApp(string script, code create, code destroy) {
    JavaScriptProgramPool pool("var exports = {};\nasync function runWithTimeout(p, d) { "
        "return await (typeof p === 'function' ? p() : p); }\n" + ReadOnlyFile::readTextFile(script), script,
        sub (JavaScriptProgram pgm) {});
    pool.getProgram().getGlobal().exports.actionsCatalogue.registerAppActions(
        TypeScriptActionInterface::getInterface());
    TypeScriptActionInterface::initApp(App, True);
    TypeScriptActionInterface::registerWebhookCreateDestroyApis(create, destroy);
}

sub tearDownApp() {
    TypeScriptActionInterface::shutdownServer();
}

#! Returns the data provider of a trigger of the app
AbstractDataProvider sub getProvider(string action) {
    TypeScriptAppRestConnection conn({"name": "hook", "url": "tsrest-webhook-address://conn.example.com"});
    return TypeScriptActionInterface::getDataProvider(App, conn).getChildProviderEx(action);
}

#! Registers and deregisters the webhook of the trigger; returns the name of its provider
/** @param ready called before the webhook is registered
*/
string sub registerAndDeregister(code ready) {
    AbstractDataProvider prov = getProvider("hook");
    ready();
    NoObserver o();
    cast<Observable>(prov).registerObserver(o);
    cast<DelayedObservable>(prov).observersReady();
    cast<DelayedObservable>(prov).stopEvents();
    return prov.getName();
}

#! Registers the webhook of the trigger whose deregistration fails, and deregisters it
/** @param ready called before the webhook is registered

    @return the name of the provider and the error of the deregistration, if any
*/
hash<auto> sub deregisterFails(code ready) {
    AbstractDataProvider prov = getProvider("hook-deregister-fails");
    ready();
    NoObserver o();
    cast<Observable>(prov).registerObserver(o);
    cast<DelayedObservable>(prov).observersReady();
    *hash<ExceptionInfo> err;
    try {
        cast<DelayedObservable>(prov).stopEvents();
    } catch (hash<ExceptionInfo> ex) {
        err = ex;
    }
    return {"name": prov.getName(), "err": err};
}

#! Registers the webhook of the trigger whose registration fails; returns its error, if any
*hash<ExceptionInfo> sub registerFails() {
    AbstractDataProvider prov = getProvider("hook-register-fails");
    NoObserver o();
    cast<Observable>(prov).registerObserver(o);
    try {
        cast<DelayedObservable>(prov).observersReady();
    } catch (hash<ExceptionInfo> ex) {
        return ex;
    }
}
