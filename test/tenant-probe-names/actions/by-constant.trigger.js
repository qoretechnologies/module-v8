// the name is a constant that has another name than "action"
const trigger = "by_const";
exports.definition = {
    "action": trigger,
    api_function: async () => ({"ok": typeof require("vm").runInNewContext}),
};
