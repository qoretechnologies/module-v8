#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
# the child of short-string-sizes.qtest: makes the check of one case with each string and prints the results as JSON

%modern
%no-child-restrictions

%prepend-module-path "${SCRIPT_DIR}/../qlib"

%requires v8
%requires json
%requires reflection
%requires TypeScriptActionInterface

%exec-class ShortStringSizesChild

#! Texts that are values of an enum: string objects, and strings that the values hold themselves
enum HeldText : string {
    Node1 = binary_to_string(<61>, "UTF-8"),
    Node6 = binary_to_string(<c3a4c3b6c3bc>, "UTF-8"),
    Inline1 = dbg_make_short_string("a"),
    Inline6 = dbg_make_short_string("\xc3\xa4\xc3\xb6\xc3\xbc"),
}

class ShortStringSizesChild {
    public {
        const App = "short-string-sizes";

        #! strings of 0, 1, 2, 6, 6, 7 and 7 bytes in UTF-8
        const Texts = ("", "a", "\xc3\xa4", "abcdef", "\xc3\xa4\xc3\xb6\xc3\xbc", "abcdefg",
            "\xc3\xa4\xc3\xb6\xc3\xbcx");

        #! the greatest size of a string that a value can hold itself
        const MaxInline = 6;
    }

    private {
        hash<TsTenantContext> ctx = <TsTenantContext>{"tenant": "t"};
    }

    constructor() {
        string name = shift ARGV;
        if (name =~ /^call-/) {
            string script = get_script_dir() + "/short-string-sizes-catalogue.js";
            JavaScriptProgramPool pool("var exports = {};\n" + ReadOnlyFile::readTextFile(script), script,
                sub (JavaScriptProgram pgm) {
                    pgm.getGlobal().exports.actionsCatalogue.registerAppActions(
                        TypeScriptActionInterface::getInterface());
                });
            TenantActionRunner::setCatalogue(script, (get_script_dir(),), pool);
        }
        hash<string, code> cases = {
            "value": \valueCase(),
            "list": \listCase(),
            "hash": \hashCase(),
            "copy": \copyCase(),
            "call-argument": \argumentCase(),
            "call-result": \resultCase(),
            "converted": \convertedCase(),
        };
        list<hash<auto>> rv = ();
        if (name == "call-enum") {
            rv = (enumCase(HeldText::Node1, HeldText::Inline1, "1"), enumCase(HeldText::Node6, HeldText::Inline6, "6"));
            printf("RESULT: %s\n", make_json(rv));
            return;
        }
        code check = cases{name};
        foreach string text in (Texts) {
            hash<auto!> h = {"bytes": text.size()};
            foreach string kind in ("node", "inline") {
                h{kind} = check(make(text, kind), text);
            }
            push rv, h;
        }
        printf("RESULT: %s\n", make_json(rv));
    }

    #! Returns a new string: "node" is a string object, "inline" one that the value holds itself, if it is short enough
    private static auto make(string text, string kind) {
        return kind == "inline" && text.size() <= MaxInline
            ? call_function("dbg_make_short_string", text)
            : binary_to_string(binary(text), "UTF-8");
    }

    #! Returns True if the value holds the string itself
    private static bool isInline(auto v) {
        return call_function("dbg_is_short_string", v);
    }

    private static bool same(auto v, string text) {
        return v.typeCode() == NT_STRING && binary(v) == binary(text);
    }

    private hash<auto> valueCase(auto v, string text) {
        return {"inline": isInline(v), "size": JavaScriptProgram::getDataSize(v)};
    }

    private hash<auto> listCase(auto v, string text) {
        list<auto> l = (1, v, (v,));
        return {"inline": isInline(l[1]) && isInline(l[2][0]), "size": JavaScriptProgram::getDataSize(l)};
    }

    private hash<auto> hashCase(auto v, string text) {
        hash<auto> h = {"a": 1, "b": v, "c": {"d": v}};
        return {"inline": isInline(h.b) && isInline(h.c.d), "size": JavaScriptProgram::getDataSize(h)};
    }

    #! The copy of the values of a call has the size that getDataSize() gives, and the same string
    private hash<auto> copyCase(auto v, string text) {
        hash<auto> h = {"b": v, "l": (v,)};
        hash<auto> res = V8::SandboxCapture::copyPlainData(h);
        # one byte less than the size is refused
        hash<auto> refused = V8::SandboxCapture::copyPlainData(h, 0, 0, res.bytes - 1);
        return {
            "inline": isInline(h.b) && isInline(h.l[0]) && isInline(res.value.b) && isInline(res.value.l[0]),
            "size": res.bytes,
            "same": same(res.value.b, text) && same(res.value.l[0], text)
                && res.bytes == JavaScriptProgram::getDataSize(h) && refused.limit == "size",
        };
    }

    #! The function of a workspace gets the string as an argument, also in a list and a hash
    private hash<auto> argumentCase(auto v, string text) {
        bool rv = True;
        bool inline = True;
        foreach auto arg in (v, (1, v), {"x": v}) {
            hash<auto> req = {"data": arg};
            auto sent = req.data.typeCode() == NT_LIST ? req.data[1]
                : (req.data.typeCode() == NT_HASH ? req.data.x : req.data);
            inline = inline && isInline(sent);
            auto data = TenantActionRunner::exec(ctx, App, "echo", req).data;
            auto got = data.typeCode() == NT_LIST ? data[1] : (data.typeCode() == NT_HASH ? data.x : data);
            rv = rv && data.typeCode() == arg.typeCode() && same(got, text);
        }
        return {"inline": inline, "same": rv};
    }

    #! The result of a workspace call has the string
    private hash<auto> resultCase(auto v, string text) {
        list<auto> l = TenantActionRunner::exec(ctx, App, "create",
            {"table": "table", "records": {"id": 1, "data": v}});
        return {"inline": isInline(l[0].data), "size": JavaScriptProgram::getDataSize(l),
            "same": l.size() == 1 && l[0].id == 5 && same(l[0].data, text)};
    }

    #! The data of an event is converted and then measured: only getDataSize() counts the string
    private hash<auto> convertedCase(auto v, string text) {
        JavaScriptProgram pgm("1;", "short-string-sizes.js");
        hash<auto> h = pgm.toData({"id": 5, "data": v}, True);
        return {"inline": isInline(h.data), "size": JavaScriptProgram::getDataSize(h), "same": same(h.data, text)};
    }

    #! A value of an enum that is a text counts with the size of the text, and the function of a workspace gets the text
    private hash<auto> enumCase(HeldText node, HeldText held, string length) {
        hash<auto!> rv = {"bytes": length.toInt()};
        foreach hash<auto> i in ({"node": node, "inline": held}.pairIterator()) {
            string name = (i.key == "node" ? "Node" : "Inline") + length;
            auto data = TenantActionRunner::exec(ctx, App, "echo", {"data": i.value}).data;
            rv{i.key} = {
                "inline": isInline(Enum::forName("HeldText").getMember(name).getValue()),
                "size": JavaScriptProgram::getDataSize({"data": i.value}),
                "same": same(data, string(node)),
            };
        }
        return rv;
    }
}
