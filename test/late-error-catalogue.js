// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// A catalogue of a test app whose calls leave work in the program that throws an error after the call has ended

let thrown = 0;
// throws an error with a property
const fail = (label) => {
    ++thrown;
    throw Object.assign(new Error("late error of " + label), {"detail": {"value": label}});
};
// the left work throws its error in the next pass of the loop
let due;
// leaves work that makes a pass of the loop after the other until its error is due: no pass is made between two calls
const leave = (label) => {
    due = false;
    const pass = () => { due ? fail(label) : setImmediate(pass); };
    setImmediate(pass);
};
// an event of the loop that comes at once, after the left work of an earlier call in the same pass
const event = () => new Promise((resolve) => setImmediate(resolve));

// calls the test's code in each pass of the loop until that code ends the wait: with "stop" when it has stopped the
// program, or with "fail".  The test's code decides so by the thread that makes the pass
const askTest = (label) => {
    const rv = globalThis.lateErrorHook();
    if (rv === "again") {
        setImmediate(() => askTest(label));
        return;
    }
    // the code of a stopped program ends here
    while (rv === "stop") {}
    fail(label);
};

// a program can register the app with another name
const App = globalThis.lateErrorApp ?? "late-error";
const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});
const action = (name, code, mods) => ({"app": App, "action": name, "display_name": name, "short_desc": name,
    "desc": name, "action_code": 2, "api_function": code, "options": {"label": opt("label")}, ...mods});

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({
            "name": App,
            "display_name": "Late Error",
            "short_desc": "Late error",
            "desc": "Late error",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-" + App + "://api.example.com"},
            "rest_modifiers": {"options": {"label": opt("label")}},
        });
        // does not end before its time limit
        api.registerAction(action("limit", async (o) => { leave(o.label); await new Promise(() => {}); },
            {"io_timeout_secs": 1}));
        // ends with a result and leaves its work
        api.registerAction(action("result", async (o) => {
            leave(o.label);
            await event();
            return {"label": o.label};
        }));
        // the later call, which ends without a pass of the loop
        api.registerAction(action("later", async (o) => { due = true; return {"label": o.label}; }));
        // the later call, with an error of its own
        api.registerAction(action("later-error", async (o) => { due = true; throw new Error("own error"); }));
        // the later call, which ends in a pass of the loop: the left work, which ran before in this pass, throws in the
        // next one
        api.registerAction(action("later-next-pass", async (o) => {
            await event();
            due = true;
            return {"label": o.label};
        }));
        // leaves work that calls the test's code in the passes of the later call
        api.registerAction(action("result-hook", async (o) => {
            setImmediate(() => askTest(o.label));
            await event();
            return {"label": o.label};
        }));
        // the later call; its result needs no conversion by the program after the call
        api.registerAction(action("later-text", async (o) => { await event(); return o.label; }));
        // calls the test's code in the pass that gives the result, after everything that waits for the result has run
        api.registerAction(action("text-then-hook", (o) => new Promise((resolve) => {
            setImmediate(() => resolve(o.label));
            setImmediate(() => askTest(o.label));
        })));
        // the same with a result that the program must convert after the call
        api.registerAction(action("object-then-hook", (o) => new Promise((resolve) => {
            setImmediate(() => resolve({"label": o.label}));
            setImmediate(() => askTest(o.label));
        })));
        // leaves work whose error is due when the call ends
        api.registerAction(action("own", async (o) => { leave(o.label); due = true; return {"label": o.label}; }));
        // the call itself waits for work whose error nothing catches; its own limit is much longer than the test waits
        const waiting = {
            "throw-timer": (o) => { setTimeout(() => fail(o.label), 0); },
            "throw-event": (o) => {
                const emitter = new (require("events"))();
                emitter.on("data", () => fail(o.label));
                setImmediate(() => emitter.emit("data"));
            },
        };
        Object.keys(waiting).forEach((name) => api.registerAction(action(name,
            (o) => new Promise(() => waiting[name](o)), {"io_timeout_secs": 600})));
        // reports in one named pipe of the directory that it runs, and ends when something comes from the other one
        api.registerAction(action("held", async (o) => {
            const fs = require("fs").promises;
            await fs.writeFile(o.label + "/began", "x");
            const go = await fs.open(o.label + "/go");
            await go.read(Buffer.alloc(1), 0, 1);
            await go.close();
            return {"label": o.label};
        }));
        // the number of errors thrown, and the process that threw them
        api.registerAction(action("thrown", async () => { await event(); return {thrown, "pid": process.pid}; }));
    },
};
