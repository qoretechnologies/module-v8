// the name is the constant "action"
const action = "by_action";
exports.definition = {
    action,
    api_function: async () => ({"ok": typeof require("net").connect}),
};
