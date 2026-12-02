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
