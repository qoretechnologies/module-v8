// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The catalogue of js-program-end-tenant-child.q

const action = (name, fn) => ({
    "app": "program-end-test",
    "action": name,
    "display_name": name,
    "short_desc": name,
    "desc": name,
    "action_code": 2,
    "api_function": fn,
});

// prepares n callbacks for the event loop; the test's process has the function gc().  With hold, they are not called
const prepare = (n, callback, hold) => {
    globalThis.held = [];
    globalThis.registry = new FinalizationRegistry(callback);
    const add = (obj, i) => {
        globalThis.registry.register(obj, i);
        if (hold) {
            globalThis.held.push(obj);
        }
    };
    const fill = () => { for (let i = 0; i < n; ++i) { add({i}, i); } };
    fill();
    gc();
    gc();
};

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({
            "name": "program-end-test",
            "display_name": "Program End Test",
            "short_desc": "Program end test",
            "desc": "Program end test",
            "groups": ["Other"],
            "logo": "PD94bWwgdmVyc2lvbj0iMS4wIj8+PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4K",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
        });
        api.registerAction(action("echo", async (obj) => ({"req": obj})));
        // returns after it has prepared callbacks
        api.registerAction(action("prepare-callbacks", (obj) => { prepare(obj.n, () => {}); return {"left": obj.n}; }));
        // a callback makes a request, which tells the host that it runs
        api.registerAction(action("block-in-callback", async (obj) => {
            prepare(obj.n, () => { fetch(obj.url).catch(() => {}); for (;;) {} }, obj.hold);
            await new Promise(() => { setInterval(() => {}, 1000); });
        }));
        // makes a request after it has prepared callbacks
        api.registerAction(action("request-after-callbacks", async (obj) => {
            prepare(obj.n, () => {});
            await fetch(obj.url).catch(() => {});
        }));
        // the ways to the modules that start code of their own; returns the code of the error for each
        api.registerAction(action("reach-modules", async () => {
            const rv = {};
            const attempt = async (name, f) => {
                try {
                    const v = await f();
                    rv[name] = v === undefined ? 'undefined' : 'reached';
                } catch (e) {
                    // the error of a refused import() has the code in its text only
                    rv[name] = e.code || /QORE_TENANT_DENIED_BUILTIN/.exec(String(e))?.[0] || String(e);
                }
            };
            for (const name of ['vm', 'node:vm', 'worker_threads', 'node:worker_threads']) {
                await attempt(`require ${name}`, () => require(name));
                await attempt(`import ${name}`, () => import(name));
                await attempt(`getBuiltinModule ${name}`, () => process.getBuiltinModule?.(name));
            }
            await attempt('Worker', () => globalThis.Worker);
            return rv;
        }));
        // a chain of promises
        api.registerAction(action("promise-chain", async (obj) => {
            // nothing is returned: a returned promise would keep every promise before it
            const next = () => { Promise.resolve().then(next); };
            setTimeout(() => { fetch(obj.url).catch(() => {}); next(); }, 0);
            await new Promise(() => {});
        }));
    },
};
