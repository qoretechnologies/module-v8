// Copyright (C) 2026 Qore Technologies, s.r.o.
//
// the app of ts-proxy-log.qtest: one action that works, one that fails with the login in its error, one whose request
// type depends on an option, and one event
exports.actionsCatalogue = {
    registerAppActions: (api) => {
        const def = (name, more) => ({display_name: name, short_desc: name, desc: name, ...more});
        api.registerApp({name: 'proxy-log', display_name: 'Proxy log', short_desc: 'p', desc: 'p', groups: ['Other'],
            logo: 'PHN2Zy8+', logo_file_name: 'fixture.svg', logo_mime_type: 'image/svg+xml',
            rest: {url: 'https://127.0.0.1:1', data: 'json', oauth2_grant_type: 'none'},
            // a table whose two records have the login
            get_table_list: async () => ['records'],
            get_record_type: async () => ({type: 'hash', fields: {token: def('token', {type: 'string'})}}),
            search_records: async (context) => {
                let blocks = 2;
                return async () => (blocks-- > 0 ? {token: [context.conn_opts.token]} : undefined);
            }});
        const key = {key: def('key', {type: 'string',
            get_dependent_options: async (context) => {
                console.log('app options for ' + context.conn_opts.token);
                return {dependent: def('dependent', {type: 'string'})};
            }})};
        const action = (name, api_function, options) => api.registerAction(def(name, {app: 'proxy-log', action: name,
            action_code: 2, api_function, options}));
        // the length shows that the function got the login
        action('good', async (obj, options, context) => ({value: context.conn_opts.token.length}), {});
        // a function can return a login, such as the one that runs after the login of a connection
        action('returns', async (obj, options, context) => ({value: context.conn_opts.token}), {});
        action('failed', async (obj, options, context) => {
            throw new Error('refused ' + context.conn_opts.token);
        }, {});
        // the error is thrown before there is a promise
        action('throws', (obj, options, context) => {
            throw new Error('thrown ' + context.conn_opts.token);
        }, {});
        // a text that takes too long to check
        action('large', (obj, options, context) => {
            throw new Error('large ' + context.conn_opts.token + 'x'.repeat(20 * 1024 * 1024));
        }, {});
        // what an app can write itself: an error with the request, a value that is cut as in the log messages of the
        // server process, and a text around the size in which the output is read
        action('output', async (obj, options, context) => {
            const token = context.conn_opts.token;
            const error = new Error('refused');
            error.config = {headers: {Authorization: 'Bearer ' + token}};
            console.log('app output', error);
            console.error('app error', error);
            // a login that is not in the connection's options, and the two parts of a login that was cut
            console.log('app foreign', {headers: {Authorization: 'Bearer ' + token.split('').reverse().join('')}});
            console.log('app parts ' + token.substring(0, 12) + ' and ' + token.substring(14) + ' end');
            console.log('app cut ' + token.substring(0, 20) + '...');
            console.error('app cut ' + token.substring(0, 20) + '...');
            // the same with the byte in the login
            process.stdout.write(Buffer.concat([Buffer.from('app inside ' + token.substring(0, 13)),
                Buffer.from([0xff]), Buffer.from(token.substring(13) + '\napp next\n')]));
            // nearly all of the text is the login, so that the output is cut in one
            process.stdout.write(Buffer.concat([Buffer.from('app bytes ' + token), Buffer.from([0xff, 0x0a])]));
            const line = 'app fill ' + (token + ' ').repeat(20) + 'end\n';
            process.stdout.write(line.repeat(300));
            // characters with several bytes: the output is cut in one
            process.stdout.write(('app text ' + '\u20ac'.repeat(20) + '\n').repeat(2000));
            process.stderr.write(line.repeat(300));
            throw error;
        }, {});
        // a service that repeats the login in its answer: the error has the answer, not the request
        action('repeated', async (obj, options, context) => {
            const response = await fetch(obj.url, {headers: {Authorization: 'Bearer ' + context.conn_opts.token}});
            const error = new Error('refused: ' + await response.text());
            console.error('app repeated', error);
            throw error;
        }, {url: def('url', {type: 'string'})});
        // a line that is too long to be kept until its end is read
        action('long', async (obj, options, context) => {
            const token = context.conn_opts.token;
            process.stdout.write('app long ' + token.substring(0, 20));
            process.stdout.write('x'.repeat(1200000) + ' ' + token + ' app long end\napp after\n');
            throw new Error('refused');
        }, {});
        api.registerAction(def('dependent', {app: 'proxy-log', action: 'dependent', action_code: 2,
            api_function: async (obj, options, context) => ({r: 1}),
            options: {key: {...key.key, get_dependent_response_options: key.key.get_dependent_options}},
            response_type: {type: 'hash', fields: {r: def('r', {type: 'int'})}}}));
        api.registerAction(def('event', {app: 'proxy-log', action: 'event', action_code: 1, options: key,
            event_function: async (context, update, should_stop) => {
                update({n: context.conn_opts.token.length, token: context.conn_opts.token});
                while (!should_stop()) {
                    await new Promise((resolve) => setTimeout(resolve, 1));
                }
            },
            event_info: {desc: 'x', type: {type: 'hash', fields: {
                n: def('n', {type: 'int'}), token: def('token', {type: 'string'})}}}}));
    },
};
