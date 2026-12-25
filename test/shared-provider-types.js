// Copyright (C) 2026 Qore Technologies, s.r.o.
//
// apps whose trigger and actions have types that depend on the connection: every value has the connection's token in it
exports.actionsCatalogue = {
    registerAppActions: (api) => {
        const desc = (name, more) => ({display_name: name, short_desc: name, desc: name, ...more});
        const text = (name, more) => desc(name, {type: 'string', ...more});
        const value = (v) => ({display_name: v, short_desc: v, desc: v, value: v});
        const token = (ctx) => (ctx && ctx.conn_opts && ctx.conn_opts.token) || 'none';
        const type = (ctx) => ({type: 'hash', fields: {
            ['name_' + token(ctx)]: text('name_' + token(ctx)),
            list: text('list', {allowed_values: [value('choice-' + token(ctx))]}),
            preset: text('preset', {default_value: 'default-' + token(ctx)}),
        }});
        // the type of the trigger has functions too
        const functions = (ctx) => ({
            list_function: text('list_function', {get_allowed_values: async (c) =>
                [value('made-for-' + token(ctx) + '-asked-with-' + token(c))]}),
            preset_function: text('preset_function', {get_default_value: async (c) =>
                'made-for-' + token(ctx) + '-asked-with-' + token(c)}),
        });
        // tables: the names, the fields, the values of a search option and the records have the token
        const tables = {
            get_table_list: async (ctx) => ['table_' + token(ctx)],
            get_record_type: async (ctx) => ({type: 'hash',
                fields: {['column_' + token(ctx)]: text('column')}}),
            search_options: {pick: text('pick', {get_allowed_values: async (ctx) => [value('pick-' + token(ctx))]})},
            expressions: {'==': desc('equals', {type: 'operator', subtype: 'logic-operator', name: '==', symbol: '==',
                roles: ['search', 'field'], return_type: 'bool',
                args: [{type_code: 'any', type: 'any'}, {type_code: 'any', type: 'any'}]})},
            search_records: async (ctx) => {
                let done = false;
                return async () => {
                    const rv = done ? undefined : {owner: [token(ctx)]};
                    done = true;
                    return rv;
                };
            },
        };
        const names = ['control', 'main', 'for-seven', 'in-seven', 'two', 'together', 'account', 'factory', 'child',
            'broken', 'options', 'given', 'given-list', 'given-root', 'given-tables', 'given-table',
            'given-control', 'given-two', 'registered', 'logger'];
        // the cases without and with the process server have apps of their own
        for (const app of names.flatMap((n) => ['types-' + n + '-direct', 'types-' + n + '-server'])) {
            api.registerApp(desc(app, {name: app, groups: ['Other'], logo: 'PHN2Zy8+', logo_file_name: 't.svg',
                logo_mime_type: 'image/svg+xml',
                rest: {url: 'https://127.0.0.1:1', data: 'json', oauth2_grant_type: 'none'},
                rest_modifiers: {options: {token: text('token')}},
                ...(app.startsWith('types-given') ? tables : {})}));
            api.registerAction(desc('event', {app, action: 'event', action_code: 1, event_function: async () => {},
                event_info: {desc: 'event', type: {type: 'hash', fields: {id: text('id')}}},
                get_dynamic_type: async (ctx) =>
                    ({type: 'hash', fields: {...type(ctx).fields, ...functions(ctx)}})}));
            api.registerAction(desc('call', {app, action: 'call', action_code: 2, api_function: async () => ({}),
                options: {}, get_dynamic_request_type: async (ctx) => type(ctx),
                get_dynamic_response_type: async (ctx) => type(ctx)}));
            if (app.startsWith('types-options-')) {
                // a declared type with a field whose values are fetched, and an option that others depend on
                const choice = text('choice', {allowed_values: [value('one')], get_dependent_options: async (ctx) => ({
                    ['extra_' + token(ctx)]: text('extra', {allowed_values: [value('extra-' + token(ctx))]}),
                })});
                const pick = text('pick', {get_allowed_values: async (ctx) => [value('pick-' + token(ctx))],
                    get_default_value: async (ctx) => 'preset-' + token(ctx)});
                api.registerAction(desc('declared', {app, action: 'declared', action_code: 1,
                    event_function: async () => {}, options: {choice},
                    event_info: {desc: 'declared', type: {type: 'hash', fields: {id: text('id'), pick}}}}));
                api.registerAction(desc('dependent', {app, action: 'dependent', action_code: 2,
                    api_function: async () => ({}), options: {choice, pick},
                    response_type: {type: 'hash', fields: {id: text('id')}}}));
            }
            if (app.startsWith('types-broken-')) {
                api.registerAction(desc('broken', {app, action: 'broken', action_code: 1, event_function: async () => {},
                    event_info: {desc: 'broken', type: {type: 'hash', fields: {id: text('id')}}},
                    get_dynamic_type: async () => { throw new Error('this trigger has no types'); }}));
            }
        }
    },
};
