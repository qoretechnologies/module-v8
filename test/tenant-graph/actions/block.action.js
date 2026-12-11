// an action whose package makes a dynamic import() followed by a separate block in a function: the import is refused,
// so the action is refused for tenants (qoretechnologies/qore#6932)
const dep = require("block-dep");
const action = "block";
exports.definition = {
    "app": "tenant-graph", "action": action, "display_name": action, "short_desc": action, "desc": action,
    "action_code": 2,
    "api_function": async (obj) => ({"block": await dep.load()}),
};
