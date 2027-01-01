// The app of app-fulfilled-error.qtest: the name of the table gives what create_records() returns; the login is made up
const field = (name, type) => ({"type": type, "display_name": name, "short_desc": name, "desc": name});
const own = () => Object.assign(new Error("the app's own message"), {status: 401});
// what "replaced-error-test" replaced, until "restore-error-test" puts it back
let saved;
class AppError extends Error {
    constructor(message) { super(message); this.name = "AppError"; }
}
const errorLike = () => ({"name": "Error", "message": "an entry of a tracker", "stack": "Error: an entry\n    at x"});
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
    // an abort: the reason of an aborted signal, a DOMException, is an error as well
    "fulfilled-abort": () => {
        const c = new AbortController();
        c.abort();
        return Promise.resolve(c.signal.reason);
    },
    // the app's code replaces what a test in JavaScript would use: the module's answer stays the same; the
    // replacements stay while the module checks the value; "restore-error-test", which the test runs next,
    // undoes them (a workspace's program is discarded after each call)
    "replaced-error-test": () => {
        saved = {isError: Error.isError,
            tag: Object.getOwnPropertyDescriptor(Object.prototype, Symbol.toStringTag)};
        Error.isError = () => false;
        Object.defineProperty(Object.prototype, Symbol.toStringTag, {get() { return "Error"; }, configurable: true});
        return Promise.resolve(own());
    },
    "restore-error-test": () => {
        if (saved) {
            if (saved.isError === undefined) {
                delete Error.isError;
            } else {
                Error.isError = saved.isError;
            }
            if (saved.tag === undefined) {
                delete Object.prototype[Symbol.toStringTag];
            } else {
                Object.defineProperty(Object.prototype, Symbol.toStringTag, saved.tag);
            }
            saved = undefined;
        }
        return Promise.resolve(own());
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
