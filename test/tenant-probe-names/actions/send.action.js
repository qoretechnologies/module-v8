// the actions of the first app that another app of the script has too, which need nothing
exports.definitions = ["send", "sent"].map((action) => ({
    action,
    api_function: async () => ({"ok": true}),
}));
