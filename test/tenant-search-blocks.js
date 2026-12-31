// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
// tables with a fixed number of records: "n<number>" gives blocks of the size that the caller asks for, and
// "short<number>" gives at most 100 records at a time; "columns" has 2500 records, and its columns "part" and "extra"
// are described at their place
// the tables "same", "full" and "error" get their pages from the server that the connection names
// the tables "endless" and "wide" never give an empty answer: "endless" gives 100 new records each time, and "wide"
// 1000 new records each time, each with 1 KB in "extra"
// "twice" gives the same 100 records twice and then an empty answer; "manycolumns" never gives an empty answer, and
// gives one record at a time in a column of its own ("c1", "c2", ...)
// "longtext" and "longnames" give 10 pages of 100 records: "longtext" with one text of 100 KB for all records of a
// page, "longnames" with a column whose name has 100 KB
// "filter" has 30 records in pages of 10: "part" is id % 3, "extra" is null for each fifth record and "e<id>" else; the
// second page has no "extra" column; the app has no expressions of its own, so the module applies a condition itself
// updates and deletions change nothing and give 0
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
                'short2500', 'columns', 'same', 'full', 'error', 'endless', 'wide', 'twice', 'manycolumns', 'longtext',
                'longnames', 'filter'],
            'get_record_type': async () => ({'type': 'hash', 'fields': {
                'id': {'type': 'int', ...text('id'), 'example_value': 1, 'required': true},
                'part': {'type': 'int', ...text('part'), 'example_value': 1},
                'extra': {'type': 'string', ...text('extra'), 'example_value': 'x'}}}),
            'update_records': async () => 0,
            'delete_records': async () => 0,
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
                if (ctx.opts.table === 'twice') {
                    let page = 0;
                    const id = Array.from({length: 100}, (v, i) => i + 1);
                    return async () => ++page <= 2 ? {'id': id} : undefined;
                }
                if (ctx.opts.table === 'filter') {
                    let page = 0;
                    return async () => {
                        if (page === 3) {
                            return undefined;
                        }
                        const id = Array.from({length: 10}, (v, i) => page * 10 + i + 1);
                        const rv = {'id': id, 'part': id.map((i) => i % 3)};
                        if (page !== 1) {
                            rv.extra = id.map((i) => i % 5 ? 'e' + i : null);
                        }
                        ++page;
                        return rv;
                    };
                }
                if (['longtext', 'longnames'].includes(ctx.opts.table)) {
                    const long = 'x'.repeat(100 * 1024);
                    let page = 0;
                    return async () => {
                        if (page === 10) {
                            return undefined;
                        }
                        const id = Array.from({length: 100}, (v, i) => page * 100 + i + 1);
                        ++page;
                        return ctx.opts.table === 'longtext' ? {'id': id, 'text': long} : {'id': id, [long]: id};
                    };
                }
                if (ctx.opts.table === 'manycolumns') {
                    let next = 0;
                    return async () => ({['c' + ++next]: [next]});
                }
                if (['endless', 'wide'].includes(ctx.opts.table)) {
                    const wide = ctx.opts.table === 'wide';
                    let next = 0;
                    return async () => {
                        const id = [];
                        const extra = [];
                        for (let i = 0; i < (wide ? 1000 : 100); ++i) {
                            id.push(++next);
                            if (wide) {
                                extra.push(next + ':' + 'x'.repeat(1024));
                            }
                        }
                        return wide ? {'id': id, 'extra': extra} : {'id': id};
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
