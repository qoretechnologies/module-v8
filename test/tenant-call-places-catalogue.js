// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
// a catalogue for tenant-call-places.qtest: an app with a connection, a table with 2500 records and event sources
const text = (n) => ({'display_name': n, 'short_desc': n, 'desc': n});
exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({'name': 'places-app', ...text('places-app'), 'groups': ['Other'], 'logo': 'PHN2Zy8+',
            'logo_file_name': 'test.svg', 'logo_mime_type': 'image/svg+xml',
            'rest': {'data': 'json', 'url': 'tsrest-places-app://conn.example.com'},
            'get_table_list': async () => ['items'],
            'get_record_type': async () => ({'type': 'hash', 'fields': {
                'id': {'type': 'int', ...text('id'), 'example_value': 1, 'required': true}}}),
            'search_records': async (ctx) => {
                let start = 0;
                return async (ctx2, block_size) => {
                    const id = [];
                    while (start < 2500 && id.length < block_size) {
                        id.push(++start);
                    }
                    return id.length ? {'id': id} : undefined;
                };
            },
        });
        const action = (name, code, more) => ({'app': 'places-app', 'action': name, ...text(name),
            'action_code': code, ...more});
        const event_info = {'desc': 'an event', 'type': {'type': 'hash', 'fields': {}}};
        // returns its request
        api.registerAction(action('echo', 2, {'api_function': async (obj) => ({'req': obj}),
            'options': {'data': {'type': 'any', ...text('data'), 'required': false}}}));
        api.registerAction(action('throw', 2, {'api_function': async () => { throw new Error('refused'); }}));
        // never ends
        api.registerAction(action('spin', 2, {'api_function': async () => { for (;;) {} }}));
        // ends at once
        api.registerAction(action('ended', 1, {event_info, 'single_poll': true, 'event_function': async () => {}}));
    },
};
