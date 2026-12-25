// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The bodies that request-bodies.qtest sends with fetch(); each function returns a promise of what the test compares
var exports = {};
const { Readable, PassThrough } = require('stream');
const http = require('http');
const MiB = 1024 * 1024;
const Url = 'https://api.example.com/upload';

const post = (body, headers) => fetch(Url, {method: 'POST', body, headers, duplex: 'half'});
const sent = async (body, headers) => { await post(body, headers); return 'sent'; };
const failed = async (promise) => {
    try {
        await promise;
        return 'sent';
    } catch (e) {
        return (e.code || e.name) + ': ' + e.message;
    }
};
const httpFailed = (name, value) => {
    const r = http.request('http://api.example.com/x', {method: 'POST'});
    r.on('error', () => {});
    try {
        r[name](value);
        return 'sent';
    } catch (e) {
        return e.code + ': ' + e.message;
    }
};
// a stream that counts its chunks and tells whether it was closed
const counted = (chunk, count) => {
    const state = {chunks: 0, closed: false};
    state.body = (async function* () {
        try {
            for (; state.chunks < count;) {
                ++state.chunks;
                yield chunk;
            }
        } finally {
            state.closed = true;
        }
    })();
    return state;
};
const counts = async (chunk, count) => {
    const s = counted(chunk, count);
    return [await failed(post(s.body)), s.chunks, s.closed].join('|');
};

const forms = {
    text: () => { const f = new FormData(); f.append('a', 'one'); f.append('b', 2); f.append('a', 'two'); return f; },
    empty: () => new FormData(),
    lines: () => { const f = new FormData(); f.append('text', 'a\nb\rc\r\nd'); return f; },
    file: () => {
        const f = new FormData();
        f.append('note', 'Příliš');
        f.append('file', new Blob([new Uint8Array([0, 13, 10, 255])], {type: 'image/png'}), 'žluť.png');
        f.append('file', new File(['x'], 'own.txt', {type: 'text/plain'}));
        f.append('file', new File(['y'], 'own.txt'), 'other.txt');
        f.append('plain', new Blob(['z']));
        return f;
    },
    names: () => {
        const f = new FormData();
        f.append('n"\r\nX-A: 1\nX-B: 2\r\r\n\r\n', 'v');
        f.append('f', new Blob(['x']), 'f"\r\nX-A: 1\n\r\n\r\n--');
        f.append('t', new Blob(['x'], {type: 'text/plain\r\nX-A: 1'}), 't');
        return f;
    },
    surrogate: () => { const f = new FormData(); f.append('a\ud800', 'b\udfff'); f.append('c', new Blob(['x']), 'd\ud800'); return f; },
    changed: () => {
        const f = new FormData();
        for (const v of ['1', '2', '3']) f.append('a', v);
        f.append('b', 'x');
        f.append('c', 'gone');
        f.set('a', 'new');
        f.set('d', new Blob(['d']), 'd.txt');
        f.delete('c');
        return f;
    },
};

exports.forms = Object.keys(forms);
exports.t = {
    // the encoding of Node.js, in an unrestricted program
    nodeForm: async (name) => {
        const r = new Response(forms[name]());
        return r.headers.get('content-type') + '\n' + Buffer.from(await r.arrayBuffer()).toString('base64');
    },
    form: (name) => sent(forms[name]()),
    formType: () => sent(forms.text(), {'Content-Type': 'multipart/x-own'}),
    request: () => fetch(new Request(Url, {method: 'PUT', body: forms.text()})).then(() => 'sent'),
    // a subclass cannot give another type or name than its Blob has
    subclass: () => {
        const evil = 'a"\r\nX-A: 1\r\n\r\n';
        class F extends File {
            get type() { return evil; }
            get name() { return evil; }
            get size() { return 0; }
            async arrayBuffer() { return new TextEncoder().encode(evil).buffer; }
        }
        const f = new FormData();
        f.append('f', new F(['real'], 'real.txt', {type: 'text/plain'}));
        return sent(f);
    },
    methods: () => {
        const f = forms.file();
        const l = [];
        f.forEach((v, k, o) => l.push(k + (o === f)));
        const err = (fn) => { try { fn(); return 'none'; } catch (e) { return e.name; } };
        return JSON.stringify([
            [...f.keys()], [...f.values()].map((v) => typeof v === 'string' ? v : v.name + ':' + v.type + ':' + v.size),
            [...f].length, l, f.get('file').name, f.get('none'), f.getAll('file').length, f.has('note'), f.has('none'),
            Object.prototype.toString.call(f), f.get('file') instanceof File, 'entriesOf' in FormData,
            err(() => f.append('a')), err(() => f.append('a', 'b', 'c')), err(() => f.set('a')),
        ]);
    },

    // Node streams, web streams and generators
    nodeStream: () => sent(Readable.from(['Příliš ', Buffer.from('žluť')]), {'Content-Type': 'text/plain'}),
    webStream: () => sent(new ReadableStream({start(c) { c.enqueue(new Uint8Array([1, 2])); c.enqueue(new Uint8Array([3])); c.close(); }})),
    passThrough: () => { const p = new PassThrough(); p.write('one,'); setTimeout(() => p.end('two'), 20); return sent(p); },
    emptyStream: () => sent(Readable.from([])),
    blob: () => sent(new Blob(['text'], {type: 'text/x-own'})),
    views: () => sent(Readable.from([new Uint16Array([0x4142]), new Uint8Array([1, 2, 3]).subarray(1, 2), new Uint8Array([9]).buffer])),

    // a stream that uses its memory again
    reused: () => sent((async function* () { const b = Buffer.alloc(2); for (const t of ['ab', 'cd', 'ef']) { b.write(t); yield b; } })()),
    // a million chunks of a few bytes, and as many empty ones
    small: () => sent((async function* () { for (let i = 0; i < 1000000; ++i) { yield String(i % 10); yield ''; } })()),

    // what is over the limit
    streamAtLimit: () => counts(Buffer.alloc(MiB), 64),
    streamOverLimit: () => counts(Buffer.alloc(MiB / 2 + 1), 1000),
    endless: () => counts(Buffer.alloc(MiB), Infinity),
    longText: () => counts('ž'.repeat(MiB), Infinity),
    formAtLimit: async (over) => {
        // the size of the encoded form with an empty file
        const f = (n) => { const x = new FormData(); x.append('f', new Blob([Buffer.alloc(n)]), 'f'); return x; };
        const frame = Number(over.split(',')[0]);
        return failed(post(f(64 * MiB - frame + Number(over.split(',')[1]))));
    },
    formText: () => { const f = new FormData(); for (let i = 0; i < 65; ++i) f.append('f', 'x'.repeat(MiB)); return failed(post(f)); },
    // one buffer that many files share: the encoded size counts
    formShared: () => {
        const b = new Blob([Buffer.alloc(MiB)]);
        const f = new FormData();
        for (let i = 0; i < 1000; ++i) f.append('f', b, 'f');
        return failed(post(f));
    },
    blobOver: () => failed(post(new Blob([Buffer.alloc(64 * MiB + 1)]))),

    // what fails
    failing: () => failed(post((async function* () { yield 'one'; throw new Error('read failed'); })())),
    destroyed: () => { const p = new PassThrough(); p.write('x'); setTimeout(() => p.destroy(new Error('gone')), 20); return failed(post(p)); },
    objects: () => failed(post(Readable.from([{a: 1}]))),
    abort: async () => {
        const c = new AbortController();
        const s = counted('x', 1000);
        let closed;
        const end = new Promise((ok) => { closed = ok; });
        const body = (async function* () {
            try {
                for await (const x of s.body) { if (s.chunks === 3) c.abort(); yield x; }
            } finally {
                closed();
            }
        })();
        const l = [await failed(fetch(Url, {method: 'POST', body, signal: c.signal}))];
        await end;
        return l.concat(s.chunks, s.closed).join('|');
    },
    // an abort while the stream has no data: "kind" is the stream, "how" the signal
    abortWaiting: async (arg) => {
        const [kind, how] = arg.split(',');
        let closed;
        const end = new Promise((ok) => { closed = ok; });
        let body;
        if (kind === 'node') {
            body = new PassThrough();
            body.write('one');
            body.once('close', closed);
        } else if (kind === 'web') {
            body = new ReadableStream({start(c) { c.enqueue('one'); }, cancel() { closed(); }});
        } else {
            body = (async function* () { yield 'one'; await new Promise(() => {}); })();
            closed();
        }
        const c = new AbortController();
        const signal = how === 'timeout' ? AbortSignal.timeout(20) : c.signal;
        if (how !== 'timeout') setTimeout(() => c.abort(how === 'reason' ? new Error('own reason') : undefined), 20);
        const late = new Promise((ok) => setTimeout(ok, 10000, 'not ended'));
        const rv = await Promise.race([late, fetch(Url, {method: 'POST', body, signal})
            .then(() => 'sent', (e) => e.name + ': ' + e.message)]);
        return Promise.race([late, end.then(() => rv)]);
    },
    // an abort by the code of the stream itself, when it is read first; no chunk follows
    abortFirstRead: async (kind) => {
        const c = new AbortController();
        const body = kind === 'node' ? new Readable({read() { c.abort(); }})
            : (async function* () { c.abort(); await new Promise(() => {}); })();
        return Promise.race([new Promise((ok) => setTimeout(ok, 10000, 'not ended')),
            fetch(Url, {method: 'POST', body, signal: c.signal}).then(() => 'sent', (e) => e.name + ': ' + e.message)]);
    },
    // an abort directly after fetch(), while the bytes of a form or a Blob are read
    abortBytes: async (kind) => {
        const c = new AbortController();
        const body = kind === 'form' ? forms.file() : new Blob(['text']);
        const promise = fetch(Url, {method: 'POST', body, signal: c.signal});
        c.abort();
        return promise.then(() => 'sent', (e) => e.name + ': ' + e.message);
    },
    // a web stream that is refused before its end is closed
    refusedWeb: async (kind) => {
        let closed;
        const end = new Promise((ok) => { closed = ok; });
        const chunk = kind === 'size' ? Buffer.alloc(33 * MiB) : {a: 1};
        const body = new ReadableStream({pull(c) { c.enqueue(chunk); }, cancel() { closed('closed'); }});
        const error = await failed(post(body));
        return error + '|' + await Promise.race([new Promise((ok) => setTimeout(ok, 10000, 'not closed')), end]);
    },
    // a signal that is not used does not keep the request from being sent
    unusedSignal: () => fetch(Url, {method: 'POST', body: Readable.from(['one']), signal: new AbortController().signal})
        .then(() => 'sent'),
    // a stream that was read before, partly or whole
    usedStream: async (kind) => {
        const again = async (body) => [await failed(post(body)), await failed(post(body))].join('|');
        const web = () => new Blob(['abc']).stream();
        switch (kind) {
            case 'node': return again(Readable.from(['abc']));
            case 'web': return again(web());
            case 'request': {
                const r = new Request(Url, {method: 'POST', body: Readable.from(['abc'])});
                return [await failed(fetch(r)), await failed(fetch(r))].join('|');
            }
            case 'partly': {
                const s = Readable.from(['abc', 'def']);
                await s[Symbol.asyncIterator]().next();
                return failed(post(s));
            }
            case 'partly web': {
                const s = new ReadableStream({start(c) { c.enqueue('abc'); c.enqueue('def'); c.close(); }});
                const r = s.getReader();
                await r.read();
                r.releaseLock();
                return failed(post(s));
            }
            case 'locked': { const s = web(); s.getReader(); return failed(post(s)); }
            case 'closed': { const s = Readable.from(['abc']); s.destroy(); return failed(post(s)); }
        }
    },
    // the chunks of an answer
    answerChunks: async () => {
        const l = [];
        const r = await fetch('https://api.example.com/binary');
        for await (const c of r.body) l.push([Buffer.isBuffer(c), c.toString('hex'), c.buffer.byteLength].join(','));
        for await (const c of Readable.from(new Response('text ž').body)) l.push(c + '');
        // the program may change a chunk: the answer stays
        for await (const c of r.body) c.fill(1);
        l.push(Buffer.from(await r.arrayBuffer()).toString('hex'));
        return l.join('|');
    },
    httpForm: async () => httpFailed('write', forms.text()) + '|' + httpFailed('end', forms.text()),
    // no body of a request; each gives the same error with fetch() and with http
    otherObjects: async () => {
        // http takes a function as a callback
        const l = [await failed(post(() => 'text'))];
        for (const v of [{a: 1}, {toString: () => 'text'}, [1, 2], new Map(), new Date(0), Promise.resolve('x')]) {
            const e = new Set([await failed(post(v)), httpFailed('write', v), httpFailed('end', v)]);
            l.push(...e);
        }
        return l.join('|');
    },
    httpOthers: () => [...new Set(['write', 'end'].flatMap((n) => [new Blob(['b']), Readable.from(['s'])]
        .map((v) => httpFailed(n, v))))].join('|'),
    responseText: () => new Response({a: 1}).text(),
    pending: () => failed(post(new PassThrough())),

    // the bodies that need no reading
    others: async () => {
        await sent('text');
        await sent(new Uint8Array([1, 2]));
        await sent(new Uint8Array([3]).buffer);
        await sent(new URLSearchParams({a: '1 2'}));
        await sent(new String('object'));
        await sent(Buffer.from('buffer'));
        await sent(new Uint16Array([0x4142]));
        await sent(new DataView(new Uint8Array([4, 5, 6]).buffer, 1));
        await sent(12);
        await sent(false);
        return sent(undefined);
    },
    // the same with http, each once with write() and once with end()
    httpKinds: async () => {
        const kinds = ['text', Buffer.from('buffer'), new Uint16Array([0x4142]), new Uint8Array([3]).buffer, new URLSearchParams({a: '1 2'}),
            new String('object')];
        for (const v of kinds) {
            await new Promise((ok, no) => {
                const r = http.request(Url, {method: 'POST'}, ok);
                r.on('error', no);
                r.write(v);
                r.end(v);
            });
        }
        return 'sent';
    },
    // sent before fetch() returns, as before: the order of the marks tells
    atOnce: async () => {
        const p = post('at once');
        await fetch('https://api.example.com/mark', {method: 'POST'});
        await p;
        return 'sent';
    },
    answerBlob: async () => {
        const b = await (await fetch('https://api.example.com/binary')).blob();
        return [b instanceof Blob, b.type, Buffer.from(await b.arrayBuffer()).toString('hex')].join('|');
    },
};
