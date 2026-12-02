// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
"use strict";

const acorn = require("./acorn/acorn.js");

// Scan the body that the CommonJS loader compiles. Its own parameters and body are evaluated at load time.
// Functions declared inside it run on invocation, and instance fields on construction.
module.exports = function scanDependencies(source, filename) {
    const body = source.startsWith("#!") ? "//" + source.slice(2) : source;
    const ast = acorn.parse("(function(exports, require, module, __filename, __dirname) {\n" + body + "\n})", {
        ecmaVersion: "latest",
        sourceFile: filename,
    });
    const findings = [];
    function visit(node, lazy) {
        switch (node.type) {
            case "ImportExpression":
                findings.push(["import()", lazy]);
                break;
            case "CallExpression": {
                const [arg] = node.arguments;
                if (node.callee.type === "Identifier" && node.callee.name === "require" &&
                        node.arguments.length === 1 && arg.type === "Literal" && typeof arg.value === "string") {
                    findings.push([arg.value.replace(/^node:/, ""), lazy]);
                }
                break;
            }
            case "FunctionDeclaration":
            case "FunctionExpression":
            case "ArrowFunctionExpression":
                lazy = true;
                break;
            case "PropertyDefinition":
                // Computed names run when the class is defined, including names of instance fields.
                if (node.computed) {
                    visit(node.key, lazy);
                }
                if (node.value) {
                    visit(node.value, lazy || !node.static);
                }
                return;
        }
        for (const child of Object.values(node)) {
            if (Array.isArray(child)) {
                for (const item of child) {
                    if (item && item.type) {
                        visit(item, lazy);
                    }
                }
            } else if (child && child.type) {
                visit(child, lazy);
            }
        }
    }
    visit(ast.body[0].expression.body, false);
    return findings;
};
