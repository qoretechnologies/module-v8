// an action whose package declares methods named import(), which are no dynamic import(): the action is available
// to tenants (qoretechnologies/qore#6932)
const dep = require("method-dep");
const action = "method";
exports.definition = {
    "app": "tenant-graph", "action": action, "display_name": action, "short_desc": action, "desc": action,
    "action_code": 2,
    "api_function": async (obj) => ({"method": dep.api.import() + dep.K.import()}),
};
