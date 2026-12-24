// the name of the action is not found here, only that of another one: action: "named_hidden"
exports.definition = {
    action: ["not", "found"].join("_"),
    api_function: async () => ({"ok": typeof require("fs").readFileSync}),
};
