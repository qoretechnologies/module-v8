// The app of app-errors.qtest: the name of the table gives the thrown value; every login is made up
const field = (name, type) => ({"type": type, "display_name": name, "short_desc": name, "desc": name});
// an error as axios makes it: the message is listed, and the request has the login
const libraryError = (token) => Object.defineProperty(Object.assign(new Error("Request failed with status code 401"), {
    name: "AxiosError", code: "ERR_BAD_REQUEST", isAxiosError: true,
    config: {url: "https://fixture.example.com/x", headers: {Authorization: "Bearer " + token}},
    request: {headers: {Authorization: "Bearer " + token}},
    response: {status: 401, statusText: "Unauthorized", headers: {"x": "y"}, data: {"reason": "expired"},
        config: {headers: {Authorization: "Bearer " + token}}}}),
    "message", {value: "Request failed with status code 401", enumerable: true});
const without = (e, key) => { delete e[key]; return e; };
// headers as node-fetch makes them: a proxy that reads the inherited "size" with itself as "this", which throws
const headers = (token) => new Proxy(new URLSearchParams({authorization: "Bearer " + token}),
    {get: (target, p, receiver) => Reflect.get(target, p, receiver)});
const unreadable = (o, ...keys) => {
    for (const key of keys) {
        Object.defineProperty(o, key, {enumerable: true, get() { throw new Error("cannot be read: " + key); }});
    }
    return o;
};
// an object of a library, such as a stream, that leads to its request
class Stream {
    constructor(token) {
        this.readable = true;
        this.req = {_header: "GET / HTTP/1.1\r\nAuthorization: Bearer " + token, res: this};
    }
}
const answer = (data) => Object.assign(new Error("the app's own message"),
    {response: {status: 401, statusText: "Unauthorized", headers: {}, data}});
const endless = () => Object.defineProperty({}, "next", {enumerable: true, get: endless});
const creation = (token) => ({created: [{record: 1, id: "a", login: token}, {id: 7}], not_created: [2]});
const forms = {
    "stream": (token) => answer(new Stream(token)),
    "stream-inside": (token) => answer({reason: "expired", parts: [1, new Stream(token)]}),
    "endless": () => answer(endless()),
    "wide": () => answer(Array.from({length: 5000}, (_, n) => ({n}))),
    // the records that a call created before its error; anything else in the lists leaves both out
    "created": (token) => Object.assign(new Error("the app's own message"), creation(token)),
    "created-wrapped": (token) => Object.assign(new Error("the app's own message"),
        {_err: libraryError(token)}, creation(token)),
    "created-other": (token) => Object.assign(new Error("the app's own message"),
        {created: [new Stream(token)], not_created: [2]}),
    // the login in the text itself, which has to be found: the search for it works
    "in-message": (token) => new Error("the message has " + token),
    "plain": (token) => Object.assign(new Error("the app's own message"),
        {config: {headers: {Authorization: "Bearer " + token}}, code: "x", login: token}),
    // an error of an app with the one of its library in it
    "wrapped": (token) => Object.assign(new Error("the app's own message"), {_err: libraryError(token)}),
    "wrapped-no-response": (token) => Object.assign(new Error("the app's own message"),
        {_err: without(libraryError(token), "response")}),
    "wrapped-summary": (token) => {
        const e = libraryError(token);
        e.response.data = {error_summary: "expired_access_token/", login: token};
        return Object.assign(new Error("the app's own message"), {_err: e});
    },
    "library": (token) => libraryError(token),
    "library-no-response": (token) => without(libraryError(token), "response"),
    "google": (token) => Object.assign(new Error("Unable to parse range: X!A1"), {name: "GaxiosError", code: 400,
        status: 400, config: {headers: headers(token)}, response: {status: 400, statusText: "Bad Request",
            headers: headers(token), data: {error: {message: "Unable to parse range: X!A1"}}}}),
    "google-no-response": (token) => Object.assign(new Error("Unable to parse range: X!A1"), {name: "GaxiosError",
        status: 400, config: {headers: headers(token)}}),
    "unreadable": (token) => unreadable(Object.assign(new Error("the app's own message"), {status: 409, login: token}),
        "err", "option", "_err", "response", "config"),
    "unreadable-name": (token) => unreadable(Object.assign(new Error("the app's own message"), {login: token,
        err: "MADE-UP-CODE", option: "shop_name"}), "name"),
    "unreadable-message": (token) => unreadable(Object.assign(new Error("lost"), {login: token}), "message"),
    // the answer of the service, or the names of its properties, cannot be read
    "unreadable-data": (token) => Object.assign(new Error("the app's own message"), {response: {status: 401,
        statusText: "Unauthorized", headers: {}, data: unreadable({login: token}, "reason")}}),
    "unreadable-list": () => Object.assign(new Error("the app's own message"), {response: new Proxy({status: 401},
        {ownKeys: () => { throw new Error("cannot be listed"); }})}),
    // a code and the name of an option have a form of their own; anything else is left out
    "code": () => Object.assign(new Error("the app's own message"), {err: "MADE-UP-CODE", option: "shop_name"}),
    "code-login": (token) => Object.assign(new Error("the app's own message"), {err: token, option: token}),
    "code-bearer": (token) => Object.assign(new Error("the app's own message"),
        {err: "Bearer " + token, option: "Bearer " + token}),
    "code-lines": (token) => Object.assign(new Error("the app's own message"),
        {err: "MADE-UP-CODE\n" + token, option: "shop_name\n" + token}),
    "code-long": () => Object.assign(new Error("the app's own message"),
        {err: "MADE-UP-" + "A".repeat(200), option: "a".repeat(201)}),
    "code-object": (token) => Object.assign(new Error("the app's own message"),
        {err: {login: token}, option: [token], status: "401"}),
    // an integer that is no HTTP status
    "status-range": () => Object.assign(new Error("the app's own message"), {status: 600}),
    // the status as the shared client of the apps gives it: statusCode, which is not enumerable
    "status-code": () => Object.defineProperty(new Error("the app's own message"), "statusCode",
        {value: 401, configurable: true}),
    "option": () => Object.assign(new Error('connection option "shop" is refused'),
        {err: "CONNECTION-OPTION-ERROR", option: "shop"}),
    "long": () => new Error("m".repeat(20000)),
    // thrown values that are no errors
    "text": () => "a thrown text",
    "number": () => 42,
    "null": () => null,
    "undefined": () => undefined,
    "object": (token) => ({reason: "a thrown object", login: token}),
    "object-status": (token) => ({status: 404, login: token}),
    "object-no-text": (token) => Object.assign(Object.create(null), {login: token}),
};
exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp({"name": "app-errors", "display_name": "app-errors", "short_desc": "Errors", "desc": "Errors",
            "groups": ["Other"], "logo": "PHN2Zy8+", "logo_file_name": "test.svg", "logo_mime_type": "image/svg+xml",
            "rest": {"data": "json", "url": "tsrest-app-errors://conn.example.com"},
            "get_table_list": async () => ["list"],
            "get_record_type": async () => ({"type": "hash", "fields": {"name": field("name", "string")}}),
            "create_records": (ctx, records, opts) => {
                // no error of the app: the module refuses a result that is not a hash
                if (opts.table === "text-result") {
                    return Promise.resolve("a text");
                }
                const e = forms[opts.table.replace(/^now:/, "")](ctx.conn_opts.token);
                // before a promise is there
                if (opts.table.startsWith("now:")) {
                    throw e;
                }
                return Promise.reject(e);
            }});
    },
};
