// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The bootstrap of a restricted JavaScript program (qoretechnologies/qore#6845)
//
// A restricted program runs trusted code (the TypeScript apps of this module) for callers that a Qore sandbox
// governs: no code of the caller runs in it, only data of the caller reaches it, and the program must not give that
// data access to the process.  Node.js has no permission model per isolate, so the program is built to keep its code
// from what the sandbox does not control:
// - code is loaded by the loader below, not by Node's module loader: a module object has no constructor and no link
//   to Module._load, and require() resolves only the files of the module's own roots and an allowlist of builtins
// - the builtins that reach files, processes, the network or the runtime itself are refused; the ones that the
//   module's own code needs while it loads (the catalogue's schema cache) are given through a membrane during the
//   load phase only, which checks the seal at each use: the code that runs while a program loads must be trusted by
//   the host, and what a caller gives comes only after the seal
// - globals that reach the runtime (process, require, fetch, WebSocket, ...) are removed or replaced before any
//   code is loaded, so that new Function() code, which runs in the global scope, finds nothing more than a module
// - dynamic import() is refused by the host callback that the C++ side installs
// - network requests go through the host bridge (fetch and the http/https modules), which the C++ side gives
//   as _qoreBoot.bridge: the host makes the request under the caller's sandbox
//
// The loader uses only functions taken before the program's code runs, objects without a prototype as tables, and
// values that only this file has.
//
// This file is the body of the LoadEnvironment() main script of a restricted program: it runs with Node's internal
// require(), and _qoreBoot holds the data that the C++ side gave (see QoreV8Program::init())

'use strict';

// dynamic import() is refused from here on: Node has installed its own callback while it prepared the main script
_qoreBoot.lockImports();

const _qoreR = (() => {
    // taken before any code of the program runs; the loader uses only these
    const { apply, construct, defineProperty, deleteProperty, getOwnPropertyDescriptor, getPrototypeOf, ownKeys,
        setPrototypeOf } = Reflect;
    const { create, freeze } = Object;
    const { isArray } = Array;
    // method(object, ...args) for a method of a prototype
    const uncurry = (f) => (self, ...args) => apply(f, self, args);
    const startsWith = uncurry(String.prototype.startsWith);
    const sliceString = uncurry(String.prototype.slice);
    const bind = uncurry(Function.prototype.bind);
    const weakGet = uncurry(WeakMap.prototype.get);
    const weakSet = uncurry(WeakMap.prototype.set);
    const weakHas = uncurry(WeakSet.prototype.has);
    const { Error, Promise, Proxy, TypeError } = globalThis;
    const { reject } = Promise;
    const { then } = Promise.prototype;
    const { parse: parseJson, stringify: stringifyJson } = JSON;
    const { ceil } = Math;
    // an object with the names as its own properties, used as a set
    const table = (names) => names.reduce((o, n) => { o[n] = true; return o; }, create(null));

    // the real process object, which the minimal process replaces as the global once the load starts
    const realProcess = process;
    // the process object has its own event methods
    {
        const emitter = require('events').prototype;
        const names = ownKeys(emitter);
        for (let i = 0; i < names.length; ++i) {
            if (typeof emitter[names[i]] === 'function' && names[i] !== 'constructor') {
                defineProperty(realProcess, names[i], {
                    __proto__: null,
                    value: realProcess[names[i]],
                    writable: true,
                    configurable: true,
                });
            }
        }
    }
    // Node.js writes its own warnings with the streams of the process: as the console, they are silent in a restricted
    // program, and no stream of the process is made for it
    {
        const nothing = () => {};
        const output = freeze({
            __proto__: null,
            isTTY: false,
            write: () => true,
            on: nothing,
            once: nothing,
            removeListener: nothing,
            listenerCount: () => 0,
        });
        const names = ['stdout', 'stderr'];
        for (let i = 0; i < names.length; ++i) {
            if (!defineProperty(realProcess, names[i], {__proto__: null, value: output, writable: false,
                enumerable: true, configurable: false})) {
                throw new Error('cannot prepare a restricted program: ' + names[i]);
            }
        }
    }
    // called at the seal
    let endLoading;
    // the host reads what is recorded here: a rejection that nothing handles, and one that is handled later
    {
        const { rejection } = _qoreBoot;
        realProcess.on('unhandledRejection', (reason, promise) => { rejection(promise, reason); });
        realProcess.on('rejectionHandled', (promise) => { rejection(promise); });
        // Node.js reports what was rejected at the end of the loading in the next turn of its event loop, together with
        // what the first call rejects; the immediate runs after that turn
        const { nextTick } = realProcess, immediate = setImmediate;
        endLoading = () => {
            apply(nextTick, realProcess, [() => { immediate(() => { rejection(); }); }]);
        };
    }
    const { isBuiltin } = require('module');
    const vm = require('vm');
    const { compileFunction } = vm;
    const { Stats } = require('fs');
    const path = require('path');
    const { basename, dirname, resolve } = path;

    // The loader looks for files also once the program is sealed, to give what is loaded already: it calls the native
    // functions itself, with a path only, so no code of the program runs meanwhile
    const { mode, readFile, realpath } = (() => {
        const files = process.binding('fs');
        const { readFileUtf8, realpath, stat } = files;
        const { includes } = String.prototype;
        const call = (f, file, args) => {
            if (typeof file !== 'string' || apply(includes, file, ['\0'])) {
                throw new TypeError('invalid file name');
            }
            return apply(f, files, args);
        };
        return {
            __proto__: null,
            // the type and the permissions of a file; undefined if there is none
            mode: (file) => {
                const stats = call(stat, file, [file, false, undefined, false]);
                return stats && stats[1];
            },
            // the text of a file (flags: O_RDONLY)
            readFile: (file) => call(readFileUtf8, file, [file, 0]),
            realpath: (file) => call(realpath, file, [file, 'utf8']),
        };
    })();

    // the functions of fs that the search for a file uses
    const loaderFs = freeze({
        __proto__: null,
        readFileSync: readFile,
        realpathSync: freeze({__proto__: null, native: realpath}),
        statSync: (file) => ({__proto__: null, mode: mode(file)}),
    });

    const boot = _qoreBoot;
    // the directories whose files the program may load (the module's distribution and its node_modules)
    const roots = boot.roots.map((r) => realpath(resolve(r)));
    // the source of the main module
    const mainSource = boot.source;
    const mainFilename = boot.filename;
    // the host bridge for network requests: function(hash) -> hash
    const bridge = boot.bridge;
    // the host's account of the request bodies: function(json) -> json (see openBody())
    const bodyAccount = boot.bodyAccount;

    let sealed = false;

    // a refusal: the error code tells the host that the app needs a builtin that tenants do not get
    const denied = (what) => {
        const err = new Error(`QORE_TENANT_DENIED_BUILTIN: ${what} is not available in a restricted program`);
        err.code = 'QORE_TENANT_DENIED_BUILTIN';
        err.builtin = what;
        return err;
    };

    // ---- the network of Node.js: closed before any other code runs ----
    // sets a property for good, which is listed as the one that it replaces: code can copy a module by the names of its
    // functions; a program that cannot be prepared does not start
    const fix = (object, name, value) => {
        const old = getOwnPropertyDescriptor(object, name);
        if (!defineProperty(object, name, {__proto__: null, value, writable: false,
            enumerable: old !== undefined && old.enumerable, configurable: false})) {
            throw new Error('cannot prepare a restricted program');
        }
    };
    // Every socket, pipe, server and DNS query of the program is opened by a method of one of these native types, whatever
    // module or library uses it; the types are the program's own.  Each method gives the error code of a system that does
    // not permit it, as Node.js expects one: an exception there would not reach the caller
    const closeNetwork = () => {
        const { UV_EACCES } = process.binding('uv');
        // a version of Node.js without one of the methods opens its sockets in another way: the program does not start
        const replace = (object, name, value) => {
            if (typeof object[name] !== 'function') {
                throw new Error('cannot prepare a restricted program: ' + name);
            }
            fix(object, name, freeze(value));
        };
        const refuse = () => UV_EACCES;
        const { TCP } = process.binding('tcp_wrap');
        const { Pipe } = process.binding('pipe_wrap');
        const { UDP } = process.binding('udp_wrap');
        const dns = process.binding('cares_wrap');
        for (const [type, names] of [
            [TCP, ['bind', 'bind6', 'listen', 'connect', 'connect6']],
            [Pipe, ['bind', 'listen', 'connect', 'fchmod']],
            [UDP, ['open', 'bind', 'bind6', 'connect', 'connect6', 'send', 'send6', 'recvStart']],
            [dns.ChannelWrap, ['queryAny', 'queryA', 'queryAaaa', 'queryCaa', 'queryCname', 'queryMx', 'queryNs', 'queryTlsa',
                'queryTxt', 'querySrv', 'queryPtr', 'queryNaptr', 'querySoa', 'getHostByAddr']],
        ]) {
            for (const name of names) {
                replace(type.prototype, name, refuse);
            }
        }
        // later versions have more queries
        for (const name of ownKeys(dns.ChannelWrap.prototype)) {
            if (/^query/.test(name)) {
                fix(dns.ChannelWrap.prototype, name, refuse);
            }
        }
        replace(dns, 'getaddrinfo', refuse);
        replace(dns, 'getnameinfo', refuse);
        // open() takes the number of a descriptor that is open already, and the constructor of TTY as well; Node.js itself
        // needs neither, as the streams of the process are silent
        replace(TCP.prototype, 'open', refuse);
        replace(Pipe.prototype, 'open', refuse);
        const { TTY } = process.binding('tty_wrap');
        replace(TTY.prototype, 'constructor', () => { throw denied('tty'); });
        // the usual refusal for what connects a socket or starts a server, before a name is looked up
        const { Server, Socket } = require('net');
        const deny = () => { throw denied('the network'); };
        replace(Socket.prototype, 'connect', deny);
        replace(Server.prototype, 'listen', deny);
    };
    // Node's own HTTP client has one place, a property of the global object: the library uses the client that it finds
    // there and makes one only if there is none.  The place is taken by a client that refuses every request (.1: the
    // library of Node.js 22 and 24, .2: the one of Node.js 26, which has both)
    const takeClientPlace = () => {
        const client = freeze({__proto__: null, dispatch: freeze(() => { throw denied('the network'); })});
        fix(globalThis, Symbol.for('undici.globalDispatcher.1'), client);
        fix(globalThis, Symbol.for('undici.globalDispatcher.2'), client);
    };
    closeNetwork();

    // ---- the methods with which Node.js sends an object to another thread: a restricted program has no threads ----
    {
        const names = ['messaging_transfer_symbol', 'messaging_transfer_list_symbol', 'messaging_deserialize_symbol'];
        const classes = ['AbortSignal', 'ReadableStream', 'WritableStream', 'TransformStream'];
        for (let i = 0; i < classes.length; ++i) {
            const { prototype } = globalThis[classes[i]];
            const keys = ownKeys(prototype);
            let count = 0;
            for (let j = 0; j < keys.length; ++j) {
                if (typeof keys[j] === 'symbol' && names.includes(keys[j].description)
                    && deleteProperty(prototype, keys[j])) {
                    ++count;
                }
            }
            if (count !== names.length) {
                throw new Error('cannot prepare a restricted program: ' + classes[i]);
            }
        }
    }
    takeClientPlace();

    // ---- processes: closed from the start; files: closed when the program is sealed ----
    // As for the network: every process is started by one of two functions, every file is reached by a function of one
    // native object or a method of one of its types, and a directory is read by the methods of one class, whatever module
    // or class uses them.  They are taken here, before any other code runs; the seal replaces those of files for good
    const closeFiles = (() => {
        const files = process.binding('fs');
        const { FileHandle, FSReqCallback, StatWatcher } = files;
        // the types of the object, also those that a later version of Node.js adds; a request does nothing by itself
        const types = ownKeys(files).filter((name) => /^[A-Z]/.test(String(name)) && typeof files[name] === 'function'
            && files[name] !== FSReqCallback).map((name) => files[name].prototype);
        const { FSEvent } = process.binding('fs_event_wrap');
        const { Process } = process.binding('process_wrap');
        const spawnSync = process.binding('spawn_sync');
        const fs = require('fs');
        const { Dir } = fs;
        const { nextTick } = realProcess;
        const request = FSReqCallback.prototype;
        // the native type of an open directory, which no module gives: Node.js 22 can give its objects to a program
        // (see the shim of async_hooks)
        let directory;
        {
            const hook = require('async_hooks').createHook({init: (id, type, trigger, resource) => {
                if (type === 'DIRHANDLE') {
                    directory = getPrototypeOf(resource);
                }
            }}).enable();
            try {
                fs.opendirSync('/').closeSync();
            } finally {
                hook.disable();
            }
            if (!directory) {
                throw new Error('cannot prepare a restricted program: DirHandle');
            }
        }
        const need = (object, names) => {
            for (const name of names) {
                if (typeof object[name] !== 'function') {
                    throw new Error('cannot prepare a restricted program: ' + String(name));
                }
            }
        };
        need(files, ['open', 'openFileHandle', 'read', 'readBuffers', 'readFileUtf8', 'readdir', 'writeBuffer',
            'writeBuffers', 'writeString', 'writeFileUtf8', 'stat', 'fstat', 'realpath']);
        need(FileHandle.prototype, ['readStart', 'close', 'releaseFD']);
        need(Dir.prototype, ['read', 'readSync', 'entries', Symbol.asyncIterator]);
        need(directory, ['read']);
        need(fs, ['opendir', 'opendirSync']);
        need(fs.promises, ['opendir']);
        need(StatWatcher.prototype, ['start']);
        need(FSEvent.prototype, ['start']);
        need(Process.prototype, ['spawn']);
        need(spawnSync, ['spawn']);
        // the names of an object's functions; a type is not called: what it makes is closed by its methods
        const functions = (object) => ownKeys(object).filter((name) => name !== 'constructor'
            && typeof getOwnPropertyDescriptor(object, name).value === 'function' && !/^[A-Z]/.test(String(name)));
        // what is open can still be closed by its own object, also by Node.js at the end of a use that began before the
        // seal; a descriptor's number closes nothing
        const own = [FileHandle.prototype, Dir.prototype, directory];
        const closing = ['close', 'closeSync', Symbol.dispose, Symbol.asyncDispose];
        const closed = [files, Dir.prototype, directory, ...types].map((object) => [object,
            functions(object).filter((name) => !own.includes(object) || !closing.includes(name))]);
        // Node.js expects the error of a call where it asks for the result: in a callback, or as an exception (its functions
        // with a promise are async functions)
        const denyFiles = freeze((...args) => {
            const error = denied('fs');
            for (let i = 0; i < args.length; ++i) {
                const arg = args[i];
                if (arg !== null && typeof arg === 'object' && getPrototypeOf(arg) === request) {
                    apply(nextTick, realProcess, [() => arg.oncomplete(error)]);
                    return undefined;
                }
            }
            throw error;
        });
        // packages load child_process, but no code of a program needs a process, also while it loads
        const denyProcesses = freeze(() => { throw denied('child_process'); });
        fix(Process.prototype, 'spawn', denyProcesses);
        fix(spawnSync, 'spawn', denyProcesses);
        // Refuses a function from the start.  One that is missing although this Node.js should have it could have another
        // name: the program does not start
        const refuse = (object, name, value, expected) => {
            if (typeof object[name] === 'function') {
                fix(object, name, value);
            } else if (expected) {
                throw new Error('cannot prepare a restricted program: ' + name);
            }
        };
        // true if this Node.js has a function that came with these releases of Node.js 22 and 23
        const since = (() => {
            const version = realProcess.version.slice(1).split('.');
            const major = +version[0], minor = +version[1];
            return (first22, first23) => major > 23 || (major === 23 && minor >= first23)
                || (major === 22 && minor >= first22);
        })();
        // the function that puts another program in the place of the process
        refuse(realProcess, 'execve', denyProcesses, since(15, 11));
        // a handle does not lead to its type, which takes the number of any descriptor
        fix(FileHandle.prototype, 'constructor', denyFiles);
        fix(directory, 'constructor', denyFiles);
        // the functions that open a file in another way: refused from the start.  A blob reads its file later; the
        // others have a native library open a file or load code by a name
        const denial = (what) => freeze(() => { throw denied(what); });
        refuse(fs, 'openAsBlob', denial('fs.openAsBlob()'), true);
        {
            const crypto = require('crypto');
            const tls = require('tls');
            refuse(crypto, 'setEngine', denial('crypto.setEngine()'), true);
            refuse(tls, 'getCACertificates', denial('tls.getCACertificates()'), since(15, 10));
            const context = getPrototypeOf(tls.createSecureContext({ca: []}).context);
            // Node.js has this constant if it was built with engines; Node.js 26 has none
            const engines = crypto.constants.ENGINE_METHOD_ALL !== undefined;
            refuse(context, 'setEngineKey', denial('the option privateKeyEngine'), engines);
            refuse(context, 'setClientCertEngine', denial('the option clientCertEngine'), engines);
        }
        // a directory is opened by functions of a native object that no module gives
        let filesClosed = false;
        const { opendir, opendirSync } = fs;
        const openDirectory = fs.promises.opendir;
        fix(fs, 'opendirSync', freeze((...args) => {
            if (filesClosed) {
                throw denied('fs');
            }
            return apply(opendirSync, fs, args);
        }));
        fix(fs, 'opendir', freeze((...args) => {
            // as Node.js finds it
            const callback = typeof args[1] === 'function' ? args[1] : args[2];
            if (!filesClosed || typeof callback !== 'function') {
                return apply(opendir, fs, args);
            }
            apply(nextTick, realProcess, [callback, denied('fs')]);
            return undefined;
        }));
        fix(fs.promises, 'opendir', freeze(async (...args) => {
            if (filesClosed) {
                throw denied('fs');
            }
            return apply(openDirectory, fs.promises, args);
        }));
        return () => {
            filesClosed = true;
            for (let i = 0; i < closed.length; ++i) {
                const object = closed[i][0];
                const names = closed[i][1];
                for (let j = 0; j < names.length; ++j) {
                    fix(object, names[j], denyFiles);
                }
            }
            fix(FSEvent.prototype, 'start', denyFiles);
        };
    })();

    // the builtins that every restricted program gets: they reach no file, process or network
    const allowed = table(['assert', 'assert/strict', 'buffer', 'events', 'stream', 'stream/promises',
        'stream/web', 'string_decoder', 'url', 'util', 'util/types', 'querystring', 'punycode', 'zlib', 'crypto',
        'path', 'path/posix', 'timers', 'timers/promises', 'perf_hooks', 'async_hooks', 'diagnostics_channel']);
    // the builtins that the module's own code may use while it loads, through the membrane, until the seal
    const loadPhase = table(['fs', 'fs/promises', 'child_process', 'net', 'tls', 'dns', 'dns/promises']);
    // the builtins that the shims replace, from the start: the code keeps the modules that it loads, so a module
    // that it uses after the seal must be the shim already; the host bridge decides what a request may reach
    const shims = create(null);
    // the program has its own path objects
    {
        const posix = {...path.posix};
        const win32 = {...path.win32};
        posix.posix = win32.posix = posix;
        posix.win32 = win32.win32 = win32;
        shims['path'] = shims['path/posix'] = posix;
    }

    // the membrane: wraps a value of a load-phase builtin so that every use checks the seal
    const membraneCache = new WeakMap();
    // the descriptor of an own property, without a prototype
    const describe = (t, p) => {
        const d = getOwnPropertyDescriptor(t, p);
        if (d) {
            setPrototypeOf(d, null);
        }
        return d;
    };
    // the getters of a file's times keep what they calculate in their object
    const timeGetters = new WeakMap();
    {
        const names = ['atime', 'mtime', 'ctime', 'birthtime'];
        for (let i = 0; i < names.length; ++i) {
            const d = describe(Stats.prototype, names[i]);
            if (d && d.get) {
                weakSet(timeGetters, d.get, true);
            }
        }
    }
    // the value of a property of a builtin's object; an inherited getter gets the wrapped object
    const read = (value, p, wrapped) => {
        let o = value;
        let d = describe(o, p);
        while (!d) {
            o = getPrototypeOf(o);
            if (o === null) {
                return undefined;
            }
            d = describe(o, p);
        }
        if ('value' in d) {
            return d.value;
        }
        return d.get && apply(d.get, o === value || weakGet(timeGetters, d.get) ? value : wrapped, []);
    };
    // true for a primitive or an object of data, all of whose own values are primitives, such as fs.constants
    const isData = (v) => {
        if (v === null || (typeof v !== 'object' && typeof v !== 'function')) {
            return true;
        }
        if (typeof v === 'function') {
            return false;
        }
        const keys = ownKeys(v);
        for (let i = 0; i < keys.length; ++i) {
            const x = describe(v, keys[i]);
            if (!x || !('value' in x) || (x.value !== null && (typeof x.value === 'object'
                || typeof x.value === 'function'))) {
                return false;
            }
        }
        return true;
    };
    // the functions of fs/promises that return a promise: such a function never throws, and code that handles a file that
    // cannot be read, as the AWS SDK for its configuration files, handles the rejection.  Once the program is sealed, a
    // call returns a promise rejected with the refusal (qoretechnologies/qore#10359); all other functions throw it, also
    // those of fs with a callback, and glob() and watch(), which return an iterator
    // The code of the error stays the one of a refusal, not ENOENT: nothing has looked whether the file exists
    const { isGeneratorFunction, isPromise } = require('util').types;
    const rejecting = new WeakSet();
    {
        const promises = require('fs/promises');
        for (const k of ownKeys(promises)) {
            const { value } = getOwnPropertyDescriptor(promises, k);
            if (typeof value === 'function' && !isGeneratorFunction(value)) {
                rejecting.add(value);
            }
        }
    }
    // the result of a call while the program loads.  A proxy of a promise is no promise: then() and await refuse it, so
    // the program gets a promise of its own with the wrapped value.  What arrives after the seal is refused
    const giveResult = (value, name) => {
        if (!isPromise(value)) {
            return wrap(value, name);
        }
        // then() asks the promise for its constructor: with its own, a getter that the program put in the place of
        // Promise.prototype.constructor does not get the builtin's promise, whose value is not wrapped
        defineProperty(value, 'constructor', {__proto__: null, value: Promise});
        return new Promise((fulfill, refuse) => {
            apply(then, value, [(v) => {
                if (sealed) {
                    refuse(denied(name));
                } else {
                    fulfill(wrap(v, name));
                }
            }, (e) => { refuse(sealed ? denied(name) : e); }]);
        });
    };
    const wrap = (value, name) => {
        if (value === null || (typeof value !== 'object' && typeof value !== 'function')) {
            return value;
        }
        let w = weakGet(membraneCache, value);
        if (w) {
            return w;
        }
        const check = () => {
            if (sealed) {
                throw denied(name);
            }
        };
        // the target is an empty object of the same kind, not the builtin's own: a proxy must report a fixed property of
        // its target as it is.  A bound function has no prototype
        const target = typeof value === 'function'
            ? (describe(value, 'prototype') ? function () {} : bind(function () {}, undefined))
            : isArray(value) ? [] : {};
        // the value of a property: fixed data is given as it is, and stays usable once the program is sealed
        const give = (d, v) => d && 'value' in d && !d.configurable && !d.writable && isData(v) ? v : wrap(v, name);
        w = new Proxy(target, {
            __proto__: null,
            get(t, p) { check(); return give(describe(value, p), read(value, p, w)); },
            set() { return false; },
            has(t, p) { check(); return p in value; },
            ownKeys() { check(); return ownKeys(value); },
            getOwnPropertyDescriptor(t, p) {
                check();
                const d = describe(value, p);
                if (d) {
                    if ('value' in d) {
                        d.value = give(d, d.value);
                    } else {
                        d.get = wrap(d.get, name);
                        d.set = wrap(d.set, name);
                    }
                    // as the target has it: the prototype of a function and the length of an array are fixed there, and
                    // can be assigned
                    const own = describe(t, p);
                    if (own && !own.configurable) {
                        d.writable = true;
                    } else {
                        d.configurable = true;
                    }
                }
                return d;
            },
            getPrototypeOf() { check(); return wrap(getPrototypeOf(value), name); },
            setPrototypeOf() { return false; },
            preventExtensions() { return false; },
            defineProperty() { return false; },
            deleteProperty() { return false; },
            apply(t, thisArg, args) {
                if (sealed && weakHas(rejecting, value)) {
                    return apply(reject, Promise, [denied(name)]);
                }
                check();
                return giveResult(apply(value, thisArg, args), name);
            },
            construct(t, args) { check(); return wrap(construct(value, args), name); },
        });
        weakSet(membraneCache, value, w);
        return w;
    };

    // the modules that the loader has loaded, by file name
    const cache = create(null);

    // finds the file of a name: the build puts the text of the file in place of the mark, as the scan of
    // TenantActionRunner::probeApps() uses the same file
    const { resolveFile } = (() => {
        const module = {};
        /*%EMBED qlib/TypeScriptActionInterface/js/resolve-modules.cjs%*/
        return module.exports;
    })()(loaderFs, path, roots, denied);

    const builtinName = (id) => startsWith(id, 'node:') ? sliceString(id, 5) : id;

    const requireBuiltin = (name) => {
        if (name in shims) {
            return shims[name];
        }
        if (name in allowed) {
            return require(name);
        }
        if (!sealed && name in loadPhase) {
            return wrap(require(name), name);
        }
        throw denied(name);
    };

    const makeRequire = (dir) => {
        const req = function require(id) {
            if (typeof id !== 'string') {
                throw new TypeError('require() expects a string');
            }
            const name = builtinName(id);
            if (startsWith(id, 'node:') || isBuiltin(name)) {
                return requireBuiltin(name);
            }
            return loadFile(resolveFile(id, dir));
        };
        req.resolve = (id) => {
            const name = builtinName(id);
            if (startsWith(id, 'node:') || isBuiltin(name)) return id;
            return resolveFile(id, dir);
        };
        req.cache = freeze(create(null));
        return freeze(req);
    };

    // an error of the package node-fetch about a header names the reason in fixed words, as in the main system
    // (TypeScriptActionInterfacePriv::RequestErrorCode).  Its functions and classes use these methods.  Every error
    // of the native method gets this text, also one that the toString() of the value throws
    const guardHeaders = (type) => {
        const names = ['append', 'set'];
        for (let i = 0; i < names.length; ++i) {
            const name = names[i];
            const native = type.prototype[name];
            if (typeof native !== 'function') {
                continue;
            }
            defineProperty(type.prototype, name, {
                __proto__: null,
                value(...args) {
                    try {
                        return apply(native, this, args);
                    } catch (e) {
                        throw new TypeError('The login of the connection, or another header of the request, has a '
                            + 'character or a form that is not allowed in a request');
                    }
                },
                writable: true,
                enumerable: true,
                configurable: true,
            });
        }
    };

    const loadFile = (file) => {
        const cached = cache[file];
        if (cached) {
            return cached.exports;
        }
        if (sealed) {
            throw denied(`loading a file once the program is sealed (${basename(file)})`);
        }
        // a plain module object: no constructor, no link to Node's loader
        const mod = create(null);
        mod.exports = {};
        mod.id = file;
        mod.filename = file;
        mod.loaded = false;
        mod.children = [];
        mod.paths = [];
        cache[file] = mod;
        try {
            const src = readFile(file);
            if (sliceString(file, -5) === '.json') {
                mod.exports = parseJson(src);
            } else {
                runModule(mod, src, file);
                if (/[\\/]node-fetch[\\/]/.test(file) && typeof mod.exports?.Headers === 'function') {
                    guardHeaders(mod.exports.Headers);
                }
            }
        } catch (e) {
            delete cache[file];
            throw e;
        }
        mod.loaded = true;
        return mod.exports;
    };

    const runModule = (mod, src, file) => {
        mod.require = makeRequire(dirname(file));
        const fn = compileFunction(src, ['exports', 'require', 'module', '__filename', '__dirname'], {
            __proto__: null,
            filename: file,
            // no host callback: a dynamic import() in the module is refused
        });
        apply(fn, mod.exports, [mod.exports, mod.require, mod, file, dirname(file)]);
    };

    // ---- globals: removed or replaced before any code of the program runs ----
    const minimalProcess = Object.freeze({
        env: Object.freeze(Object.create(null)),
        argv: Object.freeze([]),
        version: realProcess.version,
        versions: Object.freeze({...realProcess.versions}),
        platform: realProcess.platform,
        arch: realProcess.arch,
        release: Object.freeze({name: 'node'}),
        nextTick: (...a) => realProcess.nextTick(...a),
        hrtime: Object.assign((t) => realProcess.hrtime(t), {bigint: () => realProcess.hrtime.bigint()}),
        uptime: () => realProcess.uptime(),
        emitWarning: () => {},
        cwd: () => '/',
        on: () => minimalProcess,
        once: () => minimalProcess,
        off: () => minimalProcess,
        removeListener: () => minimalProcess,
        listenerCount: () => 0,
        exit: () => { throw denied('process.exit'); },
        stdout: Object.freeze({write: () => true, isTTY: false}),
        stderr: Object.freeze({write: () => true, isTTY: false}),
    });

    // no global loads Node's own HTTP client: the events of a web socket and of a message port are classes of that
    // library, and Node loads it for each message that a port receives
    const removeGlobals = ['require', 'module', 'exports', 'WebSocket', 'EventSource', 'MessageEvent', 'CloseEvent',
        'ErrorEvent', 'MessageChannel', 'MessagePort', 'Worker', 'BroadcastChannel', 'Storage', 'localStorage',
        'sessionStorage', 'qore'];
    // the console writes to the process's stdout and stderr: a restricted program's output is dropped
    const noop = () => {};
    globalThis.console = Object.freeze(Object.fromEntries(['log', 'info', 'warn', 'error', 'debug', 'trace', 'dir',
        'table', 'time', 'timeEnd', 'timeLog', 'group', 'groupEnd', 'groupCollapsed', 'count', 'countReset',
        'assert'].map((k) => [k, noop])));
    const remove = (object, name) => {
        if (!deleteProperty(object, name)) {
            throw new Error('cannot prepare a restricted program: ' + name);
        }
    };
    for (const g of removeGlobals) {
        remove(globalThis, g);
    }
    // the network globals are replaced by the bridge's shims below
    for (const g of ['fetch', 'Request', 'Response', 'Headers', 'FormData']) {
        remove(globalThis, g);
    }

    // the streaming functions of WebAssembly take only a Response of Node's own HTTP client
    remove(WebAssembly, 'compileStreaming');
    remove(WebAssembly, 'instantiateStreaming');
    // structuredClone() transfers array buffers: a stream or an abort signal is transferred with a message port
    {
        const clone = globalThis.structuredClone;
        const byteLength = uncurry(getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get);
        const { iterator } = Symbol;
        // the array buffers of the option, in a list that is read as it was checked
        const toTransferList = (given) => {
            const list = [...given];
            const size = list.length;
            for (let i = 0; i < size; ++i) {
                try {
                    byteLength(list[i]);
                } catch (e) {
                    throw denied('the transfer of an object other than an ArrayBuffer');
                }
            }
            defineProperty(list, iterator, {
                __proto__: null,
                value: () => {
                    let i = 0;
                    return {
                        __proto__: null,
                        next: () => (i < size ? {__proto__: null, done: false, value: list[i++]}
                            : {__proto__: null, done: true, value: undefined}),
                    };
                },
            });
            return list;
        };
        defineProperty(globalThis, 'structuredClone', {
            __proto__: null,
            value: {structuredClone(value, options) {
                if (options === undefined || options === null) {
                    // with no argument, Node.js gives its error
                    return apply(clone, undefined, arguments.length ? [value] : []);
                }
                const { transfer } = options;
                return clone(value, {__proto__: null, transfer: transfer === undefined ? [] : toTransferList(transfer)});
            }}.structuredClone,
            writable: true,
            enumerable: true,
            configurable: true,
        });
    }

    // ---- the network: every request goes through the host bridge ----
    const { Buffer } = require('buffer');
    const EventEmitter = require('events');
    const stream = require('stream');
    const { URL, Url } = require('url');

    // the host's request: {method, url, headers, body_b64, timeout_ms, redirect, step} -> {status, status_text,
    // headers, body_b64, url, step}, as JSON both ways, so that only plain data crosses into the host; the host raises
    // an exception when the request is refused or fails, which is given to the program as an Error whose code is the Qore
    // error code
    // body: the bytes of the body, if the host takes them beside the JSON text; the host copies them once
    const hostRequest = (req, body) => {
        if (typeof bridge !== 'function') {
            throw denied('the network');
        }
        let out;
        try {
            out = body ? bridge(stringifyJson(req), body) : bridge(stringifyJson(req));
        } catch (e) {
            if (e instanceof Error) {
                throw e;
            }
            const msg = String(e);
            const err = new Error(msg);
            const m = /^([A-Z0-9][A-Z0-9_-]*): /.exec(msg);
            if (m) {
                err.code = m[1];
            }
            throw err;
        }
        return parseJson(out);
    };

    // the URL that Node.js requests for a URL given as a string or a URL object (WHATWG URL Standard): the host sends its
    // path and query as they are.  A value that is not an http or https URL is given to the host unchanged, which
    // refuses it
    const toRequestUrl = (input) => {
        const s = String(input);
        let u;
        try {
            u = new URL(s);
        } catch (e) {
            return s;
        }
        return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : s;
    };

    // the path option of http.request() is sent as it is; Node.js refuses the same characters.  It has no fragment, and
    // it never continues the host and the port: a path that does not start with a slash gets one
    const toRequestPath = (input) => {
        const s = String(input || '/');
        if (/[^\u0021-\u00ff]/.test(s)) {
            const e = new TypeError('Request path contains unescaped characters');
            e.code = 'ERR_UNESCAPED_CHARACTERS';
            throw e;
        }
        return (s.startsWith('/') ? '' : '/') + s.replace(/#/g, '%23');
    };

    // the scheme, the host and the port of the options of http.request(): none of them can hold another part of a URL
    const toRequestOrigin = (protocol, host, port, auth) => {
        const refuse = (type, code, msg) => {
            const e = new type(msg);
            e.code = code;
            throw e;
        };
        const origin = [protocol, host, port].map((v) => (v ? String(v) : ''));
        if (!/^https?:$/i.test(origin[0])) {
            refuse(TypeError, 'ERR_INVALID_PROTOCOL', 'Protocol "' + origin[0] + '" not supported');
        }
        if (/[\u0000-\u0020/\\@?#]/.test(origin[1])) {
            refuse(TypeError, 'ERR_INVALID_URL', 'Invalid host in the options of the request');
        }
        if (/[^0-9]/.test(origin[2])) {
            refuse(RangeError, 'ERR_SOCKET_BAD_PORT', 'The port in the options of the request must be a number');
        }
        return origin[0] + '//' + (auth || '') + origin[1] + (origin[2] ? ':' + origin[2] : '');
    };

    // an object whose text ("[object Object]") is not what the program means to send; a form and a stream are bytes only
    // once fetch() has read them
    const isOtherObject = (body) => typeof body === 'function' || (typeof body === 'object' && body !== null
        && !(body instanceof ArrayBuffer) && !ArrayBuffer.isView(body) && !(body instanceof URLSearchParams)
        && !(body instanceof String));

    // encoding: that of a text
    const toBuffer = (body, encoding) => {
        if (body === undefined || body === null) return undefined;
        if (typeof body === 'string') return Buffer.from(body, encoding || 'utf8');
        // with its length: a Buffer without one grows with a resizable ArrayBuffer, also after its size was checked
        if (body instanceof ArrayBuffer) return Buffer.from(body, 0, body.byteLength);
        if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
        if (body instanceof URLSearchParams) return Buffer.from(body.toString(), 'utf8');
        if (isOtherObject(body)) throw bodyTypeError(body);
        return Buffer.from(String(body), 'utf8');
    };

    const normHeaders = (h) => {
        const out = Object.create(null);
        if (!h) return out;
        const add = (k, v) => {
            k = String(k).toLowerCase();
            if (v === undefined) return;
            out[k] = out[k] === undefined ? (Array.isArray(v) ? v.map(String) : String(v))
                : [].concat(out[k], Array.isArray(v) ? v.map(String) : [String(v)]);
        };
        if (h instanceof Headers) {
            h.forEach((v, k) => add(k, v));
        } else if (Array.isArray(h)) {
            for (const [k, v] of h) add(k, v);
        } else {
            for (const k of Object.keys(h)) add(k, h[k]);
        }
        return out;
    };

    // the error names the type of the value and what to use instead, never the value
    const bodyTypeError = (value, what = 'the body of a request') => {
        const type = Object.prototype.toString.call(value).slice(8, -1);
        const instead = value instanceof FormData || value instanceof Blob
            || (value && typeof value[Symbol.asyncIterator] === 'function')
            ? 'send it with fetch()' : 'convert it to text first, for example with JSON.stringify()';
        const e = new TypeError(`${what} cannot be of the type ${type}: ${instead}`);
        e.code = 'ERR_INVALID_ARG_TYPE';
        return e;
    };

    // the classes that the program has: taken here, after the bootstrap has changed the globals and the builtins
    const { Blob, File } = require('buffer');
    // the own properties of a Blob and a File, also if a subclass overrides them
    const getter = (cls, name) => Object.getOwnPropertyDescriptor(cls.prototype, name).get;
    const blobSize = getter(Blob, 'size');
    const blobType = getter(Blob, 'type');
    const fileName = getter(File, 'name');
    const blobBytes = Blob.prototype.arrayBuffer;

    // form data (XMLHttpRequest Standard): names with a text or a File
    class FormData {
        #list = [];
        static #entry(args) {
            const [name, value, filename] = args;
            if (args.length < 2) {
                throw new TypeError('an entry of a form needs a name and a value');
            }
            if (!(value instanceof Blob)) {
                if (args.length > 2) {
                    throw new TypeError('only a Blob or a File in a form can have a file name');
                }
                return [String(name).toWellFormed(), String(value).toWellFormed()];
            }
            // a Blob has no name of its own: the entry's value is a File, which has it
            if (value instanceof File && filename === undefined) {
                return [String(name).toWellFormed(), value];
            }
            return [String(name).toWellFormed(), new File([value], filename === undefined ? 'blob' : String(filename),
                {type: blobType.call(value)})];
        }
        append(...args) { this.#list.push(FormData.#entry(args)); }
        set(...args) {
            const entry = FormData.#entry(args);
            const i = this.#list.findIndex((e) => e[0] === entry[0]);
            if (i < 0) {
                this.#list.push(entry);
            } else {
                this.#list[i] = entry;
                this.#list = this.#list.filter((e, j) => j <= i || e[0] !== entry[0]);
            }
        }
        get(name) { const e = this.#list.find((x) => x[0] === String(name)); return e ? e[1] : null; }
        getAll(name) { return this.#list.filter((x) => x[0] === String(name)).map((x) => x[1]); }
        has(name) { return this.#list.some((x) => x[0] === String(name)); }
        delete(name) { this.#list = this.#list.filter((x) => x[0] !== String(name)); }
        forEach(cb, thisArg) { for (const [k, v] of this) cb.call(thisArg, v, k, this); }
        *entries() { for (const e of this.#list) yield [e[0], e[1]]; }
        *keys() { for (const e of this.#list) yield e[0]; }
        *values() { for (const e of this.#list) yield e[1]; }
        [Symbol.iterator]() { return this.entries(); }
        get [Symbol.toStringTag]() { return 'FormData'; }
        static entriesOf(form) { return form.#list.slice(); }
    }
    const formEntries = FormData.entriesOf;
    delete FormData.entriesOf;

    // the most bytes of a form or of a stream as the body of a request, if the host keeps no account
    const maxReadBody = 64 * 1024 * 1024;

    const codedError = (code, message) => {
        const e = new Error(message);
        e.code = code;
        return e;
    };

    // a part of a body that is a view of the program's own memory loses its bytes if that memory is detached or made
    // smaller before the request is made.  The rest would be a cut body that the server takes for the whole one
    const checkKept = (b, size) => {
        if (b.length !== size) {
            throw codedError('ERR_REQUEST_BODY_CHANGED', 'the request was not sent: the memory of a part of its body '
                + 'was detached or made smaller after the part was given to the request; give the request a copy of its '
                + 'own');
        }
    };

    // the greatest size of a body, as the host gave it last
    let maxBody = 0;
    // the bytes that all open bodies hold, and how many the host has kept room for
    let heldBytes = 0;
    let grantedBytes = 0;
    // the host keeps room in steps of this size, so that it is not asked for each part
    const HeldStep = 1024 * 1024;

    // the objects have no prototype: they are written as they are, whatever the program has changed
    const askAccount = (req) => parseJson(bodyAccount(stringifyJson({__proto__: null, ...req})));

    // the bytes that this file holds for the body of one request.  add() is called with their number before they are
    // kept: a body that is too large is refused while it is collected.  This check is the early one: the code of the
    // program can change what it uses, so the host counts the body that it gets by itself
    const openBody = () => {
        let size = 0;
        return {
            // read: a body that fetch() reads first, which has a limit without the host's account as well
            add(n, read) {
                const total = size + n;
                if (typeof bodyAccount !== 'function') {
                    if (read && total > maxReadBody) {
                        throw codedError('ERR_REQUEST_BODY_TOO_LARGE', 'the body of the request is larger than '
                            + maxReadBody + ' bytes');
                    }
                } else if (total > maxBody || heldBytes + n > grantedBytes) {
                    const r = askAccount({body: total, held: heldBytes + n});
                    if (r.code) {
                        throw codedError(r.code, r.message);
                    }
                    maxBody = r.max;
                    grantedBytes = r.held;
                }
                size = total;
                heldBytes += n;
            },
            release() {
                if (!size) return;
                heldBytes -= size;
                size = 0;
                if (typeof bodyAccount === 'function'
                    && ceil(heldBytes / HeldStep) < ceil(grantedBytes / HeldStep)) {
                    // with no answer in bytes, the host is asked again before the next part
                    grantedBytes = askAccount({held: heldBytes}).held || 0;
                }
            },
        };
    };

    // gives back the body of a request that the program has lost without an end; nobody knows when
    const lostRequests = new FinalizationRegistry((held) => held.release());

    // a form as multipart/form-data, as the Fetch Standard encodes it: {bytes, type}
    const encodeForm = async (form, held) => {
        const boundary = '----formdata-' + require('crypto').randomBytes(16).toString('hex');
        const lines = (v) => v.replace(/\r?\n|\r/g, '\r\n');
        // the characters that would end a name or its line
        const escape = (v) => v.replace(/\n/g, '%0A').replace(/\r/g, '%0D').replace(/"/g, '%22');
        const parts = [];
        let size = 0;
        const add = (part, n) => {
            held.add(n, true);
            size += n;
            parts.push(part);
        };
        for (const [name, value] of formEntries(form)) {
            const head = `--${boundary}\r\nContent-Disposition: form-data; name="${escape(lines(name))}"`;
            let b;
            if (typeof value === 'string') {
                b = Buffer.from(`${head}\r\n\r\n${lines(value)}\r\n`);
                add(b, b.length);
                continue;
            }
            b = Buffer.from(`${head}; filename="${escape(fileName.call(value).toWellFormed())}"\r\n`
                + `Content-Type: ${blobType.call(value) || 'application/octet-stream'}\r\n\r\n`);
            add(b, b.length);
            // the file is copied when the size of the whole form is known
            add(value, blobSize.call(value));
            b = Buffer.from('\r\n');
            add(b, b.length);
        }
        const end = Buffer.from(`--${boundary}--\r\n`);
        add(end, end.length);
        const bytes = Buffer.alloc(size);
        let pos = 0;
        for (const part of parts) {
            bytes.set(Buffer.isBuffer(part) ? part : new Uint8Array(await blobBytes.call(part)), pos);
            pos += Buffer.isBuffer(part) ? part.length : blobSize.call(part);
        }
        return {bytes, type: 'multipart/form-data; boundary=' + boundary};
    };

    // the host makes a request with its whole body: a stream is read to its end first, but not further than the limit,
    // as a stream can be endless.  Leaving the loop closes the stream.  The bytes are copied into blocks as they come:
    // the stream can use its memory again, and many small chunks need no more memory than their bytes
    const readChunks = async (chunks, checkAborted, held, state) => {
        const endBlock = () => { if (state.used) state.blocks.push(state.block.subarray(0, state.used)); };
        let size = 0;
        for await (const chunk of chunks) {
            checkAborted();
            if (typeof chunk !== 'string' && !(chunk instanceof ArrayBuffer) && !ArrayBuffer.isView(chunk)) {
                throw bodyTypeError(chunk, 'a chunk of the body of a request');
            }
            const b = toBuffer(chunk);
            held.add(b.length, true);
            size += b.length;
            if (!state.block || b.length > state.block.length - state.used) {
                endBlock();
                state.block = Buffer.alloc(Math.max(b.length, 65536));
                state.used = 0;
            }
            state.block.set(b, state.used);
            state.used += b.length;
        }
        endBlock();
        return {bytes: Buffer.concat(state.blocks, size)};
    };

    // the chunks of a web stream; the caller keeps the reader, as only the reader can close a stream that is being read
    const readerChunks = async function* (reader) {
        try {
            for (;;) {
                const {done, value} = await reader.read();
                if (done) return;
                yield value;
            }
        } finally {
            reader.cancel().catch(() => {});
        }
    };

    // an abort ends the reading at once, also while the stream has no data, and closes the stream
    const readStream = async (body, signal, checkAborted, held) => {
        // as in Node.js: what was read already would be missing in the request
        if (stream.isDisturbed(body) || body.locked) {
            throw new TypeError('the stream given as the body of a request was already read or closed: give a new stream '
                + 'for each request');
        }
        const reader = typeof body.getReader === 'function' ? body.getReader() : undefined;
        const state = {blocks: [], block: undefined, used: 0};
        const read = () => readChunks(reader ? readerChunks(reader) : body, checkAborted, held, state);
        if (!signal || typeof signal.addEventListener !== 'function') {
            return read();
        }
        let onAbort;
        const aborted = new Promise((resolve, reject) => {
            onAbort = () => {
                try {
                    checkAborted();
                } catch (e) {
                    reject(e);
                }
                // the reading can wait for its next chunk for long, and ends with it: its bytes go now
                state.blocks = [];
                state.block = undefined;
                state.used = 0;
                held.release();
                // a generator is closed with its next chunk
                if (reader) {
                    reader.cancel().catch(() => {});
                } else if (typeof body.destroy === 'function') {
                    body.destroy();
                }
            };
        });
        // before the reading starts, as the code of the stream itself can abort the request
        signal.addEventListener('abort', onAbort, {once: true});
        try {
            return await Promise.race([aborted, read()]);
        } finally {
            signal.removeEventListener('abort', onAbort);
        }
    };

    // returns a promise of the bytes of a body that has to be read first and of the content type that it implies, or
    // undefined for any other body
    const readBody = (body, signal, checkAborted, held) => {
        if (body instanceof FormData) {
            return encodeForm(body, held);
        }
        if (body instanceof Blob) {
            return (async () => {
                held.add(blobSize.call(body), true);
                return {bytes: Buffer.from(await blobBytes.call(body)), type: blobType.call(body) || undefined};
            })();
        }
        if (body && typeof body === 'object' && typeof body[Symbol.asyncIterator] === 'function') {
            return readStream(body, signal, checkAborted, held);
        }
        return undefined;
    };

    // a header's name and value by the rules of fetch() in Node.js.  An error never shows the value, which can be a
    // login, nor a name that is none, as it can be a value in the wrong place
    const headerText = (v, what) => {
        if (typeof v === 'symbol') {
            throw new TypeError(what + ' cannot be a symbol');
        }
        return String(v);
    };
    const headerName = (v) => {
        const name = headerText(v, 'the name of a header');
        if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) {
            throw new TypeError('the name of a header is empty or has a character that is not allowed there');
        }
        return name.toLowerCase();
    };
    const headerValue = (name, v) => {
        const value = headerText(v, 'the value of the header ' + name).replace(/^[\t\n\r ]+|[\t\n\r ]+$/g, '');
        if (/[^\u0001-\u0009\u000b\u000c\u000e-\u00ff]/.test(value)) {
            throw new TypeError('the value of the header ' + name + ' has a character that is not allowed there');
        }
        return value;
    };
    // the pairs of what fetch() takes as headers: an iterator can be read once only, and no more of a pair is read than
    // shows that it is none
    const headerPairs = function*(init) {
        if (typeof init !== 'object' && typeof init !== 'function') {
            throw new TypeError('headers must be an object or a list of pairs of a name and a value');
        }
        const iterator = init[Symbol.iterator];
        if (iterator === undefined || iterator === null) {
            for (const k of Reflect.ownKeys(init)) {
                if (Object.getOwnPropertyDescriptor(init, k)?.enumerable) yield [k, init[k]];
            }
            return;
        }
        for (const item of {[Symbol.iterator]: () => iterator.call(init)}) {
            const pair = [];
            if (item !== null && typeof item === 'object' && typeof item[Symbol.iterator] === 'function') {
                for (const v of item) {
                    if (pair.push(v) > 2) break;
                }
            }
            if (pair.length !== 2) {
                throw new TypeError('each header in a list must be a pair of a name and a value');
            }
            yield pair;
        }
    };

    // the headers of an answer as the host gives them
    let answerHeaders;

    class Headers {
        #m = new Map();
        static {
            answerHeaders = (h) => {
                const rv = new Headers();
                const n = normHeaders(h);
                for (const k of Object.keys(n)) rv.#m.set(k, [].concat(n[k]).join(', '));
                return rv;
            };
        }
        constructor(init) {
            if (!init) return;
            if (typeof init === 'object' && #m in init) {
                this.#m = new Map(init.#m);
                return;
            }
            for (const [k, v] of headerPairs(init)) this.append(k, v);
        }
        get(k) { const v = this.#m.get(String(k).toLowerCase()); return v === undefined ? null : v; }
        set(k, v) { k = headerName(k); this.#m.set(k, headerValue(k, v)); }
        has(k) { return this.#m.has(String(k).toLowerCase()); }
        append(k, v) {
            k = headerName(k);
            v = headerValue(k, v);
            this.#m.set(k, this.#m.has(k) ? this.#m.get(k) + ', ' + v : v);
        }
        delete(k) { this.#m.delete(String(k).toLowerCase()); }
        forEach(cb, thisArg) { for (const [k, v] of this.#m) cb.call(thisArg, v, k, this); }
        *entries() { yield* this.#m.entries(); }
        *keys() { yield* this.#m.keys(); }
        *values() { yield* this.#m.values(); }
        [Symbol.iterator]() { return this.entries(); }
    }

    class Response {
        #body;
        constructor(body, init = {}) {
            // no body of a request: any other object is its text, as in Node.js
            this.#body = toBuffer(isOtherObject(body) ? String(body) : body) || Buffer.alloc(0);
            this.status = init.status === undefined ? 200 : init.status;
            this.statusText = init.statusText || '';
            this.headers = init.headers instanceof Headers ? init.headers : new Headers(init.headers);
            this.url = init.url || '';
            this.redirected = !!init.redirected;
            this.type = 'basic';
            this.bodyUsed = false;
        }
        get ok() { return this.status >= 200 && this.status < 300; }
        get body() {
            const bytes = this.#body;
            const { ReadableStream } = require('stream/web');
            // a Buffer, so that the text of a chunk is the text of the answer, with memory of its own
            const chunk = Buffer.from(new Uint8Array(bytes).buffer);
            return new ReadableStream({ start(c) { if (chunk.length) c.enqueue(chunk); c.close(); } });
        }
        async arrayBuffer() {
            this.bodyUsed = true;
            const b = this.#body;
            return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
        }
        async text() { this.bodyUsed = true; return this.#body.toString('utf8'); }
        async json() { return JSON.parse(await this.text()); }
        async bytes() { this.bodyUsed = true; return new Uint8Array(this.#body); }
        async blob() {
            this.bodyUsed = true;
            return new Blob([this.#body], {type: this.headers.get('content-type') || ''});
        }
        clone() {
            return new Response(Buffer.from(this.#body), {status: this.status, statusText: this.statusText,
                headers: new Headers(this.headers), url: this.url, redirected: this.redirected});
        }
    }

    class Request {
        // {body, b, size}: a body that is memory of the program, and its bytes when the request object was made
        #part;
        constructor(input, init = {}) {
            const base = input instanceof Request ? input : null;
            this.url = base ? base.url : toRequestUrl(input);
            this.method = (init.method || (base && base.method) || 'GET').toUpperCase();
            this.headers = new Headers(init.headers || (base && base.headers));
            this.body = init.body !== undefined ? init.body : (base ? base.body : undefined);
            if (base && base.#part && this.body === base.#part.body) {
                this.#part = base.#part;
            } else if (this.body instanceof ArrayBuffer || ArrayBuffer.isView(this.body)) {
                const b = toBuffer(this.body);
                this.#part = {body: this.body, b, size: b.length};
            }
            this.signal = init.signal || (base && base.signal);
            this.redirect = init.redirect || (base && base.redirect) || 'follow';
        }
        static bytesOf(req) {
            const part = req.#part;
            if (!part || req.body !== part.body) return toBuffer(req.body);
            checkKept(part.b, part.size);
            return part.b;
        }
    }
    const requestBytes = Request.bytesOf;
    delete Request.bytesOf;

    // the redirects that the program's code gets as answers, by the address that they lead to: the request for it is a
    // step of the redirect, whichever library makes it, and the bridge applies its rule for redirects to it
    const steps = new Map();
    const MaxSteps = 1000;
    // libraries read a location with URL or with url.parse(), which differ (a tab, a space or a port that is no number)
    const parseUrl = (url) => {
        const u = new Url();
        u.parse(url, false, true);
        return u;
    };
    const stepKey = (u) => {
        let path = u.pathname;
        try { path = decodeURIComponent(path); } catch (e) { /* no text: as it is */ }
        return u.origin + path;
    };
    // step: what the bridge returned with the redirect: left (another origin was reached before), wrote (the method, if
    // the request writes), first (what the first server got) and status
    const noteStep = (step, from, location) => {
        let origin;
        // no library can follow a redirect of an address that is no URL for it
        try { origin = new URL(from).origin; } catch (e) { return; }
        const targets = new Map();
        const read = [(text) => new URL(text, from), (text) => new URL(parseUrl(from).resolveObject(text).format())];
        // got reads the header as UTF-8
        for (const text of [location, Buffer.from(location, 'latin1').toString()]) {
            for (const parse of read) {
                let u;
                try { u = parse(text); } catch (e) { continue; }
                targets.set(stepKey(u), u);
            }
        }
        for (const [key, u] of targets) {
            const old = steps.get(key);
            // nothing is refused to a request that does not write at the same origin
            if (!old && !step.left && !step.wrote && u.origin === origin) continue;
            steps.delete(key);
            steps.set(key, {
                from: [...new Set([...(old ? old.from : []), origin])],
                left: step.left || !!old && old.left,
                wrote: step.wrote || (old ? old.wrote : undefined),
                first: step.first || (old ? old.first : undefined),
                status: step.status,
                stays: u.origin !== origin || step.left || !!old && old.stays,
                count: (old ? old.count : 0) + 1,
            });
            if (steps.size > MaxSteps) steps.delete(steps.keys().next().value);
        }
    };
    const takeStep = (url) => {
        let key;
        try { key = stepKey(new URL(url)); } catch (e) { return undefined; }
        const step = steps.get(key);
        if (!step) return undefined;
        const {from, left, wrote, first, status} = step;
        // the redirects that led here are followed: what they repeat counts no longer, and an address at the same
        // origin is the program's own again
        if (step.count && !--step.count) {
            if (step.stays) step.wrote = undefined;
            else steps.delete(key);
        }
        return {from, left, wrote, first, status};
    };

    // b: the bytes of the body, which the caller has counted
    const doRequest = (method, url, headers, b, timeout_ms, redirect) => {
        const r = hostRequest({
            __proto__: null,
            method,
            url,
            headers: normHeaders(headers),
            body_b64: b && !boot.bodyBytes ? b.toString('base64') : undefined,
            timeout_ms,
            redirect,
            step: takeStep(url),
        }, boot.bodyBytes ? b : undefined);
        if (r.step) noteStep(r.step, url, [].concat(r.headers.location).join(', '));
        return {
            status: r.status,
            statusText: r.status_text || '',
            headers: r.headers || {},
            body: r.body_b64 ? Buffer.from(r.body_b64, 'base64') : Buffer.alloc(0),
            url: r.url || url,
        };
    };

    const fetchShim = async (input, init = {}) => {
        const req = new Request(input, init);
        const checkAborted = () => {
            if (req.signal && req.signal.aborted) {
                // the reason tells a time limit from any other abort
                if (req.signal.reason !== undefined) {
                    throw req.signal.reason;
                }
                const e = new Error('The operation was aborted');
                e.name = 'AbortError';
                throw e;
            }
        };
        checkAborted();
        const held = openBody();
        let r;
        // whatever ends the reading or the request, the body is given back
        try {
            const reading = readBody(req.body, req.signal, checkAborted, held);
            let bytes;
            // any other body is sent at once, before fetch() returns
            if (reading) {
                const read = await reading;
                checkAborted();
                bytes = read.bytes;
                if (read.type && !req.headers.has('content-type')) {
                    req.headers.set('content-type', read.type);
                }
            } else {
                bytes = requestBytes(req);
                if (bytes) held.add(bytes.length);
            }
            r = doRequest(req.method, req.url, req.headers, bytes, undefined, req.redirect);
        } finally {
            held.release();
        }
        return new Response(r.body, {status: r.status, statusText: r.statusText, headers: answerHeaders(r.headers),
            url: r.url, redirected: r.url !== req.url});
    };

    // http and https: request() and get() with a ClientRequest and an IncomingMessage, enough for axios's node
    // adapter, follow-redirects and the SDKs that use them; a request is sent when it ends
    class IncomingMessage extends stream.Readable {
        constructor(r) {
            super({read() {}});
            this.statusCode = r.status;
            this.statusMessage = r.statusText;
            this.headers = Object.create(null);
            this.rawHeaders = [];
            for (const k of Object.keys(r.headers)) {
                const v = r.headers[k];
                this.headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
                for (const one of [].concat(v)) this.rawHeaders.push(k, String(one));
            }
            this.httpVersion = '1.1';
            this.url = '';
            this.complete = true;
            this.responseUrl = r.url;
            if (r.body.length) this.push(r.body);
            this.push(null);
        }
        setTimeout() { return this; }
    }

    class ClientRequest extends stream.Writable {
        #chunks = [];
        #held = openBody();
        #headers = Object.create(null);
        #timeout;
        // no part is taken any more: the request was ended by abort(), by destroy() or by an error
        #closed = false;
        #ended = false;
        // the event loop has run since the request was made: a request of Node.js has its socket then
        #started = false;
        constructor(url, options, cb) {
            super({write: (chunk, enc, done) => { this.#keep(toBuffer(chunk, enc)); done(); }});
            lostRequests.register(this, this.#held);
            this.url = url;
            this.method = (options.method || 'GET').toUpperCase();
            const h = options.headers || {};
            for (const k of Object.keys(h)) this.#headers[k.toLowerCase()] = h[k];
            if (options.timeout) this.#timeout = options.timeout;
            this.path = new URL(url).pathname;
            this.host = new URL(url).hostname;
            this.reusedSocket = false;
            this.socket = null;
            this.aborted = false;
            setImmediate(() => { this.#started = true; }).unref();
            if (cb) this.once('response', cb);
        }
        setHeader(k, v) { this.#headers[String(k).toLowerCase()] = v; return this; }
        getHeader(k) { return this.#headers[String(k).toLowerCase()]; }
        getHeaders() { return {...this.#headers}; }
        getHeaderNames() { return Object.keys(this.#headers); }
        hasHeader(k) { return String(k).toLowerCase() in this.#headers; }
        removeHeader(k) { delete this.#headers[String(k).toLowerCase()]; }
        // write() and end() drive the request with setImmediate(): a callback of the event loop, after which Node runs
        // the ticks of the streams that the request and its response use (code that the host calls directly, with no
        // callback of the loop, does not run them)
        write(chunk, enc, cb) {
            if (typeof enc === 'function') { cb = enc; enc = undefined; }
            if (this.#closed || this.#ended) {
                return this.#refuse(cb);
            }
            if (chunk !== undefined && chunk !== null && !this.#keep(toBuffer(chunk, enc), cb)) {
                return false;
            }
            if (cb) setImmediate(cb);
            return true;
        }
        end(chunk, enc, cb) {
            if (typeof chunk === 'function') {
                cb = chunk;
                chunk = undefined;
            } else if (typeof enc === 'function') {
                cb = enc;
                enc = undefined;
            }
            const has_chunk = chunk !== undefined && chunk !== null;
            if (this.#closed) return this;
            if (this.#ended) {
                if (has_chunk) {
                    this.#refuse(cb);
                } else if (cb) {
                    setImmediate(cb);
                }
                return this;
            }
            if (has_chunk && !this.#keep(toBuffer(chunk, enc), cb)) return this;
            this.#ended = true;
            setImmediate(() => {
                if (this.#closed) return;
                this.emit('finish');
                if (cb) cb();
                this.#send();
            });
            return this;
        }
        // keeps a part of the body; a body that is refused ends the request, and its parts go at once
        #keep(b, cb) {
            try {
                this.#held.add(b.length);
            } catch (e) {
                this.#close();
                setImmediate(() => {
                    if (cb) cb(e);
                    this.emit('error', e);
                });
                return false;
            }
            this.#chunks.push({b, size: b.length});
            return true;
        }
        // a part that comes after the end is an error, and one after abort() or destroy() is for its callback only, as
        // in Node.js
        #refuse(cb) {
            const e = this.#closed ? codedError('ERR_STREAM_DESTROYED', 'Cannot call write after a stream was destroyed')
                : codedError('ERR_STREAM_WRITE_AFTER_END', 'write after end');
            const emit = !this.#closed;
            setImmediate(() => {
                if (cb) cb(e);
                if (emit) this.emit('error', e);
            });
            return false;
        }
        #close() {
            this.#closed = true;
            this.#chunks = [];
            this.#held.release();
        }
        // destroy(), also by abort(): nothing is sent any more.  As in Node.js, the end of a request that has no answer yet
        // is an error, except by an abort() before the request had a socket
        _destroy(err, cb) {
            const unanswered = !this.#closed && !this.res && (!this.aborted || this.#started);
            this.#close();
            cb(err || (unanswered ? codedError('ECONNRESET', 'socket hang up') : null));
        }
        setTimeout(ms, cb) { this.#timeout = ms; if (cb) this.once('timeout', cb); return this; }
        setNoDelay() {}
        setSocketKeepAlive() {}
        flushHeaders() {}
        abort() {
            if (this.aborted) return;
            this.aborted = true;
            // the event comes after the running code, as in Node.js, so that a listener can still be added, and before
            // the events of destroy(), which come with later ticks.  The immediate only makes the event loop run, also
            // when nothing else is left for it (see write())
            realProcess.nextTick(() => { this.emit('abort'); });
            setImmediate(() => {});
            this.destroy();
        }
        // a redirect is an answer, as in Node.js: the library that made the request follows it by its own rules
        #send() {
            if (this.#closed) return;
            let r, error;
            try {
                let body;
                if (this.#chunks.length) {
                    // the parts go as soon as they are joined
                    const chunks = this.#chunks;
                    this.#chunks = [];
                    for (const c of chunks) checkKept(c.b, c.size);
                    body = Buffer.concat(chunks.map((c) => c.b));
                    chunks.length = 0;
                }
                r = doRequest(this.method, this.url, this.#headers, body, this.#timeout, 'manual');
            } catch (e) {
                error = e;
            } finally {
                this.#held.release();
            }
            if (error) {
                this.#close();
                this.emit('error', error);
                return;
            }
            this.res = new IncomingMessage(r);
            // follow-redirects reads the request of a redirect
            this.res.req = this;
            this.emit('response', this.res);
        }
    }

    class Agent extends EventEmitter {
        constructor(options = {}) { super(); this.options = {...options}; this.maxSockets = Infinity; }
        destroy() {}
    }

    const makeHttp = (protocol) => {
        const toUrl = (input, options) => {
            let o = input || {};
            let auth;
            if (typeof input === 'string' || input instanceof URL) {
                const given = Object.entries(options || {}).filter(([k, v]) => v !== undefined
                    && ['protocol', 'hostname', 'host', 'port', 'path'].includes(k));
                if (!given.length) {
                    return {url: toRequestUrl(input), options: options || {}};
                }
                // the options replace the parts of the URL
                const u = new URL(String(input));
                o = {protocol: u.protocol, hostname: u.hostname, port: u.port, path: u.pathname + u.search,
                    ...Object.fromEntries(given)};
                if (u.username || u.password) {
                    auth = u.username + (u.password ? ':' + u.password : '') + '@';
                }
            }
            return {url: toRequestOrigin(o.protocol || protocol, o.hostname || o.host || 'localhost', o.port, auth)
                + toRequestPath(o.path), options: o};
        };
        const request = (input, options, cb) => {
            if (typeof options === 'function') { cb = options; options = undefined; }
            const {url, options: o} = toUrl(input, options);
            return new ClientRequest(url, {...o, ...(options || {})}, cb);
        };
        const get = (input, options, cb) => { const r = request(input, options, cb); r.end(); return r; };
        const globalAgent = new Agent();
        return Object.freeze({request, get, Agent, globalAgent, ClientRequest, IncomingMessage,
            STATUS_CODES: Object.freeze({...require('_http_server').STATUS_CODES}),
            METHODS: Object.freeze(['DELETE', 'GET', 'HEAD', 'OPTIONS', 'PATCH', 'POST', 'PUT']),
            validateHeaderName: () => {}, validateHeaderValue: () => {}});
    };
    // process: the minimal process that is also the global
    shims['process'] = minimalProcess;
    // async_hooks: without the functions that give the native objects of Node.js.  In Node.js 22 a program can still
    // get them, as an AsyncLocalStorage is made of hooks there and gets each new object in a method of its own: what
    // they could do is closed by the methods of their types
    {
        const { createHook, executionAsyncResource, ...others } = require('async_hooks');
        shims['async_hooks'] = Object.freeze(others);
    }
    // tty: no terminal; os: neutral values, no information about the host
    shims['tty'] = Object.freeze({isatty: () => false, ReadStream: class {}, WriteStream: class {}});
    shims['os'] = Object.freeze({EOL: '\n', platform: () => realProcess.platform, type: () => 'Linux',
        arch: () => realProcess.arch, release: () => '', version: () => '', hostname: () => 'localhost',
        homedir: () => '/', tmpdir: () => '/tmp', endianness: () => 'LE', cpus: () => [], totalmem: () => 0,
        freemem: () => 0, uptime: () => 0, loadavg: () => [0, 0, 0], networkInterfaces: () => ({}),
        userInfo: () => ({username: '', uid: -1, gid: -1, shell: null, homedir: '/'}),
        constants: Object.freeze({signals: Object.freeze({}), errno: Object.freeze({})}), availableParallelism: () => 1,
        machine: () => realProcess.arch, devNull: '/dev/null'});
    // http2: its constants (data only) for code that loads it, but no connection: requests use http/https or fetch
    shims['http2'] = Object.freeze({constants: Object.freeze({...require('http2').constants}),
        connect: () => { throw denied('http2'); }, createSecureServer: () => { throw denied('http2'); },
        createServer: () => { throw denied('http2'); }});
    shims['http'] = makeHttp('http:');
    shims['https'] = makeHttp('https:');

    globalThis.fetch = fetchShim;
    globalThis.Headers = Headers;
    globalThis.Request = Request;
    globalThis.Response = Response;
    globalThis.FormData = FormData;

    // ---- the main script ----
    // the main source runs as a global script, as the main source of an unrestricted program does (its top-level
    // declarations are globals), with the loader's own require() as the global require(): it refuses what the loader
    // refuses, and once the program is sealed it gives only what is loaded already
    const runMain = () => {
        globalThis.require = makeRequire(dirname(mainFilename));
        vm.runInThisContext(mainSource, {filename: mainFilename});
    };

    return {
        // runs the main script during the load phase, with process replaced
        load() {
            Object.defineProperty(globalThis, 'process', {value: minimalProcess, writable: false,
                configurable: false, enumerable: false});
            runMain();
        },
        // ends the load phase: the load-phase builtins are revoked and no file is loaded any more
        seal() {
            if (!sealed) {
                sealed = true;
                // what the program holds from its load is counted when a call asks for room
                grantedBytes = 0;
                closeFiles();
                endLoading();
            }
        },
        isSealed() {
            return sealed;
        },
    };
})();

// the host seals the program before the first call for a caller (QoreV8Program::seal())
// the object has a fixed definition
Reflect.defineProperty(globalThis, Symbol.for('qore.restricted.control'), {
    value: Object.freeze({
        __proto__: null,
        seal: () => _qoreR.seal(),
        isSealed: () => _qoreR.isSealed(),
    }),
});
_qoreR.load();
