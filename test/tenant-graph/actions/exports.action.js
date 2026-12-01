// an action whose package declares its entry only with "exports" in its package.json (qoretechnologies/qore#6932): the
// entry, which the restricted loader takes from the require condition, requires child_process in a function
const dep = require("exports-dep");
const action = "exports";
exports.definition = {
    "app": "tenant-graph", "action": action, "display_name": action, "short_desc": action, "desc": action,
    "action_code": 2,
    "api_function": async (obj) => ({"exports": dep.run()}),
};
