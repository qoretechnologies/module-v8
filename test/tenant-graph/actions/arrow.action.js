// an action whose package makes a dynamic import() in the body of an arrow function without braces: the import runs
// when the function is called, so the action is refused for tenants (qoretechnologies/qore#6932)
const dep = require("arrow-dep");
const action = "arrow";
exports.definition = {
    "app": "tenant-graph", "action": action, "display_name": action, "short_desc": action, "desc": action,
    "action_code": 2,
    "api_function": async (obj) => ({"arrow": await dep.load()}),
};
