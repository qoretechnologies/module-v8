// an action whose package makes a dynamic import() in a function: the restricted program refuses every dynamic
// import(), so the action is refused for tenants (qoretechnologies/qore#6932)
const dep = require("import-dep");
const action = "import";
exports.definition = {
    "app": "tenant-graph", "action": action, "display_name": action, "short_desc": action, "desc": action,
    "action_code": 2,
    "api_function": async (obj) => ({"import": await dep.load()}),
};
