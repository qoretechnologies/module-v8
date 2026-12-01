// an action whose package requires fs in a function with a function in a default argument: the action is refused for
// tenants (qoretechnologies/qore#6932)
const dep = require("defaultfn-dep");
const action = "defaultfn";
exports.definition = {
    "app": "tenant-graph", "action": action, "display_name": action, "short_desc": action, "desc": action,
    "action_code": 2,
    "api_function": async (obj) => ({"defaultfn": await dep.load()}),
};
