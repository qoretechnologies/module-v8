// the name is the value of a key, after another value of such a key that is no action of the app
const event = {action: "started"};
exports.definition = {
    action: "by_key",
    api_function: async () => ({"event": event.action, "ok": typeof require("fs").readFileSync}),
};
