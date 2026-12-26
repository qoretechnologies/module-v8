// the actions that the other files name, which need nothing
exports.definitions = ["comment", "text", "data"].map((name) => ({
    action: "named_" + name,
    api_function: async () => ({"ok": true}),
}));
