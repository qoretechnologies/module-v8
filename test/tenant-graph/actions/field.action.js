// an action whose package requires fs in the initializer of an instance field, which runs when an instance is
// constructed: the action is refused for tenants (qoretechnologies/qore#6932)
const dep = require("field-dep");
const action = "field";
exports.definition = {
    "app": "tenant-graph", "action": action, "display_name": action, "short_desc": action, "desc": action,
    "action_code": 2,
    "api_function": async (obj) => ({"field": await dep.load()}),
};
