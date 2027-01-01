# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT

# The cases of the conversion-limit-<n>.qtest tests: each runs one part of them, so that each takes a short time, and
# together they run every case (see addPartCase())

%requires v8
%requires json
%requires QUnit

#! The data that a restricted program returns to Qore is limited by its size in Qore
/** The calls run in child processes with a limit of memory, so that a case without the limit fails and does not use the
    memory of the machine.

    Each conversion-limit-<n>.qtest test runs the cases of one part.  The two cases whose source runs until it is
    stopped ("event-value", without and with the process server) are in different parts: one that fails takes minutes.
*/
class ConversionLimitTest inherits QUnit::Test {
    public {
        #! values, errors and an event over the limit of 256 MiB; see conversion-limit-catalogue.js
        const Refused = (
            "string-list", "string-hash", "record-list", "matrix", "nested-list", "nested-hash", "keys",
            "empty-objects", "numbers", "dates", "functions", "holes", "holes-list", "typed-array",
            "typed-arrays", "string-object", "getter", "sync",
            "error-message", "error-data", "error-stack", "error-string", "error-to-string",
            "error-sync", "event-value",
        );

        #! other events, polls and records over the same limit
        const RefusedParts = (
            "event-queue", "event-checkpoint", "poll-value", "poll-queue", "poll-position",
            "search-large", "create-large", "upsert-large",
        );

        #! values that are refused before V8 writes them out or lists the names of their properties
        const Unbuilt = (
            "unbuilt-string", "unbuilt-string-object", "unbuilt-string-object-names", "unbuilt-prototype",
            "unbuilt-proxy", "unbuilt-list-prototype", "unbuilt-list-proxy", "unbuilt-chain", "unbuilt-holes",
            "unbuilt-error-string", "unbuilt-error-message", "unbuilt-error-stack", "unbuilt-event",
        );

        #! calls that are made while the process server runs
        const WithServer = ("string-list", "error-data", "event-value", "poll-value", "search-large",
            "unbuilt-string", "unbuilt-string-object", "unbuilt-error-string", "unbuilt-event");

        #! data below the limit: the size of the data in Qore in bytes
        const Allowed = {
            # a file of 64 MiB in base64
            "ok-file": 89 * 1000 * 1000,
            "ok-list": 240 * 1024 * 1024,
            "ok-records": 130 * 1000 * 1000,
            "ok-map": 400,
            "ok-buffer": 400,
            "search-small": 190 * 1024 * 1024,
            "create-small": 80 * 1024 * 1024,
            "upsert-small": 80 * 1024 * 1024,
        };

        #! data below the default limit, which is refused with a smaller one
        const TenantLimited = ("ok-list", "event-checkpoint-below", "poll-position-below");

        #! the objects of a chain of prototypes whose names are listed for one value
        const MaxNameObjects = 10000;

        #! the greatest limit that can be set
        const MaxLimit = 9223372036854775807;

        #! the memory in MiB that a refused call can use: the limit, one copy of a large part, and the program
        const MaxMemory = 700;

        #! the memory in MiB that the call of an Unbuilt value can use: that of the program without the value
        const MaxUnbuiltMemory = 100;

        #! the limit of a child's data memory in KiB, which only ends a child whose data is not limited by the module
        /** A child needs 2872 to 2922 MiB before a call reaches the tenant's limit of 256 MiB (measured on x86_64 with
            Node.js 24.12): most of that is address space that V8 reserves for code, 512 MiB for each of the three
            programs, which counts here although it is not used.  1 GiB more keeps a call from failing for this limit
            first, with another error than that of the module.
        */
        const ChildMemory = 4000000;

        #! the limit of the processor time of a child in seconds, which only ends a child whose code is not stopped
        /** The child that needs the most, "event-value" with the process server, used 27 s in ir, 37 s in ast, 48 s in
            tiered and 86 s in jit, together with that server (measured on x86_64 with Node.js 24.12, a debug build of
            Qore and a busy machine).  The limit is five times the largest value, so that a slower machine does not
            reach it.  The threads of a process count together; waiting does not count.
        */
        const ChildCpuTime = 450;

        const Src = "
globalThis.list = (n, v) => new Array(n).fill(v);
globalThis.text = (n) => 'x'.repeat(n);
globalThis.call = (f, ...args) => { try { f(...args); return 'called'; } catch (err) { return String(err); } };
globalThis.callText = (f, n, size) => call(f, ...list(n, text(size)));
globalThis.object = (n) => ({toString() { return text(n); }});
globalThis.fail = (n) => { throw new Error(text(n)); };
globalThis.codes = () => ({'f': () => 1, 'l': [1, () => 1], 'n': {'g': class {}}});
globalThis.sparse = (n) => { const l = []; l[n] = 1; return {l}; };
globalThis.bigint = (n) => 1n << BigInt(n);
globalThis.named = (n) => ({[text(n)]: 1});
globalThis.wide = (n) => '\u4e2d'.repeat(n);
globalThis.stringObject = (n) => new String(text(n));
globalThis.bytes = (n) => new Uint8Array(n);
globalThis.derived = (v) => Object.create(v);
globalThis.proxy = (v) => new Proxy(v, {});
globalThis.trapped = (v, f) => new Proxy(v, Object.fromEntries(['get', 'getOwnPropertyDescriptor', 'getPrototypeOf',
    'has', 'ownKeys'].map((name) => [name, (...args) => { f(name); return Reflect[name](...args); }])));
globalThis.endHoles = (n) => { const l = [1]; l.length = n; return {l}; };
globalThis.namedList = (n) => { const l = [1]; l[text(n)] = 1; return {l}; };
globalThis.derivedList = (n) => Object.create(new Array(n).fill(1));
globalThis.proxiedList = (n) => new Proxy(new Array(n).fill(1), {});
globalThis.chain = (n) => { let o = Object.create(null); while (--n) { o = Object.create(o); } return o; };
globalThis.proxies = (n) => { let o = Object.create(null); while (n--) { o = new Proxy(o, {}); } return o; };
globalThis.classes = (n) => { let c = class { constructor() { this.a = 1; } }; while (--n) { c = class extends c {}; }
    return new c(); };
// a Proxy with a trap for its names
globalThis.ownKeys = (o, f) => new Proxy(o, {ownKeys(target) { return f(target) ?? Reflect.ownKeys(target); },
    getOwnPropertyDescriptor: () => ({'value': 1, 'enumerable': true, 'configurable': true}), get: () => 1});
globalThis.manyNames = (n) => ownKeys({}, () => Array.from({'length': n}, (v, i) => 'k' + i));
globalThis.readNames = (n, f) => new Proxy({}, {ownKeys: () => Array.from({'length': n}, (v, i) => 'k' + i),
    getOwnPropertyDescriptor() { f(); return {'value': 1, 'enumerable': true, 'configurable': true}; }});
globalThis.newNames = () => { let n = 0; return ownKeys({}, () => ['k' + n++]); };
globalThis.growing = () => { const next = () => ownKeys(Object.create(null),
    (target) => { Object.setPrototypeOf(target, next()); }); return next(); };
globalThis.lateCycle = () => { const p = ownKeys(Object.create(null),
    (target) => { Object.setPrototypeOf(target, Object.create(p)); }); return p; };
globalThis.failing = () => ownKeys({}, () => { throw new Error('the trap'); });
globalThis.stopping = (n, f) => { let o = null;
    while (n--) { o = ownKeys(Object.create(o), () => { f(); }); } return o; };
globalThis.trapChain = (n) => { let top; const p = new Proxy({}, {getPrototypeOf: () => top}); top = p;
    while (n--) { top = Object.create(top); } return p; };
const hidden = (o, k) => Object.defineProperty(o, k, {'value': 1, 'enumerable': false, 'configurable': true});
class A { constructor() { this.z = 1; this.a = 2; } m() {} get g() { return 1; } }
class B extends A { constructor() { super(); this.b = 3; } }
function Old() { this.own = 1; }
Old.prototype.shared = 1;
Old.prototype.own = 2;
const objects = {
    'record': () => ({'b': 1, 'a': 2, '2': 1, '1': 2}), 'class': () => new B(), 'function': () => new Old(),
    'names twice': () => Object.setPrototypeOf({'a': 1, '0': 1}, {'b': 2, 'a': 3, '0': 2, '5': 1}),
    'hidden name': () => hidden(Object.create({'h': 1, 'i': 1}), 'h'),
    'symbol': () => ({[Symbol('s')]: 1, 't': 2}), 'array': () => Object.create([1, 2]),
    'bytes': () => Object.setPrototypeOf({'k': 1}, new Uint8Array([7, 8])),
};
const wraps = {
    'object': (o) => o, 'Proxy': (o) => new Proxy(o, {}), 'Proxy of a Proxy': (o) => new Proxy(new Proxy(o, {}), {}),
    'Proxy as prototype': (o) => Object.create(new Proxy(o, {})),
    'Proxy below names': (o) => Object.setPrototypeOf({'top': 1, 'a': 1, '0': 1}, new Proxy(o, {})),
    'hidden above a Proxy': (o) => hidden(Object.create(new Proxy(o, {})), 'a'),
};
globalThis.objectNames = () => Object.keys(objects).join();
globalThis.wrapNames = () => Object.keys(wraps).join();
globalThis.honest = (object, wrap) => wraps[wrap](objects[object]());
globalThis.forIn = (object, wrap) => { const l = []; for (const k in honest(object, wrap)) { l.push(k); }
    return l.join(); };
globalThis.cycle = () => { const o = {}; const p = new Proxy(o, {}); Object.setPrototypeOf(o, p); return p; };
globalThis.revoked = () => { const r = Proxy.revocable({}, {}); r.revoke(); return {'a': 1, 'p': r}; };
globalThis.scriptName = (n) => new Function('throw 1;\\n//# sourceURL=' + text(n))();
globalThis.types = () => ({'s': 'ab', 'i': 1, 'f': 1.5, 'b': true, 'n': null, 'd': new Date(0), 'l': [1, 'c'],
    'h': {}});
";
    }

    private {
        #! the part of the cases that this test runs (see addPartCase())
        int part;
    }

    #! @param part the part of the cases to run, from 1 to 3
    constructor(int part) : QUnit::Test(sprintf("ConversionLimit, part %d", part), "1.0", \ARGV) {
        self.part = part;
        # the calls in this process, the values that are refused before they are built, and the process server
        addPartCase(1, "only a restricted program has a limit", \programTest());
        addPartCase(1, "the limit is that of one conversion", \boundaryTest());
        addPartCase(1, "the greatest limit", \greatestTest());
        addPartCase(1, "the arguments of a call count together", \argumentsTest());
        addPartCase(1, "a string, a key and an exception count", \stringTest());
        foreach hash<auto> i in (getUnbuilt().pairIterator()) {
            addPartCase(1, "refused before it is built: " + i.key, \unbuiltTest(), (i.key, i.value));
        }
        addPartCase(1, "the check runs no code of the program", \trapTest());
        foreach hash<auto> i in (getExact().pairIterator()) {
            addPartCase(1, "exactly the limit is converted: " + i.key, \exactTest(), (i.key, i.value));
        }
        addPartCase(1, "objects whose names cannot be listed", \namesTest());
        addPartCase(1, "the names are those that V8 lists", \honestTest());
        addPartCase(1, "the objects whose names are listed are counted", \chainTest());
        addPartCase(1, "the names are listed once for each object", \ownKeysTest());
        addPartCase(1, "the end of the program ends the listing", \stopTest());
        addPartCase(1, "a list of JavaScript objects is converted together", \listTest());
        addPartCase(1, "the size of data", \sizeTest());
        foreach string name in (Unbuilt) {
            addPartCase(1, "over the limit: " + name, \refusedTest(), (name, MaxUnbuiltMemory));
        }
        addPartCase(1, "a Proxy that gives its own prototype", \boundedTest(), "unbuilt-trap-chain");
        foreach string name in (WithServer) {
            addPartCase(1, "over the limit with the process server: " + name, \serverTest(), name);
        }
        # the values and the errors over the limit
        foreach string name in (Refused) {
            addPartCase(2, "over the limit: " + name, \refusedTest(), name);
        }
        # events, polls and records over the limit, data below it, and the tenants' own limit
        foreach string name in (RefusedParts) {
            addPartCase(3, "over the limit: " + name, \refusedTest(), name);
        }
        foreach hash<auto> i in (Allowed.pairIterator()) {
            addPartCase(3, "below the limit: " + i.key, \allowedTest(), (i.key, i.value));
        }
        foreach string name in (TenantLimited) {
            addPartCase(3, "the tenants' own limit: " + name, \tenantLimitTest(), name);
        }
        addPartCase(3, "events that are polled do not count any more", \eventsTest());
        addPartCase(3, "the message of an error below the limit", \errorTest());
        addPartCase(2, "the cause of an error is not converted", \causeTest());
        set_return_value(main());
    }

    #! adds a case if it is in the part that this test runs: each case is in one part, and each part is a test
    private addPartCase(int case_part, string name, code call, *softlist<auto> args) {
        if (case_part == part) {
            addTestCase(name, call, args);
        }
    }

    private JavaScriptProgram getProgram(*int limit) {
        JavaScriptProgram p(Src, "conversion-limit.js", {"restricted": True, "roots": (get_script_dir(),)});
        if (exists limit) {
            p.setConversionLimit(limit);
        }
        return p;
    }

    #! checks that a program is refused as one over its heap cap is
    private checkRefused(JavaScriptProgram p, string label) {
        assertTrue(p.isTerminated(), label);
        assertTrue(p.isOverHeap(), label);
        assertGt(p.getConversionLimit(), p.getOverHeapSize(), label);
        assertThrows("JAVASCRIPT-PROGRAM-ERROR", \p.getGlobal(), NOTHING, label);
    }

    programTest() {
        JavaScriptProgram p(Src, "conversion-limit.js");
        assertEq(0, p.getConversionLimit());
        assertThrows("JAVASCRIPT-PROGRAM-ERROR", "only a restricted program", \p.setConversionLimit(), 1000);
        assertEq(2000, p.getGlobal().list(2000, "x").size());
        p = getProgram();
        assertEq(256 * 1024 * 1024, p.getConversionLimit());
        assertThrows("JAVASCRIPT-PROGRAM-ERROR", "greater than 0", \p.setConversionLimit(), 0);
        assertThrows("JAVASCRIPT-PROGRAM-ERROR", "greater than 0", \p.setConversionLimit(), -1);
        assertEq(256 * 1024 * 1024, p.getConversionLimit());
        p.setConversionLimit(1000);
        assertEq(1000, p.getConversionLimit());
        # a copy has the same limit
        assertEq(1000, p.copy().getConversionLimit());
    }

    greatestTest() {
        JavaScriptProgram p = getProgram(MaxLimit);
        assertEq(MaxLimit, p.getConversionLimit());
        JavaScriptObject g = p.getGlobal();
        assertEq(("abc", "abc"), g.list(2, "abc"));
        assertEq({"a": 1}, g.classes(1000).toData());
        assertEq({"a": 1}, g.proxy(g.classes(1000)).toData());
        assertFalse(p.isOverHeap());
        # the number of objects whose names are listed has its own limit
        foreach string func in ("toData", "getPropertyList") {
            p = getProgram(MaxLimit);
            JavaScriptObject o = p.getGlobal().chain(MaxNameObjects + 1);
            assertThrows("JAVASCRIPT-VALUE-ERROR", "exceeds the program's limit",
                sub () { call_object_method(o, func); }, NOTHING, func);
            assertTrue(p.isTerminated(), func);
            assertTrue(p.isOverHeap(), func);
            assertEq(MaxLimit, p.getOverHeapSize(), func);
        }
    }

    boundaryTest() {
        JavaScriptProgram p = getProgram();
        list<auto> l = p.getGlobal().list(100, "abc");
        int size = JavaScriptProgram::getDataSize(l);
        # data of exactly the limit is converted, any number of times
        p.setConversionLimit(size);
        for (int i = 0; i < 10; ++i) {
            assertEq(l, p.getGlobal().list(100, "abc"));
        }
        assertFalse(p.isTerminated());
        p.setConversionLimit(size - 1);
        assertThrows("JAVASCRIPT-VALUE-ERROR", "exceeds the program's limit of " + (size - 1),
            sub () { p.getGlobal().list(100, "abc"); });
        checkRefused(p, "list");
        # the places before the only element of an array count too
        p = getProgram(100000);
        JavaScriptObject sparse = p.getGlobal().sparse(10000);
        assertThrows("JAVASCRIPT-VALUE-ERROR", "exceeds the program's limit", \sparse.toData());
        checkRefused(p, "sparse array");
        # the same data as members of an object
        p = getProgram(20000);
        assertEq({"a": ("abc",)}, p.getGlobal().list(1, {"a": ("abc",)})[0].toData());
        JavaScriptObject o = p.getGlobal().list(1, {"a": l})[0];
        assertThrows("JAVASCRIPT-VALUE-ERROR", "exceeds the program's limit", \o.toData());
        checkRefused(p, "object");
    }

    argumentsTest() {
        JavaScriptProgram p = getProgram(20000);
        int calls = 0;
        code f = sub () { calls += argv.size(); };
        assertEq("called", p.getGlobal().callText(f, 1, 9000));
        assertEq("called", p.getGlobal().callText(f, 2, 9000));
        assertEq(3, calls);
        # the arguments of each call are below the limit, and the calls do not count together
        try {
            p.getGlobal().callText(f, 3, 9000);
            fail("the call returned");
        } catch (hash<ExceptionInfo> ex) {
            assertRegex("^JAVASCRIPT-", ex.err);
        }
        # the Qore code was not called
        assertEq(3, calls);
        checkRefused(p, "arguments");
    }

    stringTest() {
        hash<string, code> tests = {
            "string": auto sub (JavaScriptObject g, int n) { return g.text(n); },
            "toString()": auto sub (JavaScriptObject g, int n) { return g.object(n).toString(); },
            "exception": auto sub (JavaScriptObject g, int n) { return g.fail(n); },
            "key": auto sub (JavaScriptObject g, int n) { return g.named(n).toData(); },
            "bigint": auto sub (JavaScriptObject g, int n) { return g.bigint(n * 5); },
            "property list": auto sub (JavaScriptObject g, int n) { return g.named(n).getPropertyList(); },
        };
        foreach hash<auto> i in (tests.pairIterator()) {
            JavaScriptProgram p = getProgram(100000);
            try {
                i.value(p.getGlobal(), 1000);
                assertNeq("exception", i.key);
            } catch (hash<ExceptionInfo> ex) {
                assertEq("exception", i.key, sprintf("%s: %s", ex.err, ex.desc));
                assertEq("JAVASCRIPT-EXCEPTION", ex.err);
            }
            assertFalse(p.isTerminated(), i.key);
            assertThrows("JAVASCRIPT-VALUE-ERROR", "exceeds the program's limit", i.value, (p.getGlobal(), 200000));
            checkRefused(p, i.key);
        }
    }

    private static hash<string, code> getUnbuilt() {
        return {
            "string": auto sub (JavaScriptObject g, int n) { return g.wide(n); },
            "String object": auto sub (JavaScriptObject g, int n) { return g.stringObject(n).toData(); },
            "typed array": auto sub (JavaScriptObject g, int n) { return g.bytes(n).toData(); },
            "prototype": auto sub (JavaScriptObject g, int n) { return g.derived(g.bytes(n)).toData(); },
            "prototype's prototype": auto sub (JavaScriptObject g, int n) {
                return g.derived(g.derived(g.stringObject(n))).toData();
            },
            "Proxy": auto sub (JavaScriptObject g, int n) { return g.proxy(g.proxy(g.bytes(n))).toData(); },
            "array as a prototype": auto sub (JavaScriptObject g, int n) { return g.derivedList(n).toData(); },
            "Proxy of an array": auto sub (JavaScriptObject g, int n) { return g.proxiedList(n).toData(); },
            "names from a trap": auto sub (JavaScriptObject g, int n) { return g.manyNames(n).toData(); },
            "holes at the end": auto sub (JavaScriptObject g, int n) { return g.endHoles(n).toData(); },
            "name in a list": auto sub (JavaScriptObject g, int n) { return g.namedList(n).toData(); },
            "property list of a typed array": auto sub (JavaScriptObject g, int n) {
                return g.bytes(n).getPropertyList();
            },
            "property list of a String object": auto sub (JavaScriptObject g, int n) {
                return g.stringObject(n).getPropertyList();
            },
            "script name": auto sub (JavaScriptObject g, int n) { return g.scriptName(n); },
        };
    }

    unbuiltTest(string name, code get) {
        JavaScriptProgram p = getProgram(100000);
        try {
            get(p.getGlobal(), 100);
            assertNeq("script name", name);
        } catch (hash<ExceptionInfo> ex) {
            assertEq("script name", name, sprintf("%s: %s", ex.err, ex.desc));
            assertEq("JAVASCRIPT-EXCEPTION", ex.err);
        }
        assertFalse(p.isTerminated());
        assertThrows("JAVASCRIPT-VALUE-ERROR", "exceeds the program's limit", get, (p.getGlobal(), 200000));
        checkRefused(p, name);
    }

    trapTest() {
        JavaScriptProgram p = getProgram(100000);
        list<string> calls = ();
        code f = sub (string name) { push calls, name; };
        # the traps are called when the names are listed: "ownKeys" once, and "getPrototypeOf" never
        p.getGlobal().trapped(p.getGlobal().bytes(10), f).toData();
        assertEq(1, (select calls, $1 == "ownKeys").size());
        assertTrue(inlist("getOwnPropertyDescriptor", calls));
        assertFalse(inlist("getPrototypeOf", calls));
        assertFalse(p.isTerminated());
        # a value over the limit is refused before
        JavaScriptObject o = p.getGlobal().derived(p.getGlobal().trapped(p.getGlobal().bytes(200000), f));
        calls = ();
        assertThrows("JAVASCRIPT-VALUE-ERROR", "exceeds the program's limit", \o.toData());
        assertEq((), calls);
        checkRefused(p, "traps");
    }

    private static hash<string, code> getExact() {
        return {
            "string": auto sub (JavaScriptObject g) { return g.wide(1000); },
            "String object": auto sub (JavaScriptObject g) { return g.stringObject(1000).toData(); },
            "typed array": auto sub (JavaScriptObject g) { return g.bytes(1000).toData(); },
            "prototype": auto sub (JavaScriptObject g) { return g.derived(g.stringObject(1000)).toData(); },
            "Proxy": auto sub (JavaScriptObject g) { return g.proxy(g.bytes(1000)).toData(); },
            "list": auto sub (JavaScriptObject g) { return g.sparse(1000).toData(); },
        };
    }

    exactTest(string name, code get) {
        JavaScriptProgram p = getProgram();
        auto v = get(p.getGlobal());
        int size = JavaScriptProgram::getDataSize(v);
        p.setConversionLimit(size);
        assertEq(v, get(p.getGlobal()));
        assertFalse(p.isTerminated());
        p.setConversionLimit(size - 1);
        assertThrows("JAVASCRIPT-VALUE-ERROR", "exceeds the program's limit", get, p.getGlobal());
        checkRefused(p, name);
    }

    #! V8 or the program raises the error for an object whose names cannot be listed, and the program goes on
    namesTest() {
        JavaScriptProgram p = getProgram();
        assertThrows("JAVASCRIPT-EXCEPTION", sub () { p.getGlobal().revoked().p.proxy.toData(); });
        assertFalse(p.isTerminated());
        assertThrows("JAVASCRIPT-EXCEPTION", "the trap", sub () { p.getGlobal().failing().toData(); });
        assertThrows("JAVASCRIPT-EXCEPTION", "the trap", sub () {
            p.getGlobal().derived(p.getGlobal().failing()).toData();
        });
        assertFalse(p.isTerminated());
        assertEq("ab", p.getGlobal().types().toData().s);
    }

    #! a restricted program lists the names itself behind a Proxy: they are those that V8 lists, in the same order
    honestTest() {
        JavaScriptProgram p = getProgram();
        JavaScriptObject restricted = p.getGlobal();
        JavaScriptProgram unrestricted(Src, "conversion-limit.js");
        JavaScriptObject v8 = unrestricted.getGlobal();
        foreach string wrap in (v8.wrapNames().split(",")) {
            foreach string name in (v8.objectNames().split(",")) {
                string label = name + ", " + wrap;
                hash<auto> data = restricted.honest(name, wrap).toData();
                assertEq(keys v8.honest(name, wrap).toData(), keys data, label);
                assertEq(v8.honest(name, wrap).toData(){"a", "b", "own", "shared", "i", "0"},
                    data{"a", "b", "own", "shared", "i", "0"}, label);
                *list<auto> l = restricted.honest(name, wrap).getPropertyList();
                assertEq(v8.honest(name, wrap).getPropertyList(), l, label);
                assertEq((map {$1: True}, l).size(), l.size(), label);
                if (wrap =~ /^(object|Proxy|Proxy of a Proxy)$/) {
                    assertEq(restricted.forIn(name, wrap), (keys data).join(","), label);
                }
            }
        }
    }

    chainTest() {
        JavaScriptProgram pgm = getProgram();
        JavaScriptObject g = pgm.getGlobal();
        assertEq({"a": 1}, g.classes(1000).toData());
        assertEq({"a": 1}, g.proxy(g.classes(1000)).toData());
        assertEq({}, g.chain(MaxNameObjects).toData());
        assertEq({}, g.proxies(100).toData());
        hash<string, code> tests = {
            "chain": auto sub (JavaScriptObject g0) { return g0.chain(MaxNameObjects + 1); },
            "chain behind a Proxy": auto sub (JavaScriptObject g0) { return g0.proxy(g0.chain(MaxNameObjects)); },
            # each Proxy counts, with its target
            "Proxy of a Proxy": auto sub (JavaScriptObject g0) { return g0.proxies(MaxNameObjects); },
            "cycle": auto sub (JavaScriptObject g0) { return g0.cycle(); },
            # code of the program changes the objects while their names are listed
            "growing chain": auto sub (JavaScriptObject g0) { return g0.growing(); },
            "late cycle": auto sub (JavaScriptObject g0) { return g0.lateCycle(); },
        };
        foreach hash<auto> i in (tests.pairIterator()) {
            JavaScriptProgram p = getProgram();
            string err = "exceeds the program's limit";
            JavaScriptObject o = i.value(p.getGlobal());
            assertThrows("JAVASCRIPT-VALUE-ERROR", err, \o.toData(), NOTHING, i.key);
            checkRefused(p, i.key);
            p = getProgram();
            o = i.value(p.getGlobal());
            assertThrows("JAVASCRIPT-VALUE-ERROR", err, \o.getPropertyList(), NOTHING, i.key);
            checkRefused(p, i.key);
        }
    }

    ownKeysTest() {
        JavaScriptProgram p = getProgram();
        JavaScriptObject g = p.getGlobal();
        # a Proxy that gives another name each time
        assertEq({"k0": 1}, g.newNames().toData());
        assertEq({"k0": 1}, g.derived(g.newNames()).toData());
        assertEq(100, g.manyNames(100).toData().size());
        # the names are counted while they are read: the refusal comes with the first one over the limit
        int calls = 0;
        code f = sub () { ++calls; };
        assertEq(NOTHING, g.readNames(500, f).toData().k500);
        assertEq(500, calls);
        JavaScriptProgram p1 = getProgram(100000);
        JavaScriptObject o = p1.getGlobal().readNames(2000, f);
        calls = 0;
        assertThrows("JAVASCRIPT-VALUE-ERROR", "exceeds the program's limit", \o.toData());
        checkRefused(p1, "names");
        assertLt(1000, calls);
        # a Proxy that gives another prototype than that of its target
        assertEq({}, g.trapChain(10).toData());
    }

    stopTest() {
        JavaScriptProgram p = getProgram();
        int calls = 0;
        code f = sub () {
            if (++calls == 3) {
                p.terminate();
            }
        };
        JavaScriptObject o = p.getGlobal().stopping(100, f);
        assertThrows("JAVASCRIPT-PROGRAM-ERROR", \o.toData());
        assertEq(3, calls);
        assertTrue(p.isTerminated());
        assertFalse(p.isOverHeap());
    }

    listTest() {
        # an array is given as a list of JavaScript objects, each of which is below the limit
        JavaScriptProgram p = getProgram(100000);
        list<auto> l = p.getGlobal().list(20, {"a": strmul("x", 1000)});
        assertTrue(l[0] instanceof JavaScriptObject);
        list<auto> data = p.toData(l);
        assertEq(20, data.size());
        assertEq({"a": strmul("x", 1000)}, data[19]);
        # the objects in hashes and lists, and values without objects
        assertEq({"a": (data[0], 1), "b": "x"}, p.toData({"a": (l[0], 1), "b": "x"}));
        assertEq((1, "a", NOTHING), p.toData((1, "a", NOTHING)));
        assertEq(NOTHING, p.toData(NOTHING));
        # an object of another program is not changed
        JavaScriptObject other = getProgram().getGlobal().list(1, {"a": 1})[0];
        assertTrue(p.toData((other,))[0] instanceof JavaScriptObject);
        # plain data has no code and no other objects
        auto mixed = (other, sub () {}, \getProgram(), new Mutex(), p.getGlobal().codes(), "a", now());
        assertEq((NOTHING, NOTHING, NOTHING, NOTHING, {"f": NOTHING, "l": (1, NOTHING), "n": {"g": NOTHING}}, "a"),
            p.toData(mixed, True)[0..5]);
        assertEq(NT_DATE, p.toData(mixed, True)[6].typeCode());
        assertTrue(p.toData(mixed)[4].f.callp());
        l = p.getGlobal().list(60, {"a": strmul("x", 2000)});
        assertThrows("JAVASCRIPT-VALUE-ERROR", "exceeds the program's limit", \p.toData(), (l,));
        checkRefused(p, "list");
    }

    sizeTest() {
        assertEq(0, JavaScriptProgram::getDataSize(NOTHING));
        assertEq(0, JavaScriptProgram::getDataSize(1));
        int empty = JavaScriptProgram::getDataSize("");
        assertEq(empty + 100, JavaScriptProgram::getDataSize(strmul("x", 100)));
        # the size is in bytes
        assertEq(empty + 2, JavaScriptProgram::getDataSize("\xc3\xa4"));
        assertEq(1000, JavaScriptProgram::getDataSize(binary(strmul("x", 1000)))
            - JavaScriptProgram::getDataSize(binary()));
        # a value in two places counts twice
        list<auto> l = ("a", "b");
        assertEq(2 * JavaScriptProgram::getDataSize(l), JavaScriptProgram::getDataSize((l, l))
            - JavaScriptProgram::getDataSize((1, 2)));
        # it is the size that the values of a tenant's call have, so that a call can take what another one returned
        foreach auto v in (NOTHING, NULL, True, 1, 1.5, 1.5n, "", "abc", "\xc3\xa4", <0102>, now(), (), {}, l, (l, l),
                {"a": 1, "key": (1, {"b": "x"}), "d": 1.5n}) {
            assertEq(V8::SandboxCapture::copyPlainData(v).bytes, JavaScriptProgram::getDataSize(v), sprintf("%y", v));
        }
        # it is the size that a conversion counts
        JavaScriptProgram p = getProgram();
        JavaScriptObject o = p.getGlobal().types();
        int size = JavaScriptProgram::getDataSize(o.toData());
        p.setConversionLimit(size);
        assertEq("ab", o.toData().s);
        p.setConversionLimit(size - 1);
        assertThrows("JAVASCRIPT-VALUE-ERROR", \o.toData());
        # data nested too deeply
        auto v = 1;
        for (int i = 0; i < 1100; ++i) {
            v = (v,);
        }
        assertThrows("JAVASCRIPT-VALUE-ERROR", "nested", \JavaScriptProgram::getDataSize(), (v,));
        assertThrows("JAVASCRIPT-VALUE-ERROR", "nested", \getProgram().toData(), (v,));
    }

    #! runs a call in a child process
    /** @param name the call
        @param limit the memory limit of the tenants in MiB, if it is not the default
    */
    private hash<auto> run(string name, *int limit) {
        string qore = ENV.QORE_EXECUTABLE ?? ENV.QORE_BINARY
            ?? (basename(QORE_ARGV[0]) =~ /^qore/ ? QORE_ARGV[0] : "qore");
        # the limit exists only on some platforms
        int rc;
        string out = backquote(sprintf("(ulimit -d %d; ulimit -t %d; exec %s %s/conversion-limit-child.q %s %s) 2>&1",
            ChildMemory, ChildCpuTime, qore, get_script_dir(), name, limit ?? ""), \rc);
        *string json = (out =~ x/^(\{.*\})$/m)[0];
        assertEq(0, rc, out.substr(0, 1000));
        if (!json) {
            fail(sprintf("%s: no result: %s", name, out.substr(0, 1000)));
        }
        return parse_json(json);
    }

    serverTest(string name) {
        assertTrue(refusedTest("server:" + name, name =~ /^unbuilt-/ ? MaxUnbuiltMemory : MaxMemory).server);
    }

    #! @param max the memory in MiB that the call can use
    private hash<auto> refusedTest(string name, int max = MaxMemory) {
        hash<auto> rv = run(name);
        assertEq("TS-TENANT-LIMIT", rv.err, sprintf("%y", rv));
        assertEq("memory", rv.limit);
        assertRegex("exceeded the tenant's memory limit$", rv.desc);
        # the size is 0 where it is not known
        assertGe(rv.mb, max, sprintf("%y", rv));
        return rv;
    }

    #! a value whose names take no memory of their own
    boundedTest(string name) {
        hash<auto> rv = run(name);
        assertNothing(rv.err, sprintf("%y", rv));
        assertGe(rv.mb, MaxUnbuiltMemory, sprintf("%y", rv));
    }

    allowedTest(string name, int size) {
        hash<auto> rv = run(name);
        assertNothing(rv.err, sprintf("%y", rv));
        assertGe(size, rv.size);
    }

    #! the limit is that of the tenants, not the default of a restricted program, which has the same size
    tenantLimitTest(string name) {
        hash<auto> rv = run(name);
        assertNothing(rv.err, sprintf("%y", rv));
        rv = run(name, 64);
        assertEq("TS-TENANT-LIMIT", rv.err, sprintf("%y", rv));
        assertEq("memory", rv.limit);
    }

    eventsTest() {
        assertEq(12, run("event-parts").count);
    }

    #! an error's cause is none of the parts that the module reads: the call ends with the action's own error, and
    #! nothing large is made from the cause
    causeTest() {
        hash<auto> rv = run("error-cause");
        assertEq("TS-TENANT-ACTION-ERROR", rv.err, sprintf("%y", rv));
        assertEq("x", rv.desc);
        assertGe(rv.mb, MaxMemory, sprintf("%y", rv));
    }

    errorTest() {
        hash<auto> rv = run("error-small");
        assertEq("TS-TENANT-ACTION-ERROR", rv.err);
        assertEq("x", rv.desc);
    }
}
