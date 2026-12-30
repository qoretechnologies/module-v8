// an action of the other app
exports.other = {
    action: "sent",
    api_function: async () => ({"ok": typeof require("fs").readFileSync}),
};
