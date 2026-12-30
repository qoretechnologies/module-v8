// the source does not have the name; it is the name of the file with an underscore
exports.definition = {
    action: ["by", "file"].join("_"),
    api_function: async () => ({"ok": typeof require("child_process").exec}),
};
