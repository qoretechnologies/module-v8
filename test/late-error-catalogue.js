// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// A catalogue of a test app whose calls leave work in the program that throws an error after the call has ended

const fs = require("fs");

let due = 0;
let thrown = 0;
// throws an error with a property
const fail = (label) => {
    ++thrown;
    throw Object.assign(new Error("late error of " + label), {"detail": {"value": label}});
};
// the time from the end of a call to its late error; the call must have ended by then, also on a loaded machine
const Late = 700;
// what is left of a call
const leave = (label, ms) => {
    due = Date.now() + ms;
    setTimeout(() => fail(label), ms);
};
// makes a call in the pass of the loop after this one: the callback of a file operation started in a timer
let file;
const inNextPass = (code) => {
    file = fs.openSync("/");
    fs.close(file, code);
};
// waits, without an event of the loop, until the file operation has ended, so that its callback is ready
const fileClosed = () => {
    let end = Date.now() + 5000;
    try {
        while (Date.now() < end) { fs.fstatSync(file); }
    } catch (e) {
        // the descriptor is closed; the thread that closed it reports the end next
    }
    end = Date.now() + 50;
    while (Date.now() < end) {}
};
// an event of the loop that comes at once: the call does not wait for the timer that it leaves
const event = () => new Promise((resolve) => setImmediate(resolve));
// ends after the left work is due, without an event of the loop
const passDue = () => { while (Date.now() <= due + 5) {} };

const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});
const action = (name, code, mods) => ({"app": "late-error", "action": name, "display_name": name, "short_desc": name,
    "desc": name, "action_code": 2, "api_function": code, "options": {"label": opt("label")}, ...mods});

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({
            "name": "late-error",
            "display_name": "Late Error",
            "short_desc": "Late error",
            "desc": "Late error",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-late-error://api.example.com"},
            "rest_modifiers": {"options": {"label": opt("label")}},
        });
        // does not end before its time limit
        api.registerAction(action("limit", async (o) => { leave(o.label, 1000 + Late); await new Promise(() => {}); },
            {"io_timeout_secs": 1}));
        // ends with a result and leaves its work
        api.registerAction(action("result", async (o) => {
            leave(o.label, Late);
            await event();
            return {"label": o.label};
        }));
        // the later call
        api.registerAction(action("later", async (o) => { passDue(); return {"label": o.label}; }));
        // the later call, with an error of its own
        api.registerAction(action("later-error", async (o) => { passDue(); throw new Error("own error"); }));
        // leaves work that throws in the pass of the loop after the one that ends the next call: the timers of both are
        // due in one pass, and the file operation started there ends in the next one
        api.registerAction(action("result-next-pass", async (o) => {
            due = Date.now() + Late;
            setTimeout(() => inNextPass(() => fail(o.label)), Late);
            await event();
            return {"label": o.label};
        }));
        const nextPass = async (value) => {
            // due after the timer of the left work, and in the same pass
            const at = due + 10;
            const rv = new Promise((resolve) => setTimeout(() => { fileClosed(); resolve(value); }, at - Date.now()));
            while (Date.now() <= at + 5) {}
            return rv;
        };
        api.registerAction(action("later-next-pass", (o) => nextPass({"label": o.label})));
        // its result needs no conversion by the program after the call
        api.registerAction(action("later-next-pass-text", (o) => nextPass(o.label)));
        // leaves work that calls the test's code before it throws; it does not end while that code returns true
        api.registerAction(action("result-hook", async (o) => {
            due = Date.now() + Late;
            setTimeout(() => inNextPass(() => { while (globalThis.lateErrorHook()) {} fail(o.label); }), Late);
            await event();
            return {"label": o.label};
        }));
        // leaves work and ends after it is due
        api.registerAction(action("own", async (o) => { leave(o.label, 20); passDue(); return {"label": o.label}; }));
        // the number of errors thrown
        api.registerAction(action("thrown", async () => { await event(); return {thrown}; }));
    },
};
