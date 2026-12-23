// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// A catalogue whose actions are files of their own (qoretechnologies/qore#6932): the probe attributes a builtin that a
// package of one action requires lazily to that action only

const plain = require("./actions/plain.action");
const lazy = require("./actions/lazy.action");
const imp = require("./actions/import.action");
const exp = require("./actions/exports.action");
const comment = require("./actions/comment.action");
const arrow = require("./actions/arrow.action");
const method = require("./actions/method.action");
const block = require("./actions/block.action");
const field = require("./actions/field.action");
const defaultfn = require("./actions/defaultfn.action");
const staticname = require("./actions/staticname.action");
const trigger = require("./actions/trigger.action");

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({
            "name": "tenant-graph",
            "display_name": "Tenant Graph",
            "short_desc": "Tenant graph",
            "desc": "Tenant graph",
            "groups": ["Other"],
            "logo": "PHN2Zy8+",
            "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
        });
        api.registerAction(plain.definition);
        api.registerAction(lazy.definition);
        api.registerAction(imp.definition);
        api.registerAction(exp.definition);
        api.registerAction(comment.definition);
        api.registerAction(arrow.definition);
        api.registerAction(method.definition);
        api.registerAction(block.definition);
        api.registerAction(field.definition);
        api.registerAction(defaultfn.definition);
        api.registerAction(staticname.definition);
        api.registerAction(trigger.definition);
    },
};
