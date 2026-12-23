// Copyright (C) 2026 Qore Technologies, s.r.o.
// Calls the Facebook Pages app of the built catalogue; its SDK is directed to the stand-in server of
// facebook-pages-uncaught.qtest, and no other connection can be made.
const net = require('net');
const path = require('path');
const { createRequire } = require('module');

let origin;
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
    const target = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (target?.host !== '127.0.0.1' || String(target.port) !== new URL(origin).port) {
        throw new Error('a connection to another server than the stand-in');
    }
    return connect.apply(this, args);
};

const listeners = () => process.listenerCount('uncaughtException');
const limit = (promise) => {
    let timer;
    return Promise.race([
        promise.then((value) => 'returned ' + JSON.stringify(value), (err) => 'error: ' + err.message),
        new Promise((resolve) => { timer = setTimeout(resolve, 60000, 'no result'); }),
    ]).finally(() => clearTimeout(timer));
};

let app;
let api;
globalThis.load = (script, url) => {
    origin = url;
    const appRequire = createRequire(path.resolve(script));
    const loaded = appRequire('./apps/facebook-pages');
    app = (loaded.default || loaded)('en');
    api = appRequire('facebook-nodejs-business-sdk').FacebookAdsApi;
    Object.defineProperty(api, 'GRAPH', { get: () => url });
    return listeners();
};

const values = {
    page_id: '1', post_id: '2', comment_id: '3', message: 'm', query: 'q', fields: ['id'], metrics: ['post_clicks'],
};

// every function of the app that makes a client, by name
const functions = () => {
    const result = {};
    for (const item of app.actions) {
        for (const name of ['api_function', 'event_function', 'get_example_event_data']) {
            if (item[name]) {
                result[item.action + '.' + name] = (context) => name === 'api_function'
                    ? item[name](values, {}, context)
                    : item[name](context, () => {}, () => true);
            }
        }
        for (const [key, option] of Object.entries(item.options || {})) {
            if (option.get_allowed_values) {
                result[item.action + '.' + key] = (context) => option.get_allowed_values(context);
            }
        }
    }
    return result;
};
globalThis.names = () => Object.keys(functions());
// "token" is "bad" (each request fails) or "user" (the page's token is given, and the requests made with that one fail)
globalThis.call = async (name, token) => {
    const result = await limit(Promise.resolve().then(() =>
        functions()[name]({ conn_name: 'c', conn_opts: { token }, opts: values })));
    return { result, listeners: listeners(), locale: api.getDefaultApi().locale };
};
globalThis.timer = () => new Promise((resolve) => {
    setTimeout(() => { throw new Error('thrown later'); }, 1);
    setTimeout(resolve, 5000, 'not raised');
});
globalThis.ok = () => Promise.resolve('ok');
