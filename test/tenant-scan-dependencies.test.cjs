// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
const assert = require("node:assert/strict");
const test = require("node:test");
const acorn = require("../qlib/TypeScriptActionInterface/js/acorn/acorn.js");
const scan = require("../qlib/TypeScriptActionInterface/js/scan-dependencies.cjs");

// Parse valid scripts with Acorn to exercise each structural check independently. Keep the fixture body inert.
const wrapperChanges = [
    ["additional statement", (source) => source + ";;"],
    ["expression kind", (source) => source.replace("function", "async  ").replace(") {", ")=>{")],
    ["function start", (source) => source.replace("(function(", "( function(").replace(") {", "){")],
    ["function end", (source) => source.replace("1;", "1").replace(/\}\)$/, "} )")],
    ["body start", (source) => source.replace(") {\n", "){ \n")],
];
for (const [name, change] of wrapperChanges) {
    test("rejects a parsed CommonJS wrapper change: " + name, (t) => {
        const parse = acorn.parse;
        t.mock.method(acorn, "parse", (source, options) => parse(change(source), options));
        assert.throws(() => scan("return 1;", "example.cjs"), /Invalid CommonJS function body in example\.cjs/);
    });
}

test("parses a CommonJS return and reports invalid syntax at its original line", () => {
    assert.deepEqual(scan("return require('example');", "example.cjs"), [["example", false]]);
    assert.throws(() => scan("const value = 1;\nconst = 2;", "example.cjs"), /\(2:6\) in example\.cjs/);
});

test("a comma expression calls its last operand", () => {
    assert.deepEqual(scan("return (0, require)('example');", "example.cjs"), [["example", false]]);
    assert.deepEqual(scan("return (require, other)('example');", "example.cjs"), []);
});

test("reads dependencies after a shebang and before a trailing line comment", () => {
    assert.deepEqual(scan("#!/usr/bin/env node\nrequire('a');", "bin"), [["a", false]]);
    assert.deepEqual(scan("require('a'); // trailing", "example.cjs"), [["a", false]]);
});
