#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
# the child of short-strings.qtest: makes the check of one case with each string and prints the results as JSON

%modern
%no-child-restrictions

%prepend-module-path "${SCRIPT_DIR}/../qlib"

%requires v8
%requires json
%requires FsUtil

%exec-class ShortStringsChild

#! A class with a constant that is an object
class ConstantOwner {
    public {
        const Held = new Mutex();
    }

    int getNumber() {
        return 5;
    }
}

class ShortStringsChild {
    public {
        #! strings of 0, 1, 2, 6, 6, 7 and 7 bytes in UTF-8
        const Texts = ("", "a", "\xc3\xa4", "abcdef", "\xc3\xa4\xc3\xb6\xc3\xbc", "abcdefg",
            "\xc3\xa4\xc3\xb6\xc3\xbcx");

        #! codes of exceptions with 0, 1, 6 and 7 bytes
        const Codes = ("", "E", "E\xc3\xa4\xc3\xb6x", "E\xc3\xa4\xc3\xb6\xc3\xbc");

        #! the greatest size of a string that a value can hold itself
        const MaxInline = 6;
    }

    constructor() {
        string name = shift ARGV;
        hash<string, hash<auto>> cases = {
            "roots": {"check": \rootsCase(), "texts": Texts, "kinds": ("node", "inline", "latin1")},
            "bridge": {"check": \bridgeCase(), "texts": Texts, "kinds": ("node", "inline", "latin1")},
            "constant": {"check": \constantCase(), "texts": Codes, "kinds": ("node", "inline")},
        };
        code check = cases{name}.check;
        list<hash<auto>> rv = ();
        foreach string text in (cases{name}.texts) {
            hash<auto!> h = {"bytes": text.size()};
            foreach string kind in (cases{name}.kinds) {
                h{kind} = check(text, kind);
            }
            push rv, h;
        }
        printf("RESULT: %s\n", make_json(rv));
    }

    #! Returns a new string
    /** @param text the bytes of the string in UTF-8
        @param kind "node": a string object; "inline": a string that the value holds itself, if it is short enough;
        "latin1": a string object with the text in ISO-8859-1
    */
    private static auto make(string text, string kind) {
        if (kind == "inline" && text.size() <= MaxInline) {
            return call_function("dbg_make_short_string", text);
        }
        string rv = binary_to_string(binary(text), "UTF-8");
        return kind == "latin1" ? convert_encoding(rv, "ISO-8859-1") : rv;
    }

    #! Returns True if the value holds the string itself
    private static bool isInline(auto v) {
        return call_function("dbg_is_short_string", v);
    }

    #! A program has a directory with the name as its root: it loads a file from it, and none from beside it
    private hash<auto> rootsCase(string text, string kind) {
        TmpDir dir();
        map mkdir(dir.path + "/" + $1), (text, "beside"), $1 != "";
        foreach string name in ((map $1, (text, "beside"), $1 != "")) {
            File f();
            f.open2(dir.path + "/" + name + "/lib.js", O_CREAT | O_WRONLY | O_TRUNC);
            f.write("exports.name = 'lib';");
        }
        # the name is relative to the directory of the process
        chdir(dir.path);
        on_exit chdir("/");
        hash<auto> opts = {"restricted": True, "roots": (make(text, kind),)};
        hash<auto!> rv = {"inline": isInline(opts.roots[0])};
        try {
            JavaScriptProgram pgm("globalThis.load = (file) => { try { return require(file).name; } catch (err) { "
                "return 'refused: ' + err.message; } };", dir.path + "/short-strings.js", opts);
            rv.loaded = pgm.getGlobal().load(dir.path + "/" + text + "/lib.js");
            rv.beside = pgm.getGlobal().load(dir.path + "/beside/lib.js");
        } catch (hash<ExceptionInfo> ex) {
            rv += {"err": ex.err, "desc": ex.desc};
        }
        return rv;
    }

    #! The bridge of a program gives an answer that is not JSON: the error of the request has the answer
    private hash<auto> bridgeCase(string text, string kind) {
        int calls = 0;
        bool is_inline = False;
        code bridge = auto sub (string json) {
            ++calls;
            auto v = make(text, kind);
            is_inline = isInline(v);
            return v;
        };
        JavaScriptProgram pgm("globalThis.get = (f) => { "
            "fetch('http://127.0.0.1/').then(() => f('no error'), (err) => f(err.message)); };",
            get_script_dir() + "/short-strings.js",
            {"restricted": True, "roots": (get_script_dir(),), "bridge": bridge});
        *string result;
        # the program does not keep the function: it is needed until the event loop has ended
        code done = sub (string msg) { result = msg; };
        pgm.getGlobal().get(done);
        pgm.spinEventLoop();
        return {"inline": is_inline, "calls": calls, "result": result,
            "has_text": exists result && result.find(binary_to_string(binary("\"" + text + "\""), "UTF-8")) >= 0};
    }

    #! An object that a class has as a constant is refused with an exception: the class is used without the constant
    private hash<auto> constantCase(string text, string kind) {
        JavaScriptProgram pgm("globalThis.use = (o) => [o.getNumber(), 'Held' in o.constructor];", "short-strings.js");
        list<auto> kept = ();
        int refused = 0;
        bool is_inline = False;
        pgm.setSaveReferenceCallback(sub (auto v) {
            if (v instanceof Mutex) {
                ++refused;
                auto err = make(text, kind);
                try {
                    throw err, "refused";
                } catch (hash<ExceptionInfo> ex) {
                    is_inline = isInline(ex.err);
                }
                throw err, "refused";
            }
            push kept, v;
        });
        return {"result": pgm.getGlobal().use(new ConstantOwner()), "refused": refused, "inline": is_inline};
    }
}
