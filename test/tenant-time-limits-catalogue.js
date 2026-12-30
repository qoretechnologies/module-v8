// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
// a catalogue for tenant-time-limits.qtest: actions, a table and a trigger that end only with a time limit, or at once;
// one action ends only with a time limit while its result is converted
const text = (n) => ({'display_name': n, 'short_desc': n, 'desc': n});
const never = () => new Promise(() => {});
const behaviour = {
    'echo': async (obj) => ({'req': obj}),
    'throw': async () => { throw new Error('refused'); },
    // blocks its thread
    'spin': async () => { for (;;) {} },
    // waits: the app's own timer can end it as well as the host's
    'wait': never,
    // sends a request, which the host's egress policy sees, and waits
    'request': async (obj) => { await fetch(obj.url).catch(() => {}); return await never(); },
    // sends a request, then returns a value whose conversion for the caller never ends: a getter that blocks
    'convert': async (obj) => {
        await fetch(obj.url).catch(() => {});
        return {get 'value'() { for (;;) {} }};
    },
    // sends a request, then returns a value whose conversion ends obj.ms after the start of the function: a little
    // after the limit of a call with this limit
    'late': async (obj) => {
        const t0 = Date.now();
        await fetch(obj.url).catch(() => {});
        return {get 'value'() { while (Date.now() <= t0 + obj.ms) {} return 1; }};
    },
};
// blocks its thread until LateMs after its start, then ends by itself; LateMs is no multiple of the 100 ms at
// which the runner's watchdogs look, so that the end comes between two looks, and longer than the build of a program
const LateMs = 2050;
const late = () => { const t0 = Date.now(); while (Date.now() <= t0 + LateMs) {} };
exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({'name': 'limits-app', ...text('limits-app'), 'groups': ['Other'], 'logo': 'PHN2Zy8+',
            'logo_file_name': 'test.svg', 'logo_mime_type': 'image/svg+xml',
            'rest': {'data': 'json', 'url': 'tsrest-limits-app://conn.example.com'},
            'get_table_list': async () => ['items', 'late'],
            'get_record_type': async () => ({'type': 'hash', 'fields': {
                'id': {'type': 'int', ...text('id'), 'example_value': 1, 'required': true}}}),
            // the table "late" gives its one block of records a little after a limit of LateMs; the others never end
            'search_records': async (ctx) => {
                if (ctx.opts.table === 'late') {
                    let given = false;
                    return async () => {
                        if (given) {
                            return undefined;
                        }
                        given = true;
                        late();
                        return {'id': [1]};
                    };
                }
                for (;;) {}
            },
        });
        const action = (name, code, more) => ({'app': 'limits-app', 'action': name, ...text(name),
            'action_code': code, ...more});
        const options = {'data': {'type': 'any', ...text('data'), 'required': false}};
        for (const name of Object.keys(behaviour)) {
            api.registerAction(action(name, 2, {'api_function': behaviour[name], options}));
            // the same with a limit of its own: one second
            api.registerAction(action(name + '-1s', 2, {'api_function': behaviour[name], options,
                'io_timeout_secs': 1}));
        }
        // for a limit of the app that is longer than the build of its program, however long that takes
        for (let s = 2; s <= 64; s *= 2) {
            api.registerAction(action(`convert-${s}s`, 2, {'api_function': behaviour['convert'], options,
                'io_timeout_secs': s}));
        }
        api.registerAction(action('echo-3s', 2, {'api_function': behaviour['echo'], options, 'io_timeout_secs': 3}));
        const event_info = {'desc': 'an event', 'type': {'type': 'hash', 'fields': {}}};
        api.registerAction(action('poll-spin', 1, {event_info, 'single_poll': true,
            'event_function': async () => { for (;;) {} }}));
        api.registerAction(action('poll-request', 1, {event_info, 'single_poll': true,
            'event_function': async () => {
                await fetch('http://127.0.0.1:1/').catch(() => {});
                for (;;) {}
            }}));
        // ends 20 ms after LateMs from the time that the host gives as "since": the start of the poll, when the build of
        // the program has used a part of its time already
        api.registerAction(action('poll-late', 1, {event_info, 'single_poll': true,
            'event_function': async (ctx, emit, stop, checkpoint) => {
                const until = new Date(checkpoint.poll.since).getTime() + LateMs + 20;
                while (Date.now() <= until) {}
                checkpoint.set({'n': 1}, false);
            }}));
        api.registerAction(action('poll-done', 1, {event_info, 'single_poll': true,
            'event_function': async (ctx, emit, stop, checkpoint) => { checkpoint.set({'n': 1}, false); }}));
    },
};
