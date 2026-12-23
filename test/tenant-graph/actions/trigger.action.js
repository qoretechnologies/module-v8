// a trigger for single polls whose package requires fs in a function, after the seal: refused for tenants
const dep = require("lazy-dep");
const action = "trigger";
exports.definition = {
    "app": "tenant-graph", "action": action, "display_name": action, "short_desc": action, "desc": action,
    "action_code": 1,
    "event_info": {"desc": action, "type": {"type": "hash", "fields": {
        "n": {"type": "any", "display_name": "n", "short_desc": "n", "desc": "n"},
    }}},
    "event_function": async (ctx, emit, isStopped, checkpoint) => { emit({"n": dep.read()}); checkpoint.set({}); },
    "single_poll": true,
};
