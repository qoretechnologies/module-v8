// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The app of ts-server-end.qtest: a call that runs until its time is up, and an event function that runs until it
// is stopped; each tells the test through a FIFO that it runs; a call and a table that give the PID of the process
// that runs them
const fs = require("fs");
const opt = (name) => ({"type": "string", "display_name": name, "short_desc": name, "desc": name});

exports.actionsCatalogue = {
    registerAppActions: function(api) {
        const base = (name) => ({"app": "server-end-test", "action": name, "display_name": name, "short_desc": name,
            "desc": name});
        api.registerApp({"name": "server-end-test", "display_name": "End", "short_desc": "End", "desc": "End",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-server-end-test://conn.example.com"},
            // the table "t": one record with the PID of the process that searched it
            "get_table_list": async () => ["t"],
            "get_record_type": async () => ({"type": "hash", "fields": {"pid": {"type": "int", "display_name": "pid",
                "short_desc": "pid", "desc": "pid"}}}),
            "search_records": async () => {
                let done = false;
                return () => {
                    if (done) {
                        return undefined;
                    }
                    done = true;
                    return {"pid": [process.pid]};
                };
            }});
        // returns the PID of the process that runs it
        api.registerAction({...base("pid"), "action_code": 2, "options": {}, "api_function": async () => process.pid});
        // writes "running <pid>" to the FIFO, and returns after the time given in milliseconds
        api.registerAction({...base("run"), "action_code": 2, "options": {"ms": opt("ms"), "fifo": opt("fifo")},
            "api_function": async (obj) => {
                fs.writeFileSync(obj.fifo, "running " + process.pid + "\n");
                await new Promise((r) => setTimeout(r, Number(obj.ms)));
                return "ran " + obj.ms;
            }});
        // raises one event with its PID, and runs until it is stopped
        api.registerAction({...base("event"), "action_code": 1, "options": {},
            "event_info": {"desc": "e", "type": {"type": "hash", "fields": {"n": {"type": "int", "display_name": "n",
                "short_desc": "n", "desc": "n"}}}},
            "event_function": async (ctx, raise, should_stop) => {
                raise({"n": process.pid});
                while (!should_stop()) { await new Promise((r) => setTimeout(r, 10)); }
            }});
    },
};
