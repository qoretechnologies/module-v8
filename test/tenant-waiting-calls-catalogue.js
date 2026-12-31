// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
// a catalogue for tenant-waiting-calls.qtest: two apps with the same actions, table and trigger
const text = (n) => ({'display_name': n, 'short_desc': n, 'desc': n});
const behaviour = {
    'echo': async (obj) => ({'req': obj}),
    'throw': async () => { throw new Error('refused'); },
    // never ends
    'spin': async () => { for (;;) {} },
    // blocks its thread until the given time, or for the given time, then ends by itself
    'late': async ({until, ms, ...obj}) => {
        const end = until ?? Date.now() + ms;
        while (Date.now() <= end) {}
        return {'req': obj};
    },
    // returns the answer of a server
    'ask-server': async (obj) => {
        const r = await fetch(obj.url);
        return {'status': r.status, 'body': await r.text()};
    },
    // sends a request, which the host's egress policy sees
    'request': async (obj) => { await fetch('http://127.0.0.1:1/').catch(() => {}); return {'req': obj}; },
};
// an operator for the conditions of a search
const operator = (name, type, varargs) => ({
    'type': 'operator', 'subtype': 'logic-operator', 'name': name, ...text(name), 'symbol': name, 'roles': ['search'],
    'args': Array.from({'length': varargs ? 1 : 2}, () => ({'type_code': 'any', 'type': type})), 'varargs': varargs,
    'return_type': 'bool',
});
exports.actionsCatalogue = {
    registerAppActions: function(api) {
        for (const app of ['waiting-app', 'waiting-other']) {
            api.registerApp({'name': app, ...text(app), 'groups': ['Other'], 'logo': 'PHN2Zy8+',
                'logo_file_name': 'test.svg', 'logo_mime_type': 'image/svg+xml',
                'rest': {'data': 'json', 'url': 'tsrest-' + app + '://conn.example.com'},
                'get_table_list': async () => ['items'],
                // asked by the module for a search with a condition, in the program of the search; sends a request,
                // which the host's egress policy sees
                'get_record_type': async () => {
                    await fetch('http://127.0.0.1:1/').catch(() => {});
                    return {'type': 'hash', 'fields': {
                        'id': {'type': 'int', ...text('id'), 'example_value': 1, 'required': true}}};
                },
                'expressions': {'&&': operator('&&', 'bool', true), '==': operator('==', 'any', false)},
                // gives all records, whatever the condition is
                'search_records': async () => {
                    let done = false;
                    return async () => {
                        if (!done) {
                            done = true;
                            return {'id': [1, 2]};
                        }
                    };
                },
            });
            const action = (name, code, more) => ({app, 'action': name, ...text(name), 'action_code': code, ...more});
            const options = {'data': {'type': 'any', ...text('data'), 'required': false}};
            for (const name of Object.keys(behaviour)) {
                api.registerAction(action(name, 2, {'api_function': behaviour[name], options}));
            }
            // sends a request, which the host's egress policy sees, as a single poll or as an event source
            api.registerAction(action('request-once', 1, {
                'event_info': {'desc': 'an event', 'type': {'type': 'hash', 'fields': {}}},
                'single_poll': true,
                'event_function': async (ctx, emit, stopped, checkpoint) => {
                    await fetch('http://127.0.0.1:1/').catch(() => {});
                    checkpoint.set({'n': 1}, false);
                },
            }));
            // leaves a promise rejection that nothing handles, which the runner logs when it discards the program
            api.registerAction(action('reject-once', 1, {
                'event_info': {'desc': 'an event', 'type': {'type': 'hash', 'fields': {}}},
                'single_poll': true,
                'event_function': async (ctx, emit, stopped, checkpoint) => {
                    // not in the first turn of the event loop, whose rejections can come from the loading
                    await new Promise((resolve) => setTimeout(resolve, 1));
                    Promise.reject(new Error('left'));
                    await new Promise((resolve) => setTimeout(resolve, 1));
                    checkpoint.set({'n': 1}, false);
                },
            }));
            // exceeds the memory limit of the tenant, which the runner logs
            api.registerAction(action('hog', 1, {
                'event_info': {'desc': 'an event', 'type': {'type': 'hash', 'fields': {}}},
                'single_poll': true,
                'event_function': async () => {
                    const a = [];
                    for (;;) { a.push(new Array(100000).fill(1)); }
                },
            }));
            // runs until it is stopped, as a single poll or as an event source
            api.registerAction(action('forever', 1, {
                'event_info': {'desc': 'an event', 'type': {'type': 'hash', 'fields': {}}},
                'single_poll': true,
                'event_function': async (ctx, emit, stopped) => {
                    while (!stopped()) {
                        await new Promise((resolve) => setTimeout(resolve, 10));
                    }
                },
            }));
        }
    },
};
