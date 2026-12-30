// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The catalogue of tenant-poll.qtest: triggers that run for single polls (qoretechnologies/qore#9877)

const http = require('http');

// a program that is built while this file is there waits until it is gone: a slow build; the test sets the path.  A FIFO
// that the file names is told that the build waits
const holdFile = '%HOLD-FILE%';
{
    const fs = require('fs');
    if (fs.existsSync(holdFile)) {
        let fd;
        try {
            const fifo = fs.readFileSync(holdFile, 'utf8');
            if (fifo) {
                // opened for reading too, so that the call does not wait for a reader
                fd = fs.openSync(fifo, 'r+');
                fs.writeSync(fd, 'b');
            }
        } catch (e) {
            // the test has removed the files meanwhile: nothing waits for the message
        }
        while (fs.existsSync(holdFile)) {
        }
        if (fd !== undefined) {
            fs.closeSync(fd);
        }
    }
}

// each program has its own number
const programId = Math.random();

// what the functions keep in the program between two calls
const kept = {};

const get = (url) => new Promise((resolve, reject) => {
    const req = http.request(url, (res) => {
        res.on('data', () => {});
        res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
});

// the steps that a trigger can take: the test gives them as the option "steps", a list of lists
const steps = {
    // delivers an event
    "emit": ({emit}, n) => { emit({"n": n}); },
    // stores the position, and whether there is more
    "set": ({checkpoint}, position, more) => { checkpoint.set(position, more); },
    // delivers the program and the context of the call
    "who": ({emit, ctx}) => { emit({"program": programId, "conn": ctx.conn_name, "url": (ctx.conn_opts || {}).url}); },
    // delivers what the host gave, and how it arrives in JavaScript
    "given": ({emit, checkpoint}) => {
        const position = checkpoint.get();
        const {since, max_events} = checkpoint.poll;
        emit({
            "position": position === undefined ? null : position,
            "since": since ? new Date(since).toISOString() : null,
            "max_events": max_events,
        });
    },
    // checks the ids of the position as a trigger compares them: with the numbers and strings of an answer
    "known": ({emit, checkpoint}, ids) => {
        const delivered = new Set(checkpoint.get().delivered);
        emit({"known": ids.map((id) => delivered.has(id))});
    },
    "throw": (_, message) => { throw new Error(message); },
    // a promise whose rejection nothing handles, which the host's log counts
    "reject": async () => {
        Promise.reject(new Error('rejected'));
        await new Promise((r) => setTimeout(r, 5));
    },
    "fetch": async (_, url) => { const r = await fetch(url); if (!r.ok) { throw new Error('refused'); } },
    // requests that are sent together, before the function waits for any of them
    "fetch-all": async (_, ...urls) => {
        await Promise.allSettled(urls.map((url) => fetch(url)));
        throw new Error('refused');
    },
    // a request whose failure the trigger does not mind
    "try-fetch": async (_, url) => { try { await fetch(url); } catch (e) { } },
    "http": async (_, url) => { if ((await get(url)) !== 200) { throw new Error('refused'); } },
    // the function goes on after a time
    "wait": async (_, ms) => { await new Promise((r) => setTimeout(r, ms)); },
    "forever": async () => { await new Promise(() => {}); },
    "spin": () => { for (;;) { } },
    "loop": async ({isStopped}) => { while (!isStopped()) { await new Promise((r) => setTimeout(r, 5)); } },
    "hog": () => { const a = []; for (;;) { a.push(new Array(100000).fill(1)); } },
    // keeps the functions of this poll, and uses those that an earlier poll kept
    "keep": (api) => { kept.api = api; },
    "use-kept": ({emit}) => {
        const {api} = kept;
        for (const use of [() => api.emit({"n": 'kept'}), () => api.checkpoint.set({"kept": true}), () => {
            if (!api.isStopped()) { emit({"n": 'the kept poll was not told that it ended'}); }
        }]) {
            // a function that is gone is as good as one that does nothing
            try { use(); } catch (e) { }
        }
    },
    // an app's client that is one object for the whole program: the key is set, and used after a wait
    "client": async ({emit, ctx}) => {
        kept.key = ctx.conn_opts.token;
        await new Promise((r) => setTimeout(r, 50));
        emit({"key": kept.key, "program": programId});
    },
    // work that goes on after the function has ended: requests that are sent again and again
    "leave": async (_, url) => {
        await fetch(url);
        setInterval(() => { fetch(url).catch(() => {}); }, 20);
    },
    "need-vm": () => { require('vm'); },
    "bad-event": ({emit}) => { emit('text'); },
    "bad-position": ({checkpoint}) => { checkpoint.set('text'); },
    // a position with this number of levels below its own
    "deep-position": ({checkpoint}, levels) => {
        let position = {};
        for (let i = 0; i < levels; ++i) {
            position = {"a": position};
        }
        checkpoint.set(position);
    },
    // live data that stays reachable from the program, in megabytes
    "fill": (_, megabytes) => { kept.data = Array.from({"length": megabytes}, () => new Array(131072).fill(1.5)); },
};

// a step without a promise runs at once
const runSteps = async (ctx, emit, isStopped, checkpoint) => {
    const api = {ctx, emit, isStopped, checkpoint};
    for (const [name, ...args] of ctx.opts.steps) {
        const result = steps[name](api, ...args);
        if (result instanceof Promise) {
            await result;
        }
    }
};

// a feed of numbers up to opts.last: delivers those after the position, as many as the poll takes
const runFeed = async (ctx, emit, isStopped, checkpoint) => {
    const position = checkpoint.get();
    let last = position ? position.last : ctx.opts.last;
    const end = Math.min(ctx.opts.last, last + checkpoint.poll.max_events);
    while (last < end) {
        emit({"n": ++last});
    }
    checkpoint.set({last}, end < ctx.opts.last);
};

const event = (app, action, attributes) => ({
    app,
    action,
    "display_name": action,
    "short_desc": action,
    "desc": action,
    "action_code": 1,
    "event_info": {"desc": action, "type": {"type": "hash", "fields": {
        "n": {"type": "any", "display_name": "n", "short_desc": "n", "desc": "n"},
    }}},
    ...attributes,
});

const webhook = {
    "webhook_method": "POST",
    "webhook_register": async () => ({}),
    "webhook_deregister": async () => {},
};

exports.actionsCatalogue = {
    registerAppActions: (api) => {
        // what an app declares about I/O that the sandbox does not see
        const declared = {
            'poll-uncontrolled': {"external_io": true},
            'poll-aware': {"external_io": true, "sandbox_aware": true},
        };
        for (const name of ['poll-test', 'poll-refused', 'poll-host', 'poll-bad-value', 'poll-bad-hook', ...Object.keys(declared)]) {
            api.registerApp({
                name,
                "display_name": name,
                "short_desc": name,
                "desc": name,
                "groups": ["Other"],
                "logo": "PHN2Zy8+",
                "logo_file_name": "test.svg",
                "logo_mime_type": "image/svg+xml",
                ...declared[name],
            });
        }
        for (const app of ['poll-test', 'poll-refused', 'poll-host', ...Object.keys(declared)]) {
            api.registerAction(event(app, 'steps', {"event_function": runSteps, "single_poll": true}));
        }
        api.registerAction(event('poll-host', 'own', {"event_function": runFeed, "single_poll": true}));
        api.registerAction(event('poll-test', 'feed', {"event_function": runFeed, "single_poll": true}));
        api.registerAction(event('poll-test', 'unlisted', {"event_function": runSteps}));
        api.registerAction(event('poll-test', 'refused', {"event_function": runSteps, "single_poll": false}));
        api.registerAction(event('poll-test', 'hook', webhook));
        api.registerAction({
            "app": 'poll-test',
            "action": 'call',
            "display_name": 'call',
            "short_desc": 'call',
            "desc": 'call',
            "action_code": 2,
            "api_function": async (obj) => {
                if (obj && obj.fail) { throw new Error(obj.fail); }
                return {"program": programId};
            },
        });
        // the module refuses these
        api.registerAction(event('poll-bad-value', 'steps', {"event_function": runSteps, "single_poll": 'yes'}));
        api.registerAction(event('poll-bad-hook', 'hook', {...webhook, "single_poll": true}));
    },
};
