// replaces const action = "named_comment"
const help = 'write action: "named_text" in the form';
const body = () => ({"action": "named_data"});
exports.definition = {
    action: "by_text",
    api_function: async () => ({"help": help, "body": body(), "ok": typeof require("fs").readFileSync}),
};
