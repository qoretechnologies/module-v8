// an action whose package requires fs in the initializer of an instance field named "static": the action is refused
// for tenants (qoretechnologies/qore#6932)
const dep = require("staticname-dep");
const action = "staticname";
exports.definition = {
    "app": "tenant-graph", "action": action, "display_name": action, "short_desc": action, "desc": action,
    "action_code": 2,
    "api_function": async (obj) => ({"staticname": await dep.load()}),
};
