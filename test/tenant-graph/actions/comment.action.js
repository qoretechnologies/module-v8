// an action whose package makes a dynamic import() with comments between "import" and "(": the import is still
// refused, so the action is refused for tenants (qoretechnologies/qore#6932)
const dep = require("comment-dep");
const action = "comment";
exports.definition = {
    "app": "tenant-graph", "action": action, "display_name": action, "short_desc": action, "desc": action,
    "action_code": 2,
    "api_function": async (obj) => ({"comment": await dep.load()}),
};
