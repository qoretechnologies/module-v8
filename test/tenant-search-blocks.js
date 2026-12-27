// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
// tables with a fixed number of records: "n<number>" gives blocks of the size that the caller asks for, and
// "short<number>" gives at most 100 records at a time; "columns" has 2500 records, and its columns "part" and "extra"
// are described at their place
// the tables "same", "full" and "error" get their pages from the server that the connection names
// the tables of "restart-app" give at most 100 records at a time, "restart1500" 1000, and handle the "limit" option;
// after their last record they start with the first one again
const text = (n) => ({'display_name': n, 'short_desc': n, 'desc': n});
const op = (n, args, more) => ({'type': 'operator', 'subtype': 'logic-operator', 'name': n, ...text(n), 'symbol': n,
    'roles': ['search'], 'args': args.map((t) => ({'type_code': 'any', 'type': t})), 'return_type': 'bool', ...more});
exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({'name': 'blocks-app', ...text('blocks-app'), 'groups': ['Other'], 'logo': 'PHN2Zy8+',
            'logo_file_name': 'test.svg', 'logo_mime_type': 'image/svg+xml',
            'rest': {'data': 'json', 'url': 'tsrest-blocks-app://conn.example.com'},
            'rest_modifiers': {'options': {'instance_url': {'type': 'string', ...text('instance_url')}}},
            'get_table_list': async () => ['n0', 'n1', 'n1000', 'n1001', 'n2000', 'n2500', 'n10000', 'n10001',
                'short2500', 'columns', 'same', 'full', 'error'],
            'get_record_type': async () => ({'type': 'hash', 'fields': {
                'id': {'type': 'int', ...text('id'), 'example_value': 1, 'required': true},
                'part': {'type': 'int', ...text('part'), 'example_value': 1},
                'extra': {'type': 'string', ...text('extra'), 'example_value': 'x'}}}),
            'search_records': async (ctx) => {
                if (['same', 'full', 'error'].includes(ctx.opts.table)) {
                    let page = 0;
                    return async () => {
                        const r = await fetch(ctx.conn_opts.instance_url + '/' + ctx.opts.table + '/' + ++page);
                        if (r.status !== 200) {
                            throw new Error('the server answered ' + r.status);
                        }
                        return {'id': await r.json()};
                    };
                }
                const columns = ctx.opts.table === 'columns';
                const total = columns ? 2500 : Number(ctx.opts.table.replace(/^[a-z]+/, ''));
                let start = 0;
                let part = 0;
                return async (ctx2, block_size) => {
                    const short = ctx.opts.table.startsWith('short');
                    const size = short ? Math.min(block_size, 100) : block_size;
                    const id = [];
                    while (start < total && id.length < size) {
                        id.push(++start);
                    }
                    if (!id.length) {
                        return undefined;
                    }
                    ++part;
                    // "part" has one value for all records of a block; only the second block has "extra"
                    const extra = columns && part === 2 ? {'extra': id.map((i) => 'x' + i)} : {};
                    return {'id': id, 'part': part, ...extra};
                };
            },
        });
        api.registerApp({'name': 'restart-app', ...text('restart-app'), 'groups': ['Other'], 'logo': 'PHN2Zy8+',
            'logo_file_name': 'test.svg', 'logo_mime_type': 'image/svg+xml',
            'rest': {'data': 'json', 'url': 'tsrest-restart-app://conn.example.com'},
            'expressions': {'&&': op('&&', ['bool'], {'varargs': true}), '==': op('==', ['any', 'any'])},
            'get_table_list': async () => ['restart30', 'restart250', 'restart1500'],
            'get_record_type': async () => ({'type': 'hash', 'fields': {
                'id': {'type': 'int', ...text('id'), 'example_value': 1, 'required': true}}}),
            'search_options': {'any': {'type': 'string', ...text('any')}},
            'search_records': async (ctx, where, opts) => {
                const total = Number(opts.table.replace(/^[a-z]+/, ''));
                const limit = opts.limit ?? Infinity;
                const max = total === 1500 ? 1000 : 100;
                let given = 0;
                let start = 0;
                return async (ctx2, block_size) => {
                    const id = [];
                    while (start < total && id.length < Math.min(block_size, max, limit - given)) {
                        id.push(++start);
                    }
                    if (!id.length) {
                        return null;
                    }
                    given += id.length;
                    if (start === total) {
                        start = 0;
                    }
                    return {'id': id};
                };
            },
        });
    },
};
