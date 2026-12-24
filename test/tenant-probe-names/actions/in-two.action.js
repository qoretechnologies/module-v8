// another file has the name of this action too
exports.definition = {
    action: "in_two",
    api_function: async () => ({"ok": typeof require("fs").readFileSync}),
};
