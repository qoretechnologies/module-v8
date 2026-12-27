// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of google-ads.qtest: the actions of the catalogue's Google Ads app under the name "google-ads-test", with the
// address of the Google Ads API replaced by the one of the test's server.  The test puts this text into a script of
// its own, after the constants CATALOGUE (the directory of the compiled catalogue), SERVER (the server's address),
// UNREACHABLE (an address that refuses each connection) and UNREACHABLE_ACCOUNT (the account whose requests go there).
const API = "https://googleads.googleapis.com/";
const APP = "google-ads-test";

// keeps the event loop of the program running while the test waits for a call
setInterval(() => {}, 20);

const send = globalThis.fetch;
globalThis.fetch = (url, init) => {
    if (!String(url).startsWith(API)) {
        throw new Error(`the request is not for the Google Ads API: ${url}`);
    }
    const path = String(url).slice(API.length);
    return send((path.includes(`/customers/${UNREACHABLE_ACCOUNT}/`) ? UNREACHABLE : SERVER) + path, init);
};

// waits for a call of the system with its time limit, as the module's own function does
async function runWithTimeout(call, delay) {
    let timer;
    const limit = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no result after ${delay} ms`)), delay);
    });
    return Promise.race([typeof call === "function" ? call() : call, limit]).finally(() => clearTimeout(timer));
}

const app = require(CATALOGUE + "/apps/google-ads").default("en");

exports.actionsCatalogue = {
    "registerAppActions": (api) => {
        const {actions, ...info} = app;
        api.registerApp({...info, "name": APP});
        actions.filter((action) => action.api_function)
            .forEach((action) => api.registerAction({...action, "app": APP}));
    },
};
