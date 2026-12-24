// the test replaces this file
exports.definition = {
    action: "repaired",
    api_function: async () => ({"ok": typeof require("fs").readFileSync}),
};
