// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// A catalogue of a test app whose code is stopped while the conversion of a value runs it: code that runs after the
// stop makes a request with the path "resumed", which the test's egress policy records

const Url = "http://127.0.0.1:1/";

// runs until it is stopped
const endless = () => { for (;;) {} };
const resumed = () => { fetch(Url + "resumed").catch(() => {}); };
// the first call tells that it runs, leaves a job and runs until it is stopped; each other call is code that runs after
// the stop.  Only the first one tells that it runs: a call of the bridge requests a stop again when it returns
let entered = false;
const stopped = () => {
    if (entered) {
        resumed();
        return;
    }
    entered = true;
    fetch(Url + "entered").catch(() => {});
    Promise.resolve().then(resumed);
    endless();
};
const getters = (obj, keys) => {
    for (const key of keys) {
        Object.defineProperty(obj, key, {get() { stopped(); }, enumerable: true});
    }
    return obj;
};
const failure = () => getters(new Error("x"), ["name", "message", "stack"]);

const base = (name, code, mods) => ({"app": "stopped-call", "action": name, "display_name": name, "short_desc": name,
    "desc": name, "action_code": code, ...mods});

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({
            "name": "stopped-call",
            "display_name": "Stopped Call",
            "short_desc": "Stopped call",
            "desc": "Stopped call",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
        });
        api.registerAction(base("echo", 2, {"api_function": async (obj) => obj}));
        // the result has a property that runs code when it is read
        api.registerAction(base("result", 2, {"api_function": async () => ({get name() { stopped(); }})}));
        // the error has a stack that runs code when it is read
        api.registerAction(base("error", 2, {"api_function": async () => {
            const err = new Error("x");
            Object.defineProperty(err, "stack", {get() { stopped(); }});
            throw err;
        }}));
        // the error is an object whose conversion to a string runs code: with a message, as the module asks only such
        // an error for its text
        api.registerAction(base("string", 2, {"api_function": async () => {
            throw {"message": "m", toString() { stopped(); }};
        }}));
        // the same with more than one property, which are read one after the other
        api.registerAction(base("list", 2, {"api_function": async () => getters([], [0, 1, 2])}));
        api.registerAction(base("nested", 2, {"api_function": async () => [getters([], [0, 1]), getters([], [0, 1])]}));
        api.registerAction(base("object", 2, {"api_function": async () => getters({}, ["a", "b", "c"])}));
        api.registerAction(base("failure", 2, {"api_function": () => { throw failure(); }}));
        api.registerAction(base("getter", 2, {"api_function": async () => ({get a() { throw failure(); }})}));
        // the error is thrown in a callback, where nothing catches it
        api.registerAction(base("timer", 2, {"api_function": () => {
            setTimeout(() => { throw failure(); }, 0);
            return new Promise(() => {});
        }}));
        api.registerAction(base("tick", 2, {"api_function": () => {
            process.nextTick(() => { throw failure(); });
            return new Promise(() => {});
        }}));
        api.registerAction(base("microtask", 2, {"api_function": () => {
            queueMicrotask(() => { throw failure(); });
            return new Promise(() => {});
        }}));
        // an event with a property that runs code when it is read: the event before it tells that this code runs
        api.registerAction(base("event", 1, {
            "event_function": async (ctx, emit) => {
                try {
                    emit({get n() { emit({"n": 1}); endless(); }});
                } catch (err) {
                }
                await fetch(Url + "resumed");
            },
            "event_info": {"desc": "event", "type": {"type": "hash", "fields": {"n": {"type": "int",
                "display_name": "n", "short_desc": "n", "desc": "n"}}}},
        }));
    },
};
