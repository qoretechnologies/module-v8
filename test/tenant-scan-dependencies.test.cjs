// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
const assert = require("node:assert/strict");
const test = require("node:test");
const acorn = require("../qlib/TypeScriptActionInterface/js/acorn/acorn.js");
const scan = require("../qlib/TypeScriptActionInterface/js/scan-dependencies.cjs");

test("the entire parsed script must be one CommonJS function body", (t) => {
    const parse = acorn.parse;
    t.mock.method(acorn, "parse", function (source, options) {
        const ast = parse(source, options);
        ast.body.push({type: "EmptyStatement"});
        return ast;
    });
    assert.throws(() => scan("return 1;", "example.cjs"), /Invalid CommonJS function body in example\.cjs/);
});

test("parses a CommonJS return and reports invalid syntax at its original line", () => {
    assert.deepEqual(scan("return require('example');", "example.cjs"), [["example", false]]);
    assert.throws(() => scan("const value = 1;\nconst = 2;", "example.cjs"), /\(2:6\) in example\.cjs/);
});

test("a comma expression calls its last operand", () => {
    assert.deepEqual(scan("return (0, require)('example');", "example.cjs"), [["example", false]]);
    assert.deepEqual(scan("return (require, other)('example');", "example.cjs"), []);
});
