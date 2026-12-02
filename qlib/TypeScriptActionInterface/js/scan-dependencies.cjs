// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
"use strict";

const acorn = require("./acorn/acorn.js");

// Scan the body that the CommonJS loader compiles. Its own parameters and body are evaluated at load time.
// Functions declared inside it run on invocation, and instance fields on construction.
module.exports = function scanDependencies(source, filename) {
    const body = source.startsWith("#!") ? "//" + source.slice(2) : source;
    const prefix = "(function(exports, require, module, __filename, __dirname) {\n";
    const wrapped = prefix + body + "\n})";
    let ast;
    try {
        ast = acorn.parse(wrapped, {ecmaVersion: "latest"});
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        const pos = Math.max(0, Math.min(body.length, error.pos - prefix.length));
        const loc = acorn.getLineInfo(body, pos);
        throw new SyntaxError(error.message.replace(/ \(\d+:\d+\)$/, "") +
            ` (${loc.line}:${loc.column}) in ${filename}`);
    }
    const fn = ast.body[0]?.expression;
    if (ast.body.length !== 1 || fn?.type !== "FunctionExpression" || fn.start !== 1 ||
            fn.end !== wrapped.length - 1 || fn.body.start !== prefix.length - 2) {
        throw new SyntaxError("Invalid CommonJS function body in " + filename);
    }
    const findings = [];
    function visit(node, lazy) {
        switch (node.type) {
            case "ImportExpression":
                findings.push(["import()", lazy]);
                break;
            case "CallExpression": {
                const [arg] = node.arguments;
                // A comma expression calls the value of its last operand.
                let callee = node.callee;
                while (callee.type === "SequenceExpression") {
                    callee = callee.expressions[callee.expressions.length - 1];
                }
                const direct = callee.type === "Identifier" && callee.name === "require";
                const member = callee.type === "MemberExpression" && !callee.computed &&
                    callee.object.type === "Identifier" && callee.object.name === "module" &&
                    callee.property.name === "require";
                if (direct || member) {
                    const value = arg?.type === "TemplateLiteral" && !arg.expressions.length
                        ? arg.quasis[0].value.cooked : arg?.value;
                    if (typeof value === "string") {
                        findings.push([value.replace(/^node:/, ""), lazy]);
                    }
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
    visit(fn.body, false);
    return findings;
};
