// the file registers no action
const action = "never";
exports.read = () => require("fs").readFileSync(action);
