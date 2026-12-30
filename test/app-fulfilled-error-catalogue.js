// The app of app-fulfilled-error.qtest: the name of the table gives what create_records() returns; the login is made up
const field = (name, type) => ({"type": type, "display_name": name, "short_desc": name, "desc": name});
const own = () => Object.assign(new Error("the app's own message"), {status: 401});
class AppError extends Error {
    constructor(message) { super(message); this.name = "AppError"; }
}
const errorLike = () => ({"name": "Error", "message": "an entry of a tracker", "stack": "Error: an entry\n    at x"});
let savedIsError;
const results = {
    // an error that the promise is fulfilled with
    "fulfilled-error": () => Promise.resolve(own()),
    // an error of another realm: it has no Error of this program as its prototype
    "fulfilled-other-realm": () => Promise.resolve(require("vm").runInNewContext(
        "Object.assign(new Error(\"the app's own message\"), {status: 401})")),
    // a rejected promise, which the module has always taken as an error
    "rejected": () => Promise.reject(own()),
    // results without a value, and a result that holds an error in one of its fields: no errors
    "fulfilled-undefined": () => Promise.resolve(undefined),
    "fulfilled-null": () => Promise.resolve(null),
    "fulfilled-error-field": () => Promise.resolve({"id": 1, "failure": own()}),
    // an error that is returned without a promise, also of another realm
    "returned-error": () => own(),
    "returned-other-realm": () => require("vm").runInNewContext(
        "Object.assign(new Error(\"the app's own message\"), {status: 401})"),
    // an error is one by its kind, also without a message, and of a subclass
    "fulfilled-empty-message": () => Promise.resolve(new Error()),
    "fulfilled-subclass": () => Promise.resolve(new AppError("the app's own message")),
    // a plain object with the properties of an error (an entry of an error tracker) is data
    "fulfilled-error-like": () => Promise.resolve(errorLike()),
    "returned-error-like": () => errorLike(),
    // a program whose own code has removed Error.isError(), and the call that puts it back: the module takes the
    // function after the synchronous part of a call
    "removed-is-error": () => {
        savedIsError = savedIsError ?? Error.isError;
        delete Error.isError;
        return Promise.resolve({"id": 2});
    },
    "restore-is-error": () => {
        Error.isError = savedIsError ?? Error.isError;
        return Promise.resolve({"id": 3});
    },
};
exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "app-fulfilled-error", "display_name": "app-fulfilled-error", "short_desc": "Errors",
            "desc": "Errors", "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg",
            "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-app-fulfilled-error://conn.example.com"},
            "get_table_list": async () => Object.keys(results),
            "get_record_type": async () => ({"type": "hash", "fields": {"name": field("name", "string")}}),
            "create_records": (ctx, records, opts) => results[opts.table]()});
    },
};
