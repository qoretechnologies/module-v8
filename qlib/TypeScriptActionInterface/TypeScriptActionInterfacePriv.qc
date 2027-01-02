# -*- mode: qore; indent-tabs-mode: nil -*-
#! Qore TypeScriptActionInterface module definition

/*  TypeScriptActionInterfacePriv.qc Copyright 2024 - 2026 Qore Technologies, s.r.o.

    Permission is hereby granted, free of charge, to any person obtaining a
    copy of this software and associated documentation files (the "Software"),
    to deal in the Software without restriction, including without limitation
    the rights to use, copy, modify, merge, publish, distribute, sublicense,
    and/or sell copies of the Software, and to permit persons to whom the
    Software is furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in
    all copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
    FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
    DEALINGS IN THE SOFTWARE.
*/

#! Private namespace for the TypeScriptActionInterface module
namespace TypeScriptActionInterfacePriv {
#! Internal interface class
class TypeScriptActionInterfacePriv {
    #! Loads the module that gives the catalog the generic API call action
    /** The catalog would load it at the start of the first app: a stop of that start would end the load, and Qore does
        not load a module again whose load was ended.  Here a cancellation, an interrupt or a limit of a sandbox is held
        back until the module is loaded.

        The apps can start without the action, so an error is logged and does not end the load of this module.  The
        catalog tries the load again with each app, and reports the action that is missing and the reason
    */
    static loadGenericActionModule() {
        *hash<string, string> error;
        defer_thread_cancel(sub () {
            try {
                load_module("RestClientDataProvider");
            } catch (hash<ExceptionInfo> ex) {
                error = {"err": sprintf("%s", ex.err), "desc": sprintf("%s", ex.desc)};
            }
        });
        if (error) {
            generic_action_error = error;
            TSAI::logArgs(LoggerLevel::LevelError, "the generic API call action is not available: "
                "cannot load module \"RestClientDataProvider\": %s: %s", (error.err, error.desc));
        }
    }

    #! Returns the error of loadGenericActionModule(), if there was one; only for an app's start by the host
    /** The catalog's record of the error is made when an app is used first.  If a sandbox governs that use, Qore does
        not give the reason for which a module cannot be loaded; this error has the reason
    */
    static *hash<string, string> getGenericActionError() {
        return generic_action_error;
    }

    private:internal {
        #! The error of loadGenericActionModule(); see getGenericActionError()
        static *hash<string, string> generic_action_error;
    }

    private {
        #! Master pool for registering dynamic apps
        static JavaScriptProgramPool master;

        #! Static storage for JavaScriptProgramPool objects for app / actions, to ensure they do not go out of scope
        static hash<string, JavaScriptProgramPool> pstore = {};

        #! The apps that the first program of a pool left out, by pool and folder or name; see registerOrSkipApp()
        static hash<string, bool> skipped_apps = {};

        #! The apps of other modules that were left out, with their errors; see registerOrSkipExistingApp()
        static hash<string, hash<ExceptionInfo>> skipped_existing_apps = {};

        #! The longest text of a custom app's error in the log, in characters
        const MaxAppErrorSize = 400;

        #! The lock of @ref skipped_apps and @ref skipped_existing_apps
        static Mutex skipped_lck();

        #! True when static JavaScript action initialization has already run
        static bool initialized;

        #! The module's logger, taken by trusted code: the host's global logger, or the module's own console logger
        /** DataProvider gives sandboxed callers no global logger (qoretechnologies/qore#6746); see getLogger()
        */
        static *LoggerInterface logger;

        #! The errors of reading a file that is damaged or cannot be read; any other error is not the file's
        const MapReadErrors = (
            "FILE-OPEN2-ERROR", "FILE-READ-ERROR", "INVALID-ENCODING", "ENCODING-CONVERSION-ERROR",
        );

        #! The errors of parse_yaml() for data that it refuses: no YAML, a limit of the parser, and a wrong tagged value
        const MapParseErrors = ("YAML-PARSER-ERROR", "YAML-LIMIT-ERROR", "BASE64-PARSE-ERROR");

        #! The errors of File::sync() on a file system that does not support it
        const SyncNotSupported = (EINVAL, ENOSYS, EOPNOTSUPP);

        #! Default code in each JavaScriptProgram object, after the script's file name and directory
        /** @see getDefaultCode()
        */
        const DefaultCode = "var exports = {};
// Returns a Promise that resolves immediately with the state of 'promise'
function promiseState(promise) {
  const pendingState = { status: 'pending' };
  return Promise.race([promise, pendingState]).then(
    (value) =>
      value === pendingState ? value : { status: 'fulfilled', value },
    (reason) => ({ status: 'rejected', reason }),
  );
}
// calls an async function with a timeout
/* @param promise any value; a function will be called, and then any promise will be called with a timeout
   @param delay a timeout in milliseconds
   @param onLimit called when the timeout is reached, if given; an error of it is ignored: when the caller has left the
     call before, the function does not exist any more, and the program can be in use by another call
*/
async function runWithTimeout(promise, delay, onLimit) {
  if (typeof promise === 'function') {
    promise = promise();
  }
  if (!(promise instanceof Promise)) {
    return promise;
  }

  // inspects the state of the promise and returns immediately
  // without this call, there is an 8-second delay when 'promise' rejects
  await promiseState(promise);

  // timeout variable to cancel the timeout in case the async function is faster
  let timeout;
  // get a promise to a cancelable timeout
  let top = new Promise((_, reject) => (timeout = setTimeout(() => {
    try {
      if (onLimit) onLimit();
    } catch (e) {
      // the caller has left the call
    }
    reject(new Error('Request timed out after ' + delay + ' ms (the call time limit)'));
  }, delay)));
  // run the promise and cancel the timeout
  return Promise.race([
    promise,
    top
  ]).finally(() => {
    if (timeout) clearTimeout(timeout);
  });
}
// updates an environment variable
function setenv(vr, value) {
  process.env[vr] = value;
}
";

        #! The code that precedes each action script of the main system: the rule for the errors of requests
        /** An error of <tt>fetch()</tt>, its classes and the package <tt>node-fetch</tt> about a header or the address
            of a request names the reason in fixed words.  The code runs before the script, so that the script and its
            packages cannot take a reference to a function without the rule.  The tenants' programs do not get this
            code: restricted-bootstrap.js has the rule for <tt>node-fetch</tt>, and Qore's client makes their other
            requests.

            @see createPool()
        */
        const RequestErrorCode = "// The rule for the errors of requests: an error about a header or the address names the reason in fixed words
(() => {
  const headerText = 'The login of the connection, or another header of the request, has a character or a form that ' +
    'is not allowed in a request';
  const addressText = 'The address of the request is not valid, or has a user name or a password in it';
  // the error is a new one with a stack of its own.  It has neither a cause nor a code: an app knows by this that
  // nothing was sent
  const isOther = (error) => error?.name !== 'TypeError' || error.message === 'immutable';
  const cleanHeader = (error) => isOther(error) ? error : new TypeError(headerText);
  const NativeHeaders = globalThis.Headers;
  const hasInvalidHeaders = (init) => {
    try {
      new NativeHeaders(init?.headers ?? undefined);
      return false;
    } catch {
      return true;
    }
  };
  const cleanRequest = (error, input, init) => {
    // the reason that the caller gave when it stopped the request is its own
    if (isOther(error) || [input?.signal, init?.signal].some((i) => i?.aborted && i.reason === error)) return error;
    if (/^(Failed to parse URL|Request cannot be constructed from a URL|Referrer) /.test(error.message)) {
      return new TypeError(addressText);
    }
    // headers that can be read once are gone here, so the text counts too
    if (/header|ByteString/i.test(error.message) || hasInvalidHeaders(init)) return new TypeError(headerText);
    return /URL/.test(error.message) ? new TypeError(addressText) : error;
  };
  // the methods of the class get the rule where they are, so that every object has it; every error of the native method
  // becomes the text about a header, also one that the toString() of the value throws
  const guardMethods = (type) => {
    for (const name of ['append', 'set']) {
      const native = type.prototype[name];
      if (!native) continue;
      type.prototype[name] = { [name](...args) {
        try {
          return native.apply(this, args);
        } catch (error) {
          throw cleanHeader(error);
        }
      } }[name];
    }
  };
  // instanceof, and classes that extend this one, work as before
  const guardClass = (type, clean) => {
    const guarded = new Proxy(type, {
      construct(target, args, self) {
        try {
          return Reflect.construct(target, args, self);
        } catch (error) {
          throw clean(error, ...args);
        }
      },
    });
    type.prototype.constructor = guarded;
    return guarded;
  };
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async function fetch(input, init) {
    try {
      return await nativeFetch(input, init);
    } catch (error) {
      throw cleanRequest(error, input, init);
    }
  };
  globalThis.Request = guardClass(globalThis.Request, cleanRequest);
  globalThis.Response = guardClass(globalThis.Response, cleanRequest);
  guardMethods(NativeHeaders);
  globalThis.Headers = guardClass(NativeHeaders, cleanHeader);

  // the functions and the classes of node-fetch use the methods of its class Headers
  const patched = new WeakSet();
  const Module = require('module');
  const load = Module._load;
  Module._load = function (name, ...args) {
    const rv = load.call(this, name, ...args);
    if (/(^|[\\\\/])node-fetch([\\\\/]|$)/.test(name) && rv?.Headers && !patched.has(rv.Headers)) {
      patched.add(rv.Headers);
      guardMethods(rv.Headers);
    }
    return rv;
  };
})();
";

        #! The code that precedes each action script of the main system: the rule for redirects
        /** A redirect to another server (another scheme, host or port) gets no login: the headers that carry one are
            removed for the rest of the redirects, and a request that writes, which its method decides, or that would
            repeat its body there fails.  It is the rule of the bridge of the tenants' programs
            (TenantActionRunner::doRequest(), keepsCredentials()), which do not get this code.  It runs
            before the script, so that the script and its packages cannot take a reference to a function without the
            rule.

            @see createPool()
        */
        const RedirectCode = "// The rule for redirects: no login goes to another server
(() => {
  // the server only: the rest of the address can hold a login
  const message = (url, wrote) => 'The service redirected the request to another server (' + url.origin + '), so the ' +
    'request was not sent there.' +
    (wrote ? ' The first server may already have carried it out: check before you send it again.' : '') +
    ' Check the address in the connection; change it only if you know that this server belongs to the service.';
  const writes = (method) => !/^(GET|HEAD|OPTIONS|TRACE)$/i.test(method);
  const names = new Set(['host', 'cookie', 'set-cookie', 'ocp-apim-subscription-key', 'x-key']);
  // true for a header that names or authenticates the server (HTTPClient::isOriginBoundHeader()), or a proxy
  const isLogin = (name) => /token|secret|api-?key|password|auth/i.test(name) || names.has(name.toLowerCase());
  const drop = (headers, match) => {
    for (const name of Object.keys(headers || {})) {
      if (match(name)) delete headers[name];
    }
  };
  const port = (url) => url.port || (url.protocol === 'https:' ? '443' : '80');
  // true at the same server, and from http with the port 80 to https with the port 443 at the same host
  const keeps = (from, to) => from.hostname === to.hostname && (
    (from.protocol === to.protocol && port(from) === port(to)) ||
    (from.protocol === 'http:' && port(from) === '80' && to.protocol === 'https:' && port(to) === '443'));

  // fetch(): follows the redirects itself
  const nativeFetch = globalThis.fetch;
  const statuses = new Set([301, 302, 303, 307, 308]);
  const fields = ['method', 'headers', 'body', 'mode', 'credentials', 'cache', 'integrity', 'keepalive', 'signal',
    'window', 'duplex', 'referrer', 'referrerPolicy', 'priority', 'dispatcher'];
  const failed = (text) => new TypeError('fetch failed', { cause: new Error(text) });
  const follow = async (input, request, init) => {
    // the fields are read as fetch() reads them: the argument can be an object with getters, such as a Request
    const given = {};
    for (const name of fields) {
      if (init?.[name] !== undefined) given[name] = init[name];
    }
    // the body of a Request can be read once: this copy is for a redirect that repeats it
    const copy = request?.body && given.body == null ? request.clone() : undefined;
    let body = given.body ?? undefined;
    let hasBody = body !== undefined || copy !== undefined;
    let method = given.method ?? request?.method ?? 'GET';
    // also after a status that makes it a GET request, whose answer would tell that the data is written
    const wrote = writes(method);
    const headers = new Headers(given.headers ?? request?.headers);
    // the argument can be an iterator, which was read here: the first request gets what was read
    if (given.headers) given.headers = headers;
    let response = await nativeFetch(input, { ...given, redirect: 'manual' });
    let url = new URL(request ? request.url : input);
    for (let count = 0; ; ++count) {
      let location = response.headers.get('location');
      // a status such as 308 with no location is an answer
      if (!statuses.has(response.status) || !location) {
        copy?.body?.cancel().catch(() => {});
        if (count) Object.defineProperty(response, 'redirected', { value: true, configurable: true });
        return response;
      }
      response.body?.cancel().catch(() => {});
      if (count === 20) throw failed('redirect count exceeded');
      if (/[^ -~]/.test(location)) location = Buffer.from(location, 'latin1').toString('utf8');
      if (!URL.canParse(location, url)) throw failed('invalid redirect URL');
      const next = new URL(location, url);
      if (!/^https?:$/.test(next.protocol)) throw failed('URL scheme must be a HTTP(S) scheme');
      const other = !keeps(url, next);
      if (next.username || next.password) {
        if (other) throw failed('the redirect URL has user information');
        next.username = next.password = '';
      }
      const verb = method.toUpperCase();
      if ((response.status === 303 && verb !== 'GET' && verb !== 'HEAD') ||
          ((response.status === 301 || response.status === 302) && verb === 'POST')) {
        method = 'GET';
        hasBody = false;
        for (const name of [...headers.keys()]) {
          if (name.startsWith('content-')) headers.delete(name);
        }
      }
      if (other) {
        if (wrote || hasBody) throw new Error(message(next, wrote));
        for (const name of [...headers.keys()]) {
          if (isLogin(name)) headers.delete(name);
        }
      }
      if (hasBody) {
        if (copy && body === undefined) body = await copy.arrayBuffer();
        // a stream, of Node.js or of the web
        if (body[Symbol.asyncIterator]) throw failed('the body of the request can be sent only once');
      }
      url = next;
      response = await nativeFetch(next, { ...given, method, headers, body: hasBody ? body : undefined,
        signal: given.signal ?? request?.signal, redirect: 'manual' });
    }
  };
  globalThis.fetch = function fetch(input, init) {
    const request = input instanceof Request ? input : undefined;
    return (init?.redirect ?? request?.redirect ?? 'follow') === 'follow' ? follow(input, request, init)
      : nativeFetch(input, init);
  };

  // axios and other users of the package follow-redirects, whose functions get the rule when it is loaded
  const patched = new WeakSet();
  const patch = (protocol) => {
    if (!protocol || !Object.hasOwn(protocol, 'request') || patched.has(protocol)) return;
    patched.add(protocol);
    const native = protocol.request;
    protocol.request = function (input, options, callback) {
      const direct = typeof input !== 'string' && !(input instanceof URL);
      if (direct || typeof options === 'function') {
        callback = options;
        options = direct ? input : undefined;
      }
      let request;
      let left = false;
      let wrote = false;
      const rule = {
        ...options,
        beforeRedirect(target, response, source) {
          // what is given here is the address of the service also when a proxy is used
          const next = new URL(target.href);
          const other = !keeps(new URL(source.url), next);
          // the method before a status that makes it GET
          wrote ||= writes(source.method ?? target.method);
          if (other) {
            left = true;
            if (wrote || request?._requestBodyBuffers?.some((i) => i.data.length)) {
              throw new Error(message(next, wrote));
            }
            drop(target.headers, isLogin);
            delete target.auth;
          }
          options?.beforeRedirect?.(target, response, source);
          // the login of the option \"auth\", which is removed at each redirect
          if (!left && options?.auth && !target.auth) target.auth = options.auth;
          else if (left) delete target.auth;
        },
      };
      request = direct ? native.call(this, rule, callback) : native.call(this, input, rule, callback);
      return request;
    };
  };
  const Module = require('module');
  const load = Module._load;
  Module._load = function (name, ...args) {
    const rv = load.call(this, name, ...args);
    if (/(^|[\\\\/])follow-redirects([\\\\/]|$)/.test(name)) [rv, rv?.http, rv?.https].forEach(patch);
    return rv;
  };
})();
";
    }

    #! Returns the time limit set in seconds in the given environment variable, or the default
    /** An invalid value is reported on stderr and the default is used, so that the module can still be loaded
    */
    static date getEnvTimeout(string var, date default_limit) {
        *string secs = getenv(var);
        if (!secs.val()) {
            return default_limit;
        }
        if (secs !~ /^[0-9]+$/ || secs.toInt() < 1) {
            stderr.printf("TypeScriptActionInterface: ignoring %s=%y: expecting a positive number of seconds; "
                "using the default (%y)\n", var, secs, default_limit);
            return default_limit;
        }
        return seconds(secs.toInt());
    }

    #! Returns the number set in the given environment variable, which can be 0, or the default
    /** An invalid value is reported on stderr and the default is used, so that the module can still be loaded
    */
    static int getEnvNumber(string var, int default_number) {
        *string value = getenv(var);
        if (!value.val()) {
            return default_number;
        }
        if (value !~ /^[0-9]{1,9}$/) {
            stderr.printf("TypeScriptActionInterface: ignoring %s=%y: expecting a number from 0 to 999999999; "
                "using the default (%d)\n", var, value, default_number);
            return default_number;
        }
        return value.toInt();
    }

    #! Returns the module's logger
    /** Trusted code gets the process's global logger, which the host may set after the module's initialization, and
        keeps it for sandboxed callers, which DataProvider gives none (qoretechnologies/qore#6746); a sandboxed caller
        gets the logger that trusted code took last.
    */
    static *LoggerInterface getLogger() {
        if (!SandboxManager::isSandboxed()) {
            if (*LoggerInterface global_logger = DataProvider::getGlobalLogger()) {
                logger = global_logger;
                return global_logger;
            }
        }
        return logger;
    }

    static init() {
        if (initialized) {
            return;
        }
        initialized = True;

        # the module's logger is taken here, at the module's initialization: a sandboxed caller gets no global
        # logger from DataProvider and cannot set one (qoretechnologies/qore#6746), so the logger is never looked
        # up for the first time while serving sandboxed code
        bool sandboxed = SandboxManager::isSandboxed();
        *LoggerInterface global_logger = sandboxed ? NOTHING : DataProvider::getGlobalLogger();
        if (global_logger) {
            logger = global_logger;
        } else {
            LoggerLevel ll;
            if (getenv("QORE_TYPESCRIPT_ACTION_VERBOSE")) {
                #ll = LoggerLevel::LevelInfo;
                ll = LoggerLevel::LevelDebug;
            } else {
                ll = LoggerLevel::LevelWarn;
            }
            Logger console("console", ll);
            console.addAppender(new StdoutAppender());
            logger = console;
            # only trusted code sets the process's global logger
            if (!sandboxed) {
                DataProvider::setGlobalLogger(console);
            }
        }

        {
            # make sure that any calls to create data providers do not result in static initialization
            DataProvider::deferStaticInitialization();
            on_exit DataProvider::restoreStaticInitialization();

            string cwd = getcwd();

            # initialize master TypeScript action script first; the process environment is read rather than ENV,
            # which holds the environment of the process when it started, so that a process can decide not to load
            # the app catalogue after it has started (ex: a data provider index worker indexing other providers)
            if ((*string script_path = getenv("QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT")).val()) {
                if (!absolute_path(script_path)) {
                    script_path = cwd + DirSep + script_path;
                }
                # Keep the catalogue base for the full load after the pool has been created.
                *string saved_dir = _app_script_dir;
                on_exit _app_script_dir = saved_dir;
                _app_script_dir = dirname(script_path);

                *JavaScriptProgramPool master = createPool(script_path, cwd,
                    \TypeScriptActionInterfacePriv::registerApp());
                if (!master) {
                    return;
                }
                TypeScriptActionInterfacePriv::master = master;

                # Register the module's apps pending from the data index for lazy,
                # on-demand loading (see design/lazy-app-loading.md).  If the index is
                # not yet available (e.g. while `qctl update-index` builds it), no apps
                # are registered here and the DPO_DisableOnDemandInitialization path
                # below performs a full load instead.
                string apps_dir = dirname(script_path) + DirSep + "apps";
                if (is_dir(apps_dir)) {
                    # `qctl update-index` turns off on-demand init to enumerate every
                    # provider; in that mode load all apps so they (incl. any new ones)
                    # are indexed and the dir map is (re)written.  Otherwise register
                    # apps pending from the data index; if that yields nothing (no index
                    # or dir map yet) fall back to a full load.
                    if ((DataProvider::getOptions() & DPO_DisableOnDemandInitialization)
                        || !TsaiProcessState::Internal.registerPendingAppsFromIndex(apps_dir)) {
                        TypeScriptActionInterfacePriv::loadAllAppsFromDir(apps_dir);
                    }
                }
            }

            *string scripts = getenv("QORE_TYPESCRIPT_ACTION_SCRIPTS");
            if (scripts.val()) {
                map createPool($1, cwd, \TypeScriptActionInterfacePriv::registerApp()), scripts.split(":");
            }
        }

        if ((*string scripts = getenv("QORE_TYPESCRIPT_ACTION_TEST_SCRIPTS")).val()) {
            # initialize all apps in advance when running tests
            DataProvider::addOptions(DPO_DisableOnDemandInitialization);
            DataProvider::checkStaticInit();

            IgnoreDuplicateAppHelper idah();

            string cwd = getcwd();
            map createPool($1, cwd, \TypeScriptActionInterfacePriv::runTests()), scripts.split(":");
        }

        int opts = DataProvider::getOptions();
        if (opts & DPO_DisableOnDemandInitialization) {
            TsaiProcessState::Internal.initAllApps(opts & DPO_EnableOnDemandActions ? False : True);
        }
    }

    #! Returns the default code for the programs of the given action script
    /** @param path the path of the script, the value of \c __filename
        @param dir the directory of the script, the value of \c __dirname

        @return the code that precedes the script's source in each of its programs

        The values are part of the code, so every program of the pool has its own script's values even when
        programs of other scripts are created at the same time in other threads
    */
    static string getDefaultCode(string path, string dir) {
        return sprintf("const __filename = %s;\nconst __dirname = %s;\n", make_json(path), make_json(dir))
            + DefaultCode;
    }

    #! Returns the master pool, if any
    static *JavaScriptProgramPool getMaster() {
        return master;
    }

    #! Loads an app that the master catalogue loads from its directory into another program of the master's pool
    /** The programs that are made from a pool with \c createProgramForPool() run only the catalogue's
        \c registerAppActions(), and the master catalogue loads its apps only on demand, with \c loadAppFromPath():
        such a program has none of these apps until one is loaded into it.  The app is loaded in pool clone mode, as
        for the program of a tenant (see TenantActionRunner), so no process-wide registry is changed.

        @param pool the pool that \a pgm was made from
        @param pgm a program of \a pool
        @param app the name of the app; a call that is no app's has none

        @return the calls of the app in \a pgm by their keys, or @ref nothing if \a pool is not the master's, or
        there is no app or it is not loaded from a directory
    */
    static *hash<string, code> loadAppIntoPoolProgram(JavaScriptProgramPool pool, JavaScriptProgram pgm,
            *string app) {
        if (!app) {
            return;
        }
        *string path = TsaiProcessState::app_load_paths{app};
        if (!path || pool != master) {
            return;
        }
        PoolCloneModeHelper clone_helper();
        pgm.getGlobal().exports.actionsCatalogue.loadAppFromPath(TsaiProcessState::CloneApi, path);
        return PoolCloneModeHelper::getClosures() ?? {};
    }

    #! Creates a pool and returns the pool if created
    static *JavaScriptProgramPool createPool(string path, string cwd, code init) {
        try {
            if (!absolute_path(path)) {
                path = cwd + DirSep + path;
            }
            string dir = dirname(path);
            *string saved_dir = _app_script_dir;
            on_exit _app_script_dir = saved_dir;
            _app_script_dir = dir;
            JavaScriptProgramPool pool(getDefaultCode(path, dir) + RequestErrorCode + RedirectCode
                + File::readTextFile(path), path, init);
            pstore{TsaiProcessState::Internal.poolUniqueHash(pool)} = pool;
            TsaiProcessState::Internal.clearDiscoverySourceFailure(path);
            return pool;
        } catch (hash<ExceptionInfo> ex) {
            TsaiProcessState::Internal.reportDiscoverySourceFailure(path, ex);
            TSAI::error("Error loading TypeScript action script %y: %s", path, TSAI::getExceptionText(ex));
        }
    }

    #! Load a single app's implementation on demand via the master catalogue
    /** The master catalogue (now lightweight — it does not eagerly import all apps)
        loads only the requested app's JS from its directory and registers it.
    */
    static *string loadAppFromPath(string app_path) {
        if (!master) {
            throw "APP-REGISTRATION-ERROR", sprintf("Cannot load pending app from %y: no master "
                "catalogue is loaded", app_path);
        }
        JavaScriptObject global = TsaiProcessState::Internal.poolGetProgram(master).getGlobal();
        # the JS catalogue returns the loaded app's name
        return global.exports.actionsCatalogue.loadAppFromPath(TsaiProcessState::Api, app_path);
    }

    #! Eagerly load and register every curated app under the given directory
    /** Fallback used when the data index / app-dir map is not available (e.g. while
        <tt>qctl update-index</tt> builds the index): the apps cannot be registered pending,
        so load them all so they can be enumerated/indexed.  Each curated app (see
        the catalogue's \c getNewAppDirs()) is loaded through the master catalogue
        (\c require() in the master program, not a separate pool) and registered with
        \c registerApp(); any pending action initialization is completed later by
        @ref TypeScriptActionInterface::TypeScriptActionInterface::initAllApps()
        "initAllApps()" when \c DPO_DisableOnDemandInitialization is set.  As a side
        effect a changed directory <-> app-name map is written next to the app directory
        so that subsequent runtime starts can register apps pending from the index
        without loading them (the app directory name is not derivable from the app
        name).
    */
    static loadAllAppsFromDir(string apps_dir) {
        if (!master) {
            throw "APP-REGISTRATION-ERROR", "Cannot load apps: no master catalogue is loaded";
        }
        # load only the catalogue's curated NEW_APPS directories, not every
        # subdirectory under apps/ (which can include unrelated or work-in-progress
        # apps that are deliberately excluded from the catalogue)
        JavaScriptObject global = TsaiProcessState::Internal.poolGetProgram(master).getGlobal();
        *list<auto> dirs = global.exports.actionsCatalogue.getNewAppDirs();
        hash<string, string> dirmap;
        foreach string dname in (dirs) {
            string app_path = apps_dir + DirSep + dname;
            try {
                *string name = loadAppFromPath(app_path);
                if (name.val()) {
                    dirmap{dname} = name;
                    # restricted programs for tenants load the app from its directory, as for an app registered
                    # from the index (TenantActionRunner, qoretechnologies/qore#6845)
                    bool moved = TsaiProcessState::app_load_paths{name} != app_path;
                    TsaiProcessState::app_load_paths{name} = app_path;
                    TenantAppStatuses::note(name, dname, moved);
                }
            } catch (hash<ExceptionInfo> ex) {
                TSAI::error("Failed to load app from %y: %s: %s", app_path, ex.err, ex.desc);
            }
        }
        if (dirmap) {
            string map_file = dirname(apps_dir) + DirSep + TypeScriptActionInterface::AppDirMapFile;
            try {
                string map_data = make_yaml(dirmap);
                # Packages can ship this generated map in a read-only catalogue directory.
                # Preserve identical maps instead of opening an installed resource for writing.
                if (TypeScriptActionInterfacePriv::hasData(map_file, map_data)) {
                    return;
                }
                TypeScriptActionInterfacePriv::replaceFile(map_file, map_data);
            } catch (hash<ExceptionInfo> ex) {
                TSAI::error("Failed to write app-dir map %y: %s: %s", map_file, ex.err, ex.desc);
            }
        }
    }

    #! Reads the map of a catalogue's app directories: directory name -> app name
    /** A map that cannot be read or parsed, or that is not a hash of app names, is logged and counts as no map: the
        apps are then loaded from their directories, and the complete load writes the map anew.  Without this, such a
        map would keep the module from loading in every process until somebody removes it.

        Any other error is raised, such as the one of a thread that was cancelled, as it says nothing about the map

        @return @ref nothing if there is no map that can be used
    */
    static *hash<string, string> readAppDirMap(string map_file) {
        if (!hstat(map_file)) {
            return;
        }
        string reason;
        try {
            auto dirmap = parse_yaml(ReadOnlyFile::readTextFile(map_file));
            if (dirmap.typeCode() == NT_HASH && dirmap
                && !(select dirmap.iterator(), $1.typeCode() != NT_STRING || !$1.val())) {
                return cast<hash<string, string>>(map {$1.key: $1.value}, dirmap.pairIterator());
            }
            reason = "it is not a hash of app names";
        } catch (hash<ExceptionInfo> ex) {
            if (!inlist(ex.err, MapReadErrors + MapParseErrors)) {
                rethrow;
            }
            reason = ex.err + ": " + ex.desc;
        }
        TSAI::warn("Ignoring the app-dir map %y, which cannot be used: %s", map_file, reason);
    }

    #! Returns True if a file can be read and has exactly the given data
    private static bool hasData(string path, string file_data) {
        if (!is_readable(path)) {
            return False;
        }
        try {
            # the bytes are compared, as a damaged file can have some that are no text
            return ReadOnlyFile::readBinaryFile(path) == binary(file_data);
        } catch (hash<ExceptionInfo> ex) {
            if (!inlist(ex.err, MapReadErrors)) {
                rethrow;
            }
        }
        return False;
    }

    #! Replaces a file, or creates it, so that other processes read the previous data or the new data, never a part
    /** The data is written to a new file in the same directory, which then takes the file's name; if that fails, the
        file is left as it was and the new one is removed.

        Only if the permissions do not allow a new file in the directory, and the file exists and can be written, the
        data is written to the file itself; another process can then read a part of it.  This is decided before
        anything is written, and never for another error: a full disk must not cost the previous data.
    */
    private static replaceFile(string path, string file_data) {
        string new_path = path + "." + UUID::get();
        {
            File f();
            if (f.open(new_path, O_CREAT | O_EXCL | O_WRONLY, 0644)) {
                int err = errno();
                if ((err == EACCES || err == EPERM || err == EROFS) && is_writable(path)) {
                    f.open2(path, O_WRONLY | O_TRUNC);
                    TypeScriptActionInterfacePriv::writeAndClose(f, file_data, path);
                    return;
                }
                throw "FILE-OPEN2-ERROR", sprintf("cannot create %y: %s", new_path, strerror(err)), err;
            }
            on_error unlink(new_path);
            # the data must be on the disk before the name leads to it
            TypeScriptActionInterfacePriv::writeAndClose(f, file_data, new_path);
        }
        on_error unlink(new_path);
        rename(new_path, path);
    }

    #! Writes data to an open file, waits until it is on the disk, and closes the file
    /** A file system can report a full disk only when the data is synchronized or the file is closed; File::sync() and
        File::close() return this error and raise no exception, unlike File::write()

        A file system that does not support the synchronization reports nothing about the data: this is not an error,
        as no file could ever be written there otherwise (see @ref SyncNotSupported)

        @throw FILE-WRITE-ERROR the data could not be written
        @throw FILE-SYNC-ERROR the data may not be on the disk
        @throw FILE-CLOSE-ERROR the file could not be closed without an error
    */
    private static writeAndClose(File f, string file_data, string path) {
        f.write(file_data);
        if (f.sync()) {
            int err = errno();
            if (!inlist(err, SyncNotSupported)) {
                throw "FILE-SYNC-ERROR", sprintf("cannot write %y to the disk: %s", path, strerror(err)), err;
            }
        }
        if (f.close()) {
            int err = errno();
            throw "FILE-CLOSE-ERROR", sprintf("cannot close %y: %s", path, strerror(err)), err;
        }
    }

    #! Register a dynamic JavaScript file
    /** The app is registered and initialized; the registration is complete or has no effect (qore#8389): if it
        fails, also after the master catalogue registered an app or when the app cannot be initialized, the apps that
        it registered are deregistered, the previous versions of the apps that it replaced are registered again from
        their directories, which are kept until the registration succeeds, as pending apps that are initialized when
        first used, the discovery inventory of the apps is restored and the failures that it reported are not
        retained, before the error is raised; the directory of the new source is removed.
    */
    static *list<string> processDynamicJavaScriptAppFile(string base_dir, data fdata, *bool replace) {
        if (!master) {
            throw "APP-REGISTRATION-ERROR", "Cannot register dynamic app, as there is no master app in place";
        }
        on_error rethrow "APP-REGISTRATION-ERROR";

        string dir = TypeScriptActionInterfacePriv::writeDynamicAppDir(base_dir, fdata);
        # the directory of the source is removed unless it was moved to the app's directory
        bool moved;
        on_exit if (!moved) {
            TypeScriptActionInterfacePriv::removeDynamicAppDir(dir);
        }
        # True while the new version's directory is in the place of the app's directory
        bool installed;

        DynamicAppContextHelper dach(base_dir, replace);
        *list<string> rv;
        *string new_dir;
        # the directory that was in the place of the app's directory (the previous version's), moved aside
        *string prev_dir;
        try {
            JavaScriptObject global = TsaiProcessState::Internal.poolGetProgram(master).getGlobal();
            # call the master app's dynamic registration method
            global.exports.actionsCatalogue.registerCustomApp(
                TsaiProcessState::Api, dir
            );
            rv = DynamicAppContextHelper::getApps();
            if (rv.size() > 1) {
                throw "REGISTER-APP-ERROR", sprintf("More than one dynamic app included in file: %y", rv);
            }
            if (rv) {
                # the app's directory is named after the app; getDynamicAppDir() refuses a name that is not a single
                # path component, before the name is used in any filesystem operation
                new_dir = getDynamicAppDir(base_dir, rv[0]);
                # a directory in its place is moved aside in the same directory, and moved back if the new one
                # cannot take its place
                if (hstat(new_dir)) {
                    string aside = sprintf("%s/.%s.previous", base_dir, UUID::get());
                    rename(new_dir, aside);
                    prev_dir = aside;
                }
                move_path(dir, new_dir);
                moved = True;
                installed = True;
                # the app is initialized in the registration: if it cannot be, the registration is undone; a
                # registration that its initialization makes is not part of this one
                DynamicAppContextSuspendHelper dacsh();
                TsaiProcessState::Internal.initApp(rv[0]);
            }
        } catch (hash<ExceptionInfo> ex) {
            list<string> errs = ();
            if (installed) {
                # the new version's directory is removed; the previous version's takes its place again below
                try {
                    remove_path(new_dir);
                    installed = False;
                } catch (hash<ExceptionInfo> ex1) {
                    errs += sprintf("the directory %y of the new version could not be removed: %s: %s", new_dir,
                        ex1.err, ex1.desc);
                }
            }
            if (prev_dir) {
                if (installed) {
                    errs += sprintf("the directory of the previous version is kept in %y", prev_dir);
                } else {
                    try {
                        rename(prev_dir, new_dir);
                        remove prev_dir;
                    } catch (hash<ExceptionInfo> ex1) {
                        errs += sprintf("the directory of the previous version could not be moved back to %y; it is "
                            "kept in %y: %s: %s", new_dir, prev_dir, ex1.err, ex1.desc);
                    }
                }
            }
            # the previous version is not registered again from the new version's directory
            if (installed && DynamicAppContextHelper::getReplaced(){rv[0]} == new_dir) {
                DynamicAppContextHelper::addReplaced(rv[0], NOTHING);
            }
            errs += TypeScriptActionInterfacePriv::rollbackDynamicRegistration() ?? ();
            if (errs) {
                throw ex.err, sprintf("%s; the registration could not be undone completely: %s", ex.desc,
                    foldl $1 + "; " + $2, errs), ex.arg;
            }
            rethrow;
        }

        # the registration succeeded: the failures that it reported are retained
        TypeScriptActionInterfacePriv::retainDynamicFailures();
        # the directories of the previous versions are removed
        if (prev_dir) {
            TypeScriptActionInterfacePriv::removeDynamicAppDir(prev_dir);
        }
        foreach hash<auto> i in ((DynamicAppContextHelper::getReplaced() ?? {}).pairIterator()) {
            if (i.value && i.value != new_dir && hstat(i.value)) {
                TypeScriptActionInterfacePriv::removeDynamicAppDir(i.value);
            }
        }
        return rv;
    }

    #! Registers one app of a catalogue's custom apps, or leaves it out if its registration fails
    /** The custom apps of an installation (\c CUSTOM_APPS_DIR) are not part of the catalogue: an app that cannot be
        loaded or registered must not take the catalogue's other apps with it.  The app is registered with all of
        its actions or not at all: if the registration fails, also after the app or some of its actions were
        registered, what it registered is removed again, the discovery inventory is restored and the error is logged.

        Every other program of the same pool, also one for a tenant, leaves out the apps that the pool's first program
        left out: an app that was refused as its name was taken would otherwise give its functions to the app that has
        the name.

        @param folder the folder of the app
        @param register the function that registers the app with the interface of the catalogue; it raises the error
        of an app that could not be loaded

        @throw THREAD-CANCELLED PROGRAM-INTERRUPTED SANDBOX-TIMEOUT SANDBOX-MEMORY-LIMIT STACK-LIMIT-EXCEEDED the
        registration was stopped, also by a limit of the caller (see isStopped()); this is no error of the app
    */
    static registerOrSkipApp(string folder, JavaScriptObject register) {
        string key = TypeScriptActionInterfacePriv::getSkippedKey(folder, register);
        if (!TypeScriptActionInterfacePriv::isFirstProgram(register)) {
            TypeScriptActionInterfacePriv::registerAgain(key, "custom app in " + make_json(folder), register);
            return;
        }
        DynamicAppContextHelper dach();
        try {
            register.callAsFunctionArgs();
        } catch (hash<ExceptionInfo> ex) {
            defer_thread_cancel(\TypeScriptActionInterfacePriv::rollbackCustomApp());
            if (TypeScriptActionInterfacePriv::isStopped(ex)) {
                rethrow;
            }
            TypeScriptActionInterfacePriv::addSkippedApp(key);
            TSAI::error("The custom app in %y is skipped, as it cannot be registered; the other apps are not "
                "affected: %s", folder, TypeScriptActionInterfacePriv::getAppErrorLine(ex));
            return;
        }
        TypeScriptActionInterfacePriv::retainDynamicFailures();
    }

    #! Registers one app of a catalogue that another module provides, or leaves it out if its registration fails
    /** The module of the app can be missing or broken, which must not take the catalogue's other apps with it
        (qoretechnologies/qore#10091).  If the app cannot be registered, what this module keeps of it is removed again,
        the error is logged once, and it is recorded for
        @ref DataProvider::DataProviderActionCatalog::getInitializationFailures()
        "DataProviderActionCatalog::getInitializationFailures()".  The discovery inventory still has the app and its
        actions, so that a qualification of the catalogue finds them missing.  The name is free for a custom app.

        If the app was registered and one of its actions fails, the app stays, and the failure is the action's.

        As for a custom app, every other program of the same pool leaves out the apps that the pool's first program left
        out: the functions of the app would otherwise be used for a custom app that has the name.

        @param name the name of the app
        @param register the function that registers the app with the interface of the catalogue

        @throw THREAD-CANCELLED PROGRAM-INTERRUPTED SANDBOX-TIMEOUT SANDBOX-MEMORY-LIMIT STACK-LIMIT-EXCEEDED the
        registration was stopped, also by a limit of the caller (see isStopped()); this is no error of the app
    */
    static registerOrSkipExistingApp(string name, JavaScriptObject register) {
        string key = TypeScriptActionInterfacePriv::getSkippedKey("existing:" + name, register);
        if (!TypeScriptActionInterfacePriv::isFirstProgram(register)) {
            TypeScriptActionInterfacePriv::registerAgain(key, "app " + make_json(name), register);
            return;
        }
        DynamicAppContextHelper dach();
        try {
            register.callAsFunctionArgs();
        } catch (hash<ExceptionInfo> ex) {
            bool registered = defer_thread_cancel(\TypeScriptActionInterfacePriv::undoExistingApp());
            if (TypeScriptActionInterfacePriv::isStopped(ex)) {
                rethrow;
            }
            TypeScriptActionInterfacePriv::retainDynamicFailures();
            if (registered) {
                TSAI::error("The app %y is registered without all of its actions; the other apps are not affected: %s",
                    name, TypeScriptActionInterfacePriv::getAppErrorLine(ex));
                return;
            }
            TypeScriptActionInterfacePriv::addSkippedApp(key);
            {
                AutoLock al(skipped_lck);
                skipped_existing_apps{name} = <ExceptionInfo>{"err": ex.err, "desc": ex.desc};
            }
            TypeScriptActionInterfacePriv::reportSkippedExistingApps();
            TSAI::error("The app %y is left out, as it cannot be registered; the other apps are not affected: %s", name,
                TypeScriptActionInterfacePriv::getAppErrorLine(ex));
            return;
        }
        TypeScriptActionInterfacePriv::retainDynamicFailures();
    }

    #! Returns the key of an app in @ref skipped_apps
    private static string getSkippedKey(string id, JavaScriptObject register) {
        hash<auto> info = TsaiProcessState::Internal.poolGetPoolInfo(register.getProgram());
        return TsaiProcessState::Internal.poolUniqueHash(info.pool) + ":" + id;
    }

    #! Returns @ref True for the first program of a pool, whose registrations are made for the process
    private static bool isFirstProgram(JavaScriptObject register) {
        return !_pool_clone_mode && TsaiProcessState::Internal.poolGetPoolInfo(register.getProgram()).first;
    }

    #! Records that the first program of a pool left out an app
    private static addSkippedApp(string key) {
        AutoLock al(skipped_lck);
        skipped_apps{key} = True;
    }

    #! Registers an app in a later program of a pool, unless the first program left it out
    /** @param key the key of the app in @ref skipped_apps
        @param what the app for the log
        @param register the function that registers the app
    */
    private static registerAgain(string key, string what, JavaScriptObject register) {
        {
            AutoLock al(skipped_lck);
            if (skipped_apps{key}) {
                return;
            }
        }
        try {
            register.callAsFunctionArgs();
        } catch (hash<ExceptionInfo> ex) {
            if (TypeScriptActionInterfacePriv::isStopped(ex)) {
                rethrow;
            }
            TSAI::error("The %s is left out of a program of its catalogue: %s", what,
                TypeScriptActionInterfacePriv::getAppErrorLine(ex));
        }
    }

    #! Undoes the registration of a custom app
    private static rollbackCustomApp() {
        TypeScriptActionInterfacePriv::rollbackDynamicRegistration();
        # the removal of a custom app with the name of an existing app that was left out removed that app's failure, too
        TypeScriptActionInterfacePriv::reportSkippedExistingApps();
    }

    #! Undoes the registration of an app that another module provides
    /** @return @ref True if the app is registered, and stays
    */
    private static bool undoExistingApp() {
        *list<string> apps = DynamicAppContextHelper::getApps();
        if (!apps) {
            # refused before anything was registered, as when another app has the name: that app keeps its inventory
            TsaiProcessState::Internal.restoreDynamicInventory(DynamicAppContextHelper::getInventory() ?? {});
            return False;
        }
        bool registered = False;
        foreach string name in (apps) {
            if (!TsaiProcessState::Internal.undoExistingApp(name)) {
                registered = True;
            }
        }
        return registered;
    }

    #! Reports the failures of the existing apps that were left out, where the catalogue has none
    private static reportSkippedExistingApps() {
        hash<string, hash<ExceptionInfo>> apps;
        {
            AutoLock al(skipped_lck);
            apps = skipped_existing_apps;
        }
        foreach hash<auto> i in (apps.pairIterator()) {
            if (!(select DataProviderActionCatalog::getInitializationFailures((i.key,)), !$1.action)) {
                DataProviderActionCatalog::reportInitializationFailure("app", i.key, NOTHING, i.value,
                    TsaiProcessState::Internal.getModulePath());
            }
        }
    }

    #! Returns @ref True if the error means that the registration was stopped, so that it is no error of the app
    /** A stop is a cancelled thread, an interrupted program, or a limit of a sandbox: any code of
        TsaiProcessState::StopErrors.  A limit is that of the caller, whose call ends with it; the app is not left out
        for the callers after it, as an app that is left out is never tried again.  This differs from the start of a
        lazy app, where a limit counts as a failure of the app, as a failed app is tried again.  The stack limit is
        Qore's limit of the caller's thread: the app's own JavaScript recursion ends with a JavaScript error.  Whose
        stack used up the rest cannot be told, so it counts as the caller's, too.

        The text of the error does not count, as the app chooses it.  An app cannot choose the code: an error out of
        JavaScript has the code \c JAVASCRIPT-EXCEPTION
    */
    private static bool isStopped(hash<ExceptionInfo> ex) {
        return thread_cancelled() || inlist(ex.err, TsaiProcessState::StopErrors);
    }

    #! Returns the code and the first line of an app's error for the log, without the source text of the app
    /** The text of a syntax error goes on with the line of the file, which can be the whole file of a bundled app
    */
    private static string getAppErrorLine(hash<ExceptionInfo> ex) {
        string line = TSAI::getErrorLine(ex);
        return line.size() > MaxAppErrorSize ? line.substr(0, MaxAppErrorSize) + "..." : line;
    }

    #! Writes the source of a dynamic app to a new directory below the given directory; returns the new directory
    private static string writeDynamicAppDir(string base_dir, data fdata) {
        string dir = sprintf("%s/%s", base_dir, UUID::get());
        # make the folder if necessary
        mkdir_ex(dir, 0755, True);
        on_error TypeScriptActionInterfacePriv::removeDynamicAppDir(dir);
        File f();
        f.open2(dir + "/index.js", O_CREAT | O_WRONLY | O_TRUNC, 0644);
        f.write(fdata);
        return dir;
    }

    #! Removes a directory of a dynamic app; an error is logged
    private static removeDynamicAppDir(string dir) {
        try {
            remove_path(dir);
        } catch (hash<ExceptionInfo> ex) {
            TSAI::error("TypeScriptActionInterface: cannot remove directory %y: %s: %s", dir, ex.err, ex.desc);
        }
    }

    #! Retains the failures that the dynamic registration of the current thread reported (qore#8389)
    private static retainDynamicFailures() {
        foreach hash<auto> f in (DynamicAppContextHelper::getFailures()) {
            DataProviderActionCatalog::reportInitializationFailure(f.kind, f.app, f.action, f.ex, f.module_context);
        }
    }

    #! Undoes the dynamic registration of the current thread, which failed (qore#8389)
    /** The apps that it registered are deregistered, with their directories kept, the previous versions of the apps
        that it replaced are registered again from their directories and the discovery inventory of the apps that it
        changed is restored; does not throw

        @return the errors that prevented the registration from being undone completely, which are also logged
    */
    private static *list<string> rollbackDynamicRegistration() {
        list<string> errs = ();
        foreach string name in (DynamicAppContextHelper::getApps()) {
            try {
                TsaiProcessState::Internal.deregisterFailedDynamicApp(name);
            } catch (hash<ExceptionInfo> ex) {
                errs += sprintf("app %y could not be deregistered: %s: %s", name, ex.err, ex.desc);
            }
        }
        hash<string, hash<auto>> inventory = DynamicAppContextHelper::getInventory() ?? {};
        foreach hash<auto> i in ((DynamicAppContextHelper::getReplaced() ?? {}).pairIterator()) {
            try {
                if (!i.value) {
                    throw "APP-REGISTRATION-ERROR", "its directory is not in place to register it from";
                }
                TypeScriptActionInterfacePriv::restoreDynamicApp(i.key, i.value);
            } catch (hash<ExceptionInfo> ex) {
                errs += sprintf("the previous version of app %y could not be registered again: %s: %s", i.key,
                    ex.err, ex.desc);
                # the app is not registered: it has no inventory
                inventory{i.key} = {"exists": False, "batch": False};
            }
        }
        try {
            TsaiProcessState::Internal.restoreDynamicInventory(inventory);
        } catch (hash<ExceptionInfo> ex) {
            errs += sprintf("the discovery inventory could not be restored: %s: %s", ex.err, ex.desc);
        }
        foreach string err in (errs) {
            TSAI::error("TypeScriptActionInterface: undoing a failed dynamic app registration: %s", err);
        }
        return errs ?: NOTHING;
    }

    #! Registers the previous version of a dynamic app again from its directory (qore#8389)
    /** The source is registered from a new directory, as when it was first registered: the master catalogue loads
        the source of a directory once, so a version loaded from the app's own directory before could be registered
        in its place; the app's directory stays the one given.
    */
    private static restoreDynamicApp(string name, string path) {
        string base_dir = dirname(path);
        string dir = TypeScriptActionInterfacePriv::writeDynamicAppDir(base_dir,
            File::readBinaryFile(path + "/index.js"));
        on_exit TypeScriptActionInterfacePriv::removeDynamicAppDir(dir);

        DynamicAppContextHelper dach(base_dir);
        try {
            JavaScriptObject global = TsaiProcessState::Internal.poolGetProgram(master).getGlobal();
            global.exports.actionsCatalogue.registerCustomApp(TsaiProcessState::Api, dir);
            *list<string> apps = DynamicAppContextHelper::getApps();
            if (apps != (name,)) {
                throw "APP-REGISTRATION-ERROR", sprintf("its directory %y registered %y", path, apps);
            }
        } catch (hash<ExceptionInfo> ex) {
            foreach string app in (DynamicAppContextHelper::getApps()) {
                try {
                    TsaiProcessState::Internal.deregisterFailedDynamicApp(app);
                } catch (hash<ExceptionInfo> ex1) {
                    TSAI::error("TypeScriptActionInterface: cannot deregister app %y: %s: %s", app, ex1.err,
                        ex1.desc);
                }
            }
            rethrow;
        }
        TypeScriptActionInterfacePriv::retainDynamicFailures();
        TSAI::info("Registered the previous version of dynamic app %y again from %y", name, path);
    }

    #! Returns the directory of a dynamic app below the given custom apps directory
    /** @throw APP-ERROR the app name is not a single path component (see
        TypeScriptActionInterface::checkDynamicAppName())
    */
    static string getDynamicAppDir(string dir, string name) {
        TypeScriptActionInterface::checkDynamicAppName(name);
        return sprintf("%s/%s", dir, name);
    }

    #! Returns the first available JavaScriptProgramPool from the program store
    static *JavaScriptProgramPool getFirstPool() {
        foreach hash<auto> i in (pstore.pairIterator()) {
            return i.value;
        }
    }

    static private registerApp(JavaScriptProgram pgm) {
        JavaScriptObject global = pgm.getGlobal();
        if (!global.exports.actionsCatalogue) {
            throw "JAVASCRIPT-INIT-ERROR", sprintf("No 'actionsCatalogue' property exists on "
                "'exports'; known properties: %y", global.exports.getPropertyList());
        }
        global.exports.actionsCatalogue.registerAppActions(
            TsaiProcessState::Api
        );
    }

    static private runTests(JavaScriptProgram pgm) {
        auto v = pgm.getGlobal().exports.qtester.run(
            TsaiProcessState::TestApi, _app_script_dir
        );
        auto rv;
        if (v instanceof JavaScriptPromise) {
            v.then(sub (auto val) {
                rv.result = val;
            }, sub (auto e) {
                rv.error = e;
            });
            v.wait();
        } else {
            rv = v;
        }
    }
}
#! The process-wide state of the module that its own code uses for every caller
/** The class is not public: code that imports the module cannot name it, so sandboxed code can neither read nor
    change the state, which holds the host's configuration and the calls of the apps that trusted code registered
    (qoretechnologies/qore#6749).  The public API of
    @ref TypeScriptActionInterface::TypeScriptActionInterface "TypeScriptActionInterface" that gives the state out
    refuses code that is sandboxed or acts for sandboxed code; the module's own code, which serves sandboxed callers
    too, uses this class.
*/
class TsaiProcessState {
    private:internal {
        #! Starts the process server in a thread of the module, which no code of a caller governs; see waitForServer()
        static *code server_start = TsaiProcessState::initServerStart();
    }

    public {
        #! The option with which the module creates a client that it finishes itself
        /** Not given to \c RestClient; see TypeScriptAppRestClient::finishCreated()
        */
        const FinishClient = "tsai_finish_client";

        #! The errors that stop the running code whatever it does: a cancellation, an interruption, a limit of a sandbox
        const StopErrors = (
            "THREAD-CANCELLED", "PROGRAM-INTERRUPTED", "SANDBOX-TIMEOUT", "SANDBOX-MEMORY-LIMIT",
            "STACK-LIMIT-EXCEEDED",
        );

        #! The interface that the JavaScript app catalogues register their apps with
        /** @see TypeScriptActionInterface::getInterface()
        */
        /** Its calls are the unchecked implementations of the module (see setInternal()): a catalogue's
            registrations are made by trusted code, also when an app is loaded on demand for any caller
        */
        static hash<string, code> Api;

        #! The interface given to the restricted programs of tenants (TenantActionRunner::buildProgram())
        /** Its calls register only while the program is built, in pool clone mode, where they capture the program's
            own functions and change no process-wide state; a call made outside clone mode, by catalogue code that
            kept the interface, is refused (qoretechnologies/qore#7185)
        */
        static hash<string, code> CloneApi;

        #! The unchecked implementations of the module's checked public methods, for the module's own code
        /** Set by the classes that declare them, with call references to their \c private:internal methods, when
            the module is loaded (see setInternal()); the public methods refuse code that is sandboxed or acts for
            sandboxed code (qoretechnologies/qore#6749)
        */
        static hash<string, code> Internal;

        #! The interface that the JavaScript app tests use
        /** @see TypeScriptActionInterface::getTestInterface()
        */
        static hash<string, code> TestApi = {
            "createConnection": \TypeScriptActionInterface::TypeScriptActionInterface::createConnection(),
            "execAppAction": \TypeScriptActionInterface::TypeScriptActionInterface::execAppAction(),
        };

        #! Set if server mode is active
        static JavaScriptThreadProcessPool server;

        #! On-demand server flag
        static bool on_demand;

        #! Set when the process ends (see exitHook()): the server is not started again
        static bool process_ending;

        #! Set when the process ends if the server was running then, or a start of it was under way (see exitHook())
        static bool server_at_end;

        #! The number of servers that shutdownServer() is deleting, after it has released the server lock
        /** No server is started while one is being deleted: the deletion ends every proxy of the process, also those
            of a server started meanwhile (see startServerIntern())
        */
        static int server_closing = 0;

        #! The process in which @ref server_closing was raised: a child process created with \c fork() during a
        #! deletion does not delete that server (see closingCount())
        static int closing_pid;

        #! The child process created with \c fork() that started @ref server, or is starting it; set and read with
        #! @ref child_lock held (see exitHook())
        static int server_pid;

        #! Orders the start of a server in a child process created with \c fork() and the end of that process
        /** Taken only in a child process (never in the process that loaded the module), for two steps on each side:
            a start notes its process and reads @ref process_ending, the exit hook sets @ref process_ending and reads
            @ref server_pid; so either the start sees the end, or the hook sees the start
        */
        static Mutex child_lock();

        #! Signalled with the server lock held when @ref server_closing becomes 0
        static Condition closing_cond();

        #! Test hook called in debug mode by shutdownServer() with the server lock held, each time before it waits for
        #! the deletion of a server in another thread (see
        #! TypeScriptActionInterface::TypeScriptActionInterface::setTestServerShutdownWaitHook())
        static *code test_shutdown_wait_hook;

        #! Test hook: called in debug mode by exitHook() before it takes the locks (see
        #! TypeScriptActionInterface::TypeScriptActionInterface::setTestServerEndHook())
        static *code test_end_hook;

        #! Test hook: called in debug mode by a start of the server and by the callers that wait for it (see
        #! TypeScriptActionInterface::TypeScriptActionInterface::setTestServerStartHook())
        static *code test_start_hook;

        #! The process whose state this is: a child process created with \c fork() has another PID (see exitHook())
        static int owner_pid = getpid();

        #! Protects the state of the start in the module's own thread; no call of an app needs it
        static Mutex start_lock();

        #! Woken when the start has ended
        static Condition start_cond();

        #! True while the module's own thread starts the server
        static bool start_running = False;

        #! The number of the last start
        static int start_no = 0;

        #! The process of the last start
        static int start_pid = 0;

        #! The process that loaded the module; see markServerEnd()
        static int start_owner_pid = getpid();

        #! Orders the first call and the end of a child process created with \c fork(); see markServerEnd()
        /** @ref start_pid is set there with this lock held in addition to @ref start_lock.  Taken only in a child
            process, so that no child gets it from the process that loaded the module while a thread of that process has
            it
        */
        static Mutex start_child_lock();

        #! True if a caller of the next start needs the server also if it does not start on demand
        static *bool start_always;

        #! True when the process ends
        static bool start_stopped = False;

        #! The number of the last start after which the server ran
        static int start_done = 0;

        #! The error of the last start, by its number, if it failed
        static hash<string, hash<ExceptionInfo>> start_errors();

        #! In-process pool for concurrent access without IPC overhead
        static JavaScriptInProcessPool in_process_server;

        #! In-process on-demand flag
        static bool in_process_on_demand;

        #! Optional pool for on-demand in-process server creation
        static *JavaScriptProgramPool in_process_on_demand_pool;

        #! Optional maximum pool size for on-demand in-process server creation
        static *int in_process_max_size;

        #! Server lock
        static Mutex sm();

        #! Makes each registration in @ref acmap and @ref acmap_raw a single change
        static Mutex acm();

        #! Gives a number to each field that has functions of an answer; see TypeScriptDataField
        static Sequence answer_seq(1);

        #! The apps whose records can be updated and deleted through a table, by app name
        /** Only with a condition; every other update or delete is refused: see checkTableChange().  An app here must
            have search expressions of its own: an app without them has the generic expressions of DataProvider, which
            the module applies only to the pages of a search, so that a condition of a change would reach an app that
            has not said that it takes it
        */
        const ConditionalChangeApps = cast<hash<string, bool>>({});

        #! Global async call map: call key -> call
        static hash<string, hash<AsyncCallInfo>> acmap = {};

        #! The functions of the calls in @ref acmap as the apps gave them: call key -> function
        /** The calls in @ref acmap and in the providers have guarded functions (see guardCall()); this map tells a
            reused function from a new one
        */
        static hash<string, code> acmap_raw = {};

        #! Maps from app names to connection post-auth functions
        static hash<string, hash<AsyncCallInfo>> app_post_auth_map = {};

        #! Maps from app names to connection post-auth-code functions
        static hash<string, hash<AsyncCallInfo>> app_post_auth_code_map = {};

        #! Maps from app names to connection update info
        static hash<string, hash<auto>> app_conn_update_map = {};

        #! the directory of each app's implementation, recorded when the app is registered from the index;
        #! restricted programs for tenants load an app from it (TenantActionRunner, qoretechnologies/qore#6845)
        static hash<string, string> app_load_paths;

        #! the pool of the catalogue that registered each app (the master catalogue or a script of
        #! QORE_TYPESCRIPT_ACTION_SCRIPTS); restricted programs for tenants load the app from its catalogue
        static hash<string, JavaScriptProgramPool> app_pools;
    }

    #! Returns @ref True if only the parse options of the code that stops an event provider limit it
    /** For a stop only; see TenantActionRunner::isLimitedByOptions().  A provider can be deleted when the process ends,
        after the state of the module: the answer is @ref False then.  A stop can be made without the answer, as it only
        takes back what the provider has started, and gives the code no right: without the capability it is made with the
        rights of the code, which can only refuse it.  A start and an update ask TenantActionRunner itself, which raises
        an error if the state is gone
    */
    static bool isLimitedStop() {
        *hash<string, code> functions = Internal;
        return functions && functions.runnerIsLimitedByOptions();
    }

    #! Adds unchecked implementations to @ref Internal; called by the classes that declare them
    /** @return True, for the static member that the caller initializes with the call
    */
    static bool setInternal(hash<string, code> h) {
        Internal += h;
        if (Internal.registerApp && !Api) {
            Api = {
                "getCatalogueProtocolVersion":
                    \TypeScriptActionInterface::TypeScriptActionInterface::getCatalogueProtocolVersion(),
                "registerDiscoveryInventory": Internal.registerDiscoveryInventory,
                "registerApp": Internal.registerApp,
                "registerExistingApp": Internal.registerExistingApp,
                "registerAction": Internal.registerAction,
                "registerOrSkipApp": \TypeScriptActionInterfacePriv::registerOrSkipApp(),
                "registerOrSkipExistingApp": \TypeScriptActionInterfacePriv::registerOrSkipExistingApp(),
            };
            CloneApi = map {$1.key: $1.key == "getCatalogueProtocolVersion"
                ? $1.value
                : TsaiProcessState::cloneOnly($1.key, $1.value)}, Api.pairIterator();
        }
        return True;
    }

    #! The single guard of the host-scoped entry points of the module (qoretechnologies/qore#7185)
    /** Every public method that reads the host's configuration, paths or objects or that changes process-wide state
        (the registries, servers, pools, proxies, caches, time limits, base directories, discovery state, webhook
        APIs, the logger and the initialization of the module) calls it first, before it uses its arguments.  It fails
        closed: code that is sandboxed or acts for sandboxed code is refused, also when its sandbox cannot be
        resolved; the initialization of the module itself is not refused.

        @param what what the caller tried to do, for the exception; it names no host path, app or object

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code
    */
    static checkHostScope(string what) {
        SandboxManager::checkProcessWideRegistration(what);
    }

    #! Returns True if the module may change its process-wide state for the current code
    /** For trusted code, and for the module's own registration of the apps of its catalogues, also when an app is
        initialized on demand for a sandboxed caller (see CatalogueRegistrationHelper); code that serves a sandboxed
        caller otherwise keeps what it creates in the caller's own objects
    */
    static bool canChangeProcessState() {
        return CatalogueRegistrationHelper::get() || SandboxManager::isProcessWideRegistrationAllowed();
    }

    #! Publishes the REST schema of an app for the whole process and returns it
    /** Every caller of the process uses the schema.  It is published before a type is built from it: a published schema
        does not keep the types that it builds for code in a sandbox, which the host and other sandboxes could not use
        (qoretechnologies/qore#9872).

        @param schema the schema, which no other code uses yet

        @return \a schema

        @throw SANDBOX-CAPABILITY-ERROR the calling code is restricted or acts for restricted code, so the schema cannot be
        published; it must not be used for every caller then
        @throw SANDBOX-REGISTRATION-ERROR the schema has an object that code in a sandbox created
    */
    static AbstractRestSchemaValidator publishSchema(AbstractRestSchemaValidator schema) {
        LazySharedValue value(AbstractRestSchemaValidator sub () { return schema; }, True);
        value.setPublicationClasses(DataProvider::PublishedObjectClasses);
        return value.get();
    }

    #! Returns a call of the interface of tenants' programs that is refused outside pool clone mode
    static code cloneOnly(string name, code c) {
        return auto sub (...) {
            if (!_pool_clone_mode) {
                throw "TS-TENANT-ERROR", sprintf("%s(): the interface of a tenant's program registers only while "
                    "the program is built", name);
            }
            return call_function_args(c, argv);
        };
    }

    #! Returns the type for the calling code: a deep copy for code that is sandboxed or acts for sandboxed code
    /** The types of the process-wide providers are shared by every caller; a sandboxed caller that changes the type
        it gets (ex: \c addField()) changes only its own copy (qoretechnologies/qore#7185)
    */
    static *AbstractDataProviderType typeForCaller(*AbstractDataProviderType t) {
        if (!t || SandboxManager::isProcessWideRegistrationAllowed()) {
            return t;
        }
        hash<string, AbstractDataProviderType> done = {};
        return TsaiProcessState::copyType(t, \done);
    }

    #! Returns the fields for the calling code: deep copies for code that is sandboxed or acts for sandboxed code
    static *hash<string, AbstractDataField> fieldsForCaller(*hash<string, AbstractDataField> fields) {
        if (!fields || SandboxManager::isProcessWideRegistrationAllowed()) {
            return fields;
        }
        hash<string, AbstractDataProviderType> done = {};
        return map {$1.key: TsaiProcessState::copyField($1.value, \done)}, fields.pairIterator();
    }

    #! Returns action options for the calling code: with deep copies of their types for sandboxed code
    static *hash<string, hash<ActionOptionInfo>> optionsForCaller(*hash<string, hash<ActionOptionInfo>> opts) {
        if (!opts || SandboxManager::isProcessWideRegistrationAllowed()) {
            return opts;
        }
        hash<string, AbstractDataProviderType> done = {};
        foreach string k in (keys opts) {
            if (opts{k}.type) {
                opts{k}.type = TsaiProcessState::copyType(opts{k}.type, \done);
            }
        }
        return opts;
    }

    #! Returns message (event) infos for the calling code: with deep copies of their types for sandboxed code
    static hash<DataProviderMessageInfo> messageForCaller(hash<DataProviderMessageInfo> info) {
        if (!info.type || SandboxManager::isProcessWideRegistrationAllowed()) {
            return info;
        }
        hash<string, AbstractDataProviderType> done = {};
        info.type = TsaiProcessState::copyType(info.type, \done);
        return info;
    }

    #! Returns the calls of a provider's copy for a sandboxed caller: without post-processing references
    /** The post-processing of a call is applied by the module's own code where the call is made; the reference is a
        call of the module's internal code (qoretechnologies/qore#7185)
    */
    static *hash<string, hash<AsyncCallInfo>> callsForCaller(*hash<string, hash<AsyncCallInfo>> calls) {
        foreach string k in (keys calls) {
            calls{k}.post_processing = NOTHING;
            calls{k}.pool = NOTHING;
        }
        return calls;
    }

    #! Returns a deep copy of a type: its fields, their types, and the element and other field types
    /** @param t the type to copy
        @param done the copies made so far, by the unique hash of the type copied, so that a type that refers to
        itself is copied once
    */
    static AbstractDataProviderType copyType(AbstractDataProviderType t,
            reference<hash<string, AbstractDataProviderType>> done) {
        string uh = t.uniqueHash();
        if (*AbstractDataProviderType rv = done{uh}) {
            return rv;
        }
        AbstractDataProviderType rv = t.copy();
        done{uh} = rv;
        if (rv instanceof HashDataType) {
            HashDataType ht = cast<HashDataType>(rv);
            if (*hash<string, AbstractDataField> fields = ht.getFields()) {
                ht.setFields(map {$1.key: TsaiProcessState::copyField($1.value, \done)}, fields.pairIterator());
            }
            if (*AbstractDataProviderType ot = ht.getDefaultOtherFieldType()) {
                ht.setDefaultOtherFieldType(TsaiProcessState::copyType(ot, \done));
            }
        } else if (rv instanceof ListDataType) {
            ListDataType lt = cast<ListDataType>(rv);
            if (*AbstractDataProviderType et = lt.getElementType()) {
                lt.updateElementType(TsaiProcessState::copyType(et, \done), True);
            }
        }
        return rv;
    }

    #! Returns a copy of a field with a deep copy of its type
    /** The declared type of a TypeScript field is copied: its dynamic type is resolved when the copy's type is read,
        with the call context of the caller
    */
    static AbstractDataField copyField(AbstractDataField f, reference<hash<string, AbstractDataProviderType>> done) {
        AbstractDataField rv = f.copy();
        if (rv instanceof QoreDataField) {
            AbstractDataProviderType ft = (rv instanceof TypeScriptDataField)
                ? cast<TypeScriptDataField>(rv).getDeclaredType()
                : rv.getType();
            cast<QoreDataField>(rv).updateFieldType(TsaiProcessState::copyType(ft, \done));
        }
        return rv;
    }

    #! Starts the process server if it has not been started and it starts on demand
    /** @return True if the server runs; False if the calls of the process run in this process, as no server is used

        @throw TS-SERVER-ERROR the process is ending (see exitHook()) and its calls went to the server: the server
        started on demand, or it ran when the process began to end.  Such a call is refused, as the server is not
        started again; it does not run in this process instead, where the code of the apps would run outside of their
        own processes, and where an event that it starts would keep the process from ending
    */
    static bool checkServer() {
        if (server) {
            return True;
        }
        # the host can stop the server again before this thread goes on: the call must not run in the host's process then
        while (on_demand && !process_ending) {
            TsaiProcessState::waitForServer();
            if (server) {
                return True;
            }
        }
        if (!process_ending && !start_stopped) {
            return False;
        }

        # set by exitHook() with the lock held, or by markServerEnd() before that
        sm.lock();
        on_exit sm.unlock();
        if (on_demand || server_at_end) {
            throw "TS-SERVER-ERROR", "the process is ending; the TypeScript action process server is shut down "
                "and is not started again";
        }
        return False;
    }

    #! Creates the capability that starts the process server in the module's own thread, and the hook that ends it
    /** Called when the module is loaded, in the context of the code that loads it

        @return the capability, or @ref NOTHING if that code may not create it
    */
    private:internal static *code initServerStart() {
        try {
            code start = call_static_method("SandboxManager", "createSystemThreadCall",
                \TsaiProcessState::serverStartMain());
            register_exit_hook(\TsaiProcessState::stopServerStart());
            return start;
        } catch (hash<ExceptionInfo> ex) {
            # the main system's sandboxed code can use the process server only after the host has started it
        }
    }

    #! Returns @ref True if the next call starts the process server
    static bool needsServerStart() {
        return !server && on_demand && !process_ending && !in_process_server && !in_process_on_demand;
    }

    #! Starts the process server, unless it runs already, and waits until it runs
    /** The server and its threads would keep the restrictions of the code whose call starts them, also if the call
        runs as trusted code.  So the module's own thread starts the server, and gets nothing from the caller.  A
        caller can be cancelled and interrupted while it waits, which does not stop the start.  All callers that wait
        get the result of the same start; the next call after a failed start tries again.

        @param always @ref False "False": only if the server starts on demand

        @throw THREAD-CREATION-FAILURE the thread cannot be started
        @throw TS-SERVER-START-ERROR the process ends, or a call of sandboxed code needs the server and the module
        cannot start a thread of its own

        A failed start raises its error; for a call of the main system's sandboxed code only the error's code with a
        fixed text: the reason is in the module's log.
    */
    static waitForServer(*bool always) {
        if (!server_start && !start_stopped) {
            # the module was loaded by code that may not create the capability
            if (_ts_host_call || SandboxManager::isSandboxed()) {
                throw "TS-SERVER-START-ERROR", "the process server cannot be started for sandboxed code";
            }
            TsaiProcessState::startServerNow(always);
            return;
        }
        start_lock.lock();
        on_exit start_lock.unlock();
        # a child process has none of the threads of its parent
        int pid = getpid();
        if (start_pid != pid) {
            if (pid == start_owner_pid) {
                start_pid = pid;
            } else {
                AutoLock al(start_child_lock);
                start_pid = pid;
            }
            start_running = False;
        }
        # the host can stop the server before the caller runs again
        while (!server && (always || on_demand)) {
            if (start_stopped) {
                throw "TS-SERVER-START-ERROR", "the process server was not started: the process ends";
            }
            if (!start_running) {
                TsaiProcessState::startServerThread(always);
            } else if (always) {
                start_always = True;
            }
            int no = start_no;
            while (start_running && start_no == no && !start_stopped) {
                start_cond.wait(start_lock);
            }
            @debug {
                if (*code hook = test_start_hook) {
                    start_lock.unlock();
                    on_exit start_lock.lock();
                    hook("woken");
                }
            }
            if (*hash<ExceptionInfo> ex = start_errors{no}) {
                if (_ts_host_call || SandboxManager::isSandboxed()) {
                    throw ex.err, "the process server could not be started; the reason is in the log";
                }
                throw ex.err, ex.desc, ex.arg;
            }
            # a caller that only asked for the start has got it, also if the server has been stopped since; a call
            # needs the server and tries again
            if (always && start_done >= no) {
                return;
            }
        }
    }

    #! Starts the module's own thread that starts the server; called with @ref start_lock held
    /** @param always @ref False "False": only if the server starts on demand; the thread reads it without the lock, so
        it is set before the thread exists, and an earlier start leaves nothing for this one
    */
    private:internal static startServerThread(*bool always) {
        code start = server_start;
        ++start_no;
        start_always = always;
        start_running = True;
        on_error {
            start_running = False;
            remove start_always;
        }
        try {
            start();
        } catch (hash<ExceptionInfo> ex) {
            # raised once the exit hooks of the process have started to run
            if (ex.err == "SANDBOX-CAPABILITY-ERROR") {
                throw "TS-SERVER-START-ERROR", "the process server was not started: the process ends";
            }
            rethrow;
        }
    }

    #! The module's own thread: starts the process server
    private:internal static serverStartMain() {
        *hash<ExceptionInfo> err;
        bool started = False;
        @debug {
            if (*code hook = test_start_hook) {
                hook("begun");
            }
        }
        try {
            started = TsaiProcessState::startServerNow(remove start_always);
        } catch (hash<ExceptionInfo> ex) {
            err = ex;
            TSAI::error("the process server could not be started: %s", TSAI::getExceptionText(ex));
        }
        defer_thread_cancel(\TsaiProcessState::endServerStart(), started, err);
        @debug {
            if (*code hook = test_start_hook) {
                hook("ended");
            }
        }
    }

    #! Tells the waiting callers the result of the start
    private:internal static endServerStart(bool started, *hash<ExceptionInfo> ex) {
        {
            AutoLock al(start_lock);
            # only the last result is kept: a caller that waited for an older one checks the server again.  The callers
            # of a start that fails after the process has begun to end get the error of the end
            start_errors = (ex && !start_stopped) ? {start_no: ex} : {};
            if (started) {
                start_done = start_no;
            }
            start_running = False;
            start_cond.broadcast();
            if (!start_stopped) {
                return;
            }
        }
        # started while the process ended
        TsaiProcessState::shutdownServer();
    }

    #! Starts the process server in the calling thread, unless it runs already
    /** @return @ref True if the server runs
    */
    private:internal static bool startServerNow(*bool always) {
        sm.lock();
        on_exit sm.unlock();
        if (!server && (always || on_demand)) {
            TsaiProcessState::startServerIntern();
        }
        return server ? True : False;
    }

    #! Exit hook: see markServerEnd()
    /** The hook runs in the thread that ends the program, with the cancellation of that thread deferred, so that it
        always runs to its end
    */
    private:internal static stopServerStart() {
        defer_thread_cancel(\TsaiProcessState::markServerEnd());
    }

    #! No start begins anymore, and no caller waits; called with the cancellation of the thread deferred
    /** In a child process created with \c fork(), a thread of the parent, which does not exist in the child, could have
        held the lock when the process was copied; nothing in the child can take the lock then.  The hook takes it there
        only if a thread of the child has taken it (see waitForServer()): otherwise no caller waits for a start.  The
        end is marked and @ref start_pid is read with @ref start_child_lock held, which waitForServer() takes to set
        @ref start_pid before it looks for the end: so either the hook sees the call, or the call sees the end
    */
    private:internal static markServerEnd() {
        int pid = getpid();
        if (pid != start_owner_pid) {
            AutoLock al(start_child_lock);
            start_stopped = True;
            if (start_pid != pid) {
                return;
            }
        }
        AutoLock al(start_lock);
        # the thread of a start that is under way shuts its server down itself, maybe before exitHook() can see it
        if (start_running) {
            server_at_end = True;
        }
        start_stopped = True;
        start_cond.broadcast();
    }

    #! Starts the process server; must be called with the server lock held
    /** No signal handler is set: the signals of the process are the host's (see
        @ref typescriptactioninterface_process_server).  A child process ends when its host ends, as it sees the end
        of its command channel, and the server is shut down before the library waits for the threads of the process
        when the program ends (see registerExitHook())
    */
    static startServerIntern() {
        bool ending;
        int pid = getpid();
        if (pid != owner_pid) {
            # in a child process created with fork(): the exit hook sees this start, or the start sees the end
            child_lock.lock();
            on_exit child_lock.unlock();
            server_pid = pid;
            if (process_ending) {
                ending = True;
            }
        } else if (process_ending) {
            ending = True;
        }
        if (ending) {
            throw "TS-SERVER-ERROR", "the process is ending; the TypeScript action process server cannot be started";
        }
        if (TsaiProcessState::closingCount()) {
            throw "TS-SERVER-ERROR", "the TypeScript action process server is being shut down; it cannot be started "
                "until its shutdown is complete";
        }
        server = new JavaScriptThreadProcessPool();
        DataProvider::registerShutdownHandler(server.uniqueHash(), \TsaiProcessState::shutdownServer());
    }

    #! Registers the exit hook that shuts the process server down; called when the module is initialized
    /** The server's master listener thread runs until the server is shut down, and the library waits for every
        thread of the process before the process ends: without the hook, a program that started the server and did not
        shut it down would never end.  The hook runs before the library waits for the threads
        (see register_exit_hook())
    */
    static registerExitHook() {
        register_exit_hook(\TsaiProcessState::exitHook());
    }

    #! Shuts the process server down when the process ends
    /** The server is not started again afterwards: the exit hooks of the module's other threads, such as the thread
        that starts failed apps again, can run after this one, and a server started then would keep the process from
        ending.  A start that is under way when the hook runs holds the server lock, and the hook shuts down the server
        that it started.  The library still waits for the program's threads after the hook: a call that they make then,
        which would have gone to the server, is refused (see checkServer())

        The hook runs with the cancellation of its thread deferred: the thread that runs the exit hooks can have a
        pending cancellation (a program whose main thread was cancelled ends with it), and the hook's locks are
        cancellation check points; without the deferral, the hook would end there, the server would not be shut down,
        and the process would not end.  A pending cancellation is left to the thread

        In a child process created with \c fork() that has not started a server of its own, the hook takes no server
        lock (only @ref child_lock): a thread of the parent, which does not exist in the child, could have held the
        server lock when the process was copied.  The child only marks its end: a server that it has is the parent's,
        with the parent's proxies (see JavaScriptProgramProxy::shutdown()).  A child that started a server of its own,
        or whose thread is starting one (it could take the lock then), shuts it down as the parent does: the hook marks
        the end before it reads whether the child has started a server, and a start notes its process before it checks
        for the end, each side with @ref child_lock held (see startServerIntern()), so a start under way when the child
        ends either is refused or is waited for

        The callers that wait for a start are released first (see markServerEnd()): they get their error at once, and do
        not wait with the hook for the start that is under way.  The hook that initServerStart() registers can run after
        this one, which would be too late for them
    */
    private:internal static exitHook() {
        defer_thread_cancel(\TsaiProcessState::exitHookIntern());
    }

    #! Shuts the process server down when the process ends; see exitHook()
    private:internal static exitHookIntern() {
        TsaiProcessState::markServerEnd();
        @debug {
            if (*code hook = test_end_hook) {
                hook();
            }
        }
        int pid = getpid();
        if (pid != owner_pid) {
            bool started;
            {
                child_lock.lock();
                on_exit child_lock.unlock();
                process_ending = True;
                started = (server_pid == pid);
            }
            if (!started) {
                return;
            }
        }
        {
            sm.lock();
            on_exit sm.unlock();
            process_ending = True;
            if (server) {
                server_at_end = True;
            }
        }
        TsaiProcessState::shutdownServer();
    }

    #! Shuts the process server down if it's running
    /** The server is taken out of @ref server with the server lock held and deleted after the lock is released: its
        deletion waits for the threads of its proxies, such as the thread that gives an event to its observers, and an
        observer can make a call that takes the lock.  Such a call gets its answer meanwhile: a call that would start
        the server is refused with \c TS-SERVER-ERROR until the deletion is complete (see startServerIntern()), and
        other calls run as without the server.

        A call made while another thread deletes the server, also the one of the exit hook, waits for that deletion
        without the lock, so that the server's processes have ended when any call returns.  The deletion waits for the
        observers of the server's events, so an observer must not call this method itself: it would wait for its own
        return

        The shutdown is not ended in the middle when the thread is cancelled (a cancellation is delivered afterwards):
        the count of deletions is always lowered again, and a waiting call waits until the deletion is complete

        @param signal ignored; kept for the callers of the public method
        TypeScriptActionInterface::TypeScriptActionInterface::shutdownServer()
    */
    static shutdownServer(*int signal) {
        defer_thread_cancel(\TsaiProcessState::shutdownServerIntern());
    }

    #! Returns the number of deletions of the server under way in this process; must be called with the server lock held
    /** In a child process created with \c fork() during a deletion, the deletion's thread does not exist: the count
        that it raised is cleared
    */
    static int closingCount() {
        if (server_closing && closing_pid != getpid()) {
            server_closing = 0;
        }
        return server_closing;
    }

    #! Shuts the process server down if it's running; see shutdownServer()
    private:internal static shutdownServerIntern() {
        JavaScriptThreadProcessPool srv;
        {
            sm.lock();
            on_exit sm.unlock();

            *JavaScriptThreadProcessPool s = remove server;
            if (!s) {
                # another thread deletes the server: wait for it, without the lock
                while (TsaiProcessState::closingCount()) {
                    @debug {
                        if (*code hook = test_shutdown_wait_hook) {
                            hook();
                        }
                    }
                    closing_cond.wait(sm);
                }
                return;
            }
            srv = s;
            if (!TsaiProcessState::closingCount()) {
                closing_pid = getpid();
            }
            ++server_closing;
        }
        # also when the deletion raises an error: a server can be started again afterwards
        on_exit {
            sm.lock();
            on_exit sm.unlock();
            if (!--server_closing) {
                closing_cond.broadcast();
            }
        }
        # deleted also if the shutdown handler cannot be deregistered
        on_exit delete srv;
        DataProvider::deregisterShutdownHandler(srv.uniqueHash());
    }

    #! Returns the in-process pool if active, starting it on demand if configured
    /** Uses double-checked locking: first checks without the mutex for the fast path,
        then acquires the mutex and checks again to avoid races during lazy creation.
    */
    static *JavaScriptInProcessPool checkInProcessServer() {
        if (in_process_server) {
            return in_process_server;
        }
        if (!in_process_on_demand) {
            return;
        }

        # lock and check everything again in case of contention
        sm.lock();
        on_exit sm.unlock();
        if (in_process_server) {
            return in_process_server;
        }
        if (in_process_on_demand) {
            TsaiProcessState::startInProcessServerIntern();
            return in_process_server;
        }
    }

    #! Starts the in-process server using registered program pools; must be called with the server lock held
    static startInProcessServerIntern() {
        # use the on-demand pool if set, otherwise find the first registered pool
        *JavaScriptProgramPool pool = in_process_on_demand_pool ?? TypeScriptActionInterfacePriv::getFirstPool();
        if (!pool) {
            throw "IN-PROCESS-SERVER-ERROR", "Cannot start in-process server: no JavaScriptProgramPool available";
        }

        in_process_server = new JavaScriptInProcessPool(pool, in_process_max_size);
        DataProvider::registerShutdownHandler(in_process_server.uniqueHash(),
            \TsaiProcessState::shutdownInProcessServer());
    }

    #! Shuts the in-process server down if it's running
    /** Calls shutdown() on the pool (which wakes waiting threads and sets the shutdown flag)
        rather than deleting the pool immediately, since concurrent threads may still be
        executing against the pool.
    */
    static shutdownInProcessServer(*int signal) {
        sm.lock();
        on_exit sm.unlock();

        *JavaScriptInProcessPool ip = remove in_process_server;
        if (!ip) {
            return;
        }

        DataProvider::deregisterShutdownHandler(ip.uniqueHash());
        ip.shutdown();
    }

    #! Returns the connection post-auth function of an app, if any
    static *hash<AsyncCallInfo> getPostAuthCall(string app) {
        return app_post_auth_map{app.lwr()};
    }

    #! Returns the connection post-auth-code function of an app, if any
    static *hash<AsyncCallInfo> getPostAuthCodeCall(string app) {
        return app_post_auth_code_map{app.lwr()};
    }

    #! Returns the connection update options of an app, if any
    /** @param app the name of the app of a connection; a connection that is not one of an app has none, and has no such
        options
    */
    static *hash<auto> getConnectionUpdateOptions(*string app) {
        return app ? app_conn_update_map{app.lwr()} : NOTHING;
    }

    #! Returns the names of the apps that a catalogue registered, or that are registered from the index
    static list<string> getCatalogueAppNames() {
        return sort(keys (app_pools + app_load_paths)) ?? ();
    }

    #! Registers a call in the call map; the module's own code uses it as it registers apps and actions
    static string registerAsyncCall(*bool ignore_dup, reference<hash<AsyncCallInfo>> call, ...) {
        return TsaiProcessState::registerAsyncCallArgs(ignore_dup, \call, argv);
    }

    #! Registers a call in the call map; the module's own code uses it as it registers apps and actions
    static string registerAsyncCall(reference<hash<AsyncCallInfo>> call, ...) {
        return TsaiProcessState::registerAsyncCallArgs(False, \call, argv);
    }

    #! Registers a call in the call map; the module's own code uses it as it registers apps and actions
    /** @param ignore_dup if True, an \c ASYNC-CALL-ERROR raised while registering the call is ignored
        @param call the call; its \c key is set to the key of the call
        @param args the elements of the key of the call

        @return the key of the call
    */
    static string registerAsyncCallArgs(*bool ignore_dup, reference<hash<AsyncCallInfo>> call, list<auto> args) {
        string key;
        try {
            key = (foldl $1 + "-" + $2, args) + sprintf("-%s", call.type);
            # in pool clone mode, capture closures without modifying global state
            if (_pool_clone_mode) {
                call.key = key;
                _pool_clone_closures{key} = TsaiProcessState::guardTableChange(call);
                return key;
            }
            # code that serves a sandboxed caller, outside the module's registration of its catalogues' apps (as for
            # a dynamic option or type that a tenant's call returned, or a type that a tenant builds with its own
            # copy of a provider), keeps the call in the caller's own provider: the process-wide call map is changed
            # only by trusted code (qoretechnologies/qore#7185)
            if (!TsaiProcessState::canChangeProcessState()) {
                call.key = key;
                call.async_call = TsaiProcessState::guardCall(TsaiProcessState::guardTableChange(call), call.label);
                return key;
            }
            # a function of an answer belongs to the provider that got the answer; its key is never in the call map
            if (AnswerFunctionsHelper::get()) {
                key = AnswerFunctionsHelper::KeyPrefix + key;
                call.key = key;
                call.async_call = TsaiProcessState::guardCall(TsaiProcessState::guardTableChange(call), call.label);
                return key;
            }
            AutoLock al(acm);
            if (acmap{key} && ((acmap{key} - ("key", "async_call")) == (call - ("key", "async_call")))
                && (acmap_raw{key} == call.async_call || acmap{key}.async_call == call.async_call)) {
                # function is being reused
                call.key = key;
                call.async_call = acmap{key}.async_call;
                return key;
            }
            # function is being replaced
            call.key = key;
            acmap_raw{key} = call.async_call;
            call.async_call = TsaiProcessState::guardCall(TsaiProcessState::guardTableChange(call), call.label);
            acmap{key} = call;
        } catch (hash<ExceptionInfo> ex) {
            if (!ignore_dup || (ex.err != "ASYNC-CALL-ERROR")) {
                rethrow;
            }
        }
        return key;
    }

    #! Returns the condition of an update or a delete through a table of an app, or refuses the operation
    /** This decides for the data provider of the table and, before each call, for the app's own function; see
        guardTableChange()

        @param app the name of the app
        @param table the name of the table
        @param where_cond the condition, if any was given

        @return the condition

        @throw APP-TABLE-CONDITION-UNSUPPORTED the app is not in @ref ConditionalChangeApps, or there is no condition or
        an empty one: the caller can have lost it
    */
    static hash<auto> checkTableChange(string app, auto table, auto where_cond) {
        if (where_cond.typeCode() == NT_HASH && where_cond && ConditionalChangeApps{app}) {
            return where_cond;
        }
        throw "APP-TABLE-CONDITION-UNSUPPORTED", sprintf("App %y, table %y: records can't be updated or deleted "
            "through the table yet, because a condition could be lost on the way and other records changed. Nothing "
            "was changed. Use one of the app's single actions instead, if it has one.", app, table);
    }

    #! Returns the function of a call as it is registered: a function that changes records of a table checks each call
    /** Every map of calls gets its functions from registerAsyncCallArgs(): the process-wide call map, also of the
        process server's child, and the maps of the programs of the in-process pool and of a tenant's calls.  So the
        app's own function is called only after checkTableChange(), whoever makes the call.  The function of an
        action has the name of the action, and is not concerned.
    */
    static code guardTableChange(hash<AsyncCallInfo> call) {
        code c = call.async_call;
        if (exists call.action || (call.type != "update_records" && call.type != "delete_records")) {
            return c;
        }
        string app = call.app;
        # the arguments: the context, the values to set (only for an update), the condition, and the options
        int cond = call.type == "update_records" ? 2 : 1;
        return auto sub (...) {
            TsaiProcessState::checkTableChange(app, argv[cond + 1].table, argv[cond]);
            TsaiProcessState::spinBeforeCall(c);
            return call_function_args(c, argv);
        };
    }

    #! Runs the callbacks that are ready in the program of an app's function before the function is called
    /** Between two calls nothing runs the program's event loop, so %Node.js does not see that a service has closed a
        connection that was kept open for the next request, and a request on it fails.  It is one pass, which does not
        wait.

        An error here is not an error of the call: it comes from work that was left in the program before it, by an
        earlier call or by the load of the app.  It is logged as such, without the label or the data of the call that
        is about to be made, which it does not belong to.  A program that can't be used any more, and a cancellation
        of the thread, are reported by the call itself.

        @param c the function; nothing is done if it is no function of a JavaScript program, and if the thread is
        running code of its program already
    */
    static spinBeforeCall(code c) {
        try {
            JavaScriptProgram::spinFunctionOnce(c);
        } catch (hash<ExceptionInfo> ex) {
            # an error that stops the call, also one that ends the wait for the program while another thread uses it,
            # is the call's: a cancellation or an interrupt must not be lost, and the call would wait again
            # (qoretechnologies/qore#10082); the stack's limit is met by the call itself
            if (ex.err == "JAVASCRIPT-PROGRAM-BUSY"
                    || (ex.err != "STACK-LIMIT-EXCEEDED" && inlist(ex.err, TsaiProcessState::StopErrors))) {
                rethrow;
            }
            if (ex.err != "STACK-LIMIT-EXCEEDED") {
                try {
                    TSAI::error("ignored an exception raised by work that was left in the program before this call: "
                        "%s", ex.err);
                } catch () {
                    # the call is made also when the message cannot be logged
                }
            }
        }
    }

    #! Returns the function of an app's call as the module keeps it: it refuses code that is sandboxed
    /** The function of a call runs the app's code in the process-wide program of its catalogue; the module makes the
        calls of sandboxed code in the tenant's own program (TenantActionRunner), never with this function, so a
        function that sandboxed code gets hold of, from a call hash of a provider for example, cannot run the app's code
        for it (qoretechnologies/qore#6749)
    */
    static code guardCall(code c, string label) {
        return auto sub (...) {
            TenantActionRunner::refuseSandboxed("the function of an app's call");
            TsaiProcessState::spinBeforeCall(c);
            return call_function_args(c, argv);
        };
    }

    #! Returns a call: from the maps of the given provider first, then from the process-wide call map
    /** A call registered for a sandboxed caller is kept in the caller's own provider (see registerAsyncCallArgs()),
        so a lookup of its key resolves it there (qoretechnologies/qore#7185)

        @throw ASYNC-CALL-ERROR no call with the given key is registered
    */
    static hash<AsyncCallInfo> findCall(*ActionFunctionContext fctx, string key) {
        return TsaiProcessState::findOwnCall(fctx, key) ?? TsaiProcessState::getCall(key);
    }

    #! Returns a call from the maps of the given provider, if any
    static *hash<AsyncCallInfo> findOwnCall(*ActionFunctionContext fctx, string key) {
        if (fctx) {
            foreach *hash<string, hash<AsyncCallInfo>> calls in ((fctx.omap, fctx.eomap, fctx.dmap, fctx.drmap,
                    fctx.dtmap, fctx.dvmap)) {
                foreach hash<AsyncCallInfo> call in (calls.iterator()) {
                    if (call.key == key) {
                        return call;
                    }
                }
            }
        }
    }

    #! Returns a registered call; the module's own code uses it to make the call, also for sandboxed callers
    /** @throw ASYNC-CALL-ERROR no call with the given key is registered
    */
    static hash<AsyncCallInfo> getCall(string key) {
        *hash<AsyncCallInfo> rv = acmap{key};
        if (!rv) {
            # the keys of the call map are shown only to trusted code (qoretechnologies/qore#6749)
            if (!SandboxManager::isProcessWideRegistrationAllowed()) {
                throw "ASYNC-CALL-ERROR", sprintf("Unknown call %y", key);
            }
            throw "ASYNC-CALL-ERROR", sprintf("Unknown call %y; known calls: %y", key, keys acmap);
        }
        return rv;
    }
}
}

# set while a call of the main system's sandboxed code runs as trusted code: it gets no details of the host's errors
thread_local *bool _ts_host_call;

namespace Priv {
thread_local *bool _app_ignore_dup;
class IgnoreDuplicateAppHelper {
    private {
        *bool b;
    }

    constructor() {
        b = _app_ignore_dup;
    }

    destructor() {
        _app_ignore_dup = b;
    }

    static *bool get() {
        return _app_ignore_dup;
    }
}
# The script registering apps on this thread, independent of other registrations in the host
thread_local *string _app_script_dir;
thread_local *bool _app_completing_pending;
thread_local *string _app_completing_pending_dir;
#! Set while loading the implementation of an app that was registered pending from the index
/** When set, registerApp() completes the existing pending entry (fills in the app's
    closures/pool) instead of throwing "already registered" or re-registering the
    pending connection scheme + catalogue entry, which already point at the correct
    initApp() closure.  See design/lazy-app-loading.md.

    The directory of the app catalogue that the pending entry recorded is kept too: the completed entry
    replaces the pending one, and the paths in the app's definition (ex: \c "schemas/asana.swagger.json") are
    relative to the catalogue directory, not to the working directory of the process that happens to initialize the
    app, which is arbitrary (see getDir()).
*/
class CompletingPendingAppHelper {
    private {
        *bool b;
        *string d;
    }

    #! @param dir the directory of the app catalogue that the pending entry recorded as the base of the app's paths
    constructor(*string dir) {
        b = _app_completing_pending;
        d = _app_completing_pending_dir;
        _app_completing_pending = True;
        _app_completing_pending_dir = dir;
    }

    destructor() {
        _app_completing_pending = b;
        _app_completing_pending_dir = d;
    }

    static *bool get() {
        return _app_completing_pending;
    }

    #! Returns the catalogue directory of the pending entry that is being completed, if any
    static *string getDir() {
        return _app_completing_pending_dir;
    }
}
thread_local *hash<auto> _app_ctx;
class DynamicAppContextHelper {
    private {
        *hash<auto> old;
    }

    #! Starts the registration of an app of a catalogue that is left out if it fails; it is not a dynamic app
    /** The apps, the discovery inventory and the failures of the registration are recorded, so that it can be undone;
        see TypeScriptActionInterfacePriv::registerOrSkipApp() and
        TypeScriptActionInterfacePriv::registerOrSkipExistingApp()
    */
    constructor() {
        old = _app_ctx;
        hash<auto> ctx = {};
        ctx.optional = True;
        _app_ctx = ctx;
    }

    constructor(string path, *bool replace) {
        old = _app_ctx;
        # a new context: a registration made while another one is in progress in the same thread (as when a
        # failed registration registers the previous version of an app again) records only its own apps
        # (qore#8389)
        hash<auto> ctx = {};
        ctx.info = {
            "info": {
                "path": path,
            },
            "dynamic": True,
        };
        if (replace) {
            ctx.replace = True;
        }
        _app_ctx = ctx;
    }

    destructor() {
        _app_ctx = old;
    }

    static *hash<auto> get(string name) {
        if (*hash<auto> rv = _app_ctx.info) {
            # returns the "path" value to be stored against the app in dynamic registration, must be equal to
            # the one calculated after app registration
            rv.info.path = TypeScriptActionInterfacePriv::getDynamicAppDir(rv.info.path, name);
            return rv;
        }
    }

    static *list<string> getApps() {
        return keys _app_ctx.apps;
    }

    static addApp(string name) {
        _app_ctx.apps{name} = True;
    }

    static *bool replacing() {
        return _app_ctx.replace;
    }

    #! Returns @ref True if a registration that is undone if it fails is in progress in the current thread
    static bool active() {
        return exists _app_ctx.info || DynamicAppContextHelper::optional();
    }

    #! Returns @ref True if the registration in progress is that of an app that is left out if it fails
    static bool optional() {
        return _app_ctx.optional ?? False;
    }

    #! Records the name of the app that is left out if its registration fails: it can register only its own actions
    static setName(string name) {
        _app_ctx.name = name;
    }

    #! Returns the name given to setName()
    static *string getName() {
        return _app_ctx.name;
    }

    #! Records a previous version of an app that the registration deregistered, with its kept directory, if any
    /** If the registration fails, the previous version is registered again from its directory (qore#8389)
    */
    static addReplaced(string name, *string path) {
        _app_ctx.replaced{name} = path;
    }

    #! Returns the previous versions of apps that the registration deregistered: name -> directory
    static *hash<string, *string> getReplaced() {
        return _app_ctx.replaced;
    }

    #! Returns @ref True if the discovery inventory of the app before the registration is recorded
    static bool hasInventory(string app) {
        return exists _app_ctx.inventory{app};
    }

    #! Records the discovery inventory of an app before the registration changed it
    static addInventory(string app, hash<auto> inventory) {
        _app_ctx.inventory{app} = inventory;
    }

    #! Returns the discovery inventory of the apps before the registration changed it
    static *hash<string, hash<auto>> getInventory() {
        return _app_ctx.inventory;
    }

    #! Records a failure that the registration reported; it is retained only if the registration succeeds
    static addFailure(hash<auto> failure) {
        _app_ctx.failures += (failure,);
    }

    #! Returns the failures that the registration reported
    static *list<hash<auto>> getFailures() {
        return _app_ctx.failures;
    }
}

#! Suspends the dynamic registration in progress in the current thread, if any (qore#8389)
/** A registration made while it is suspended, as by the initialization of the app that the dynamic registration
    registered, is not part of the dynamic registration
*/
class DynamicAppContextSuspendHelper {
    private {
        *hash<auto> old;
    }

    constructor() {
        old = _app_ctx;
        remove _app_ctx;
    }

    destructor() {
        _app_ctx = old;
    }
}

#! The override option of an action whose field is made in the current thread (see OverrideOptionHelper)
thread_local *string _tsai_override_option;

#! Marks the override option of an action whose field is made in the current thread
/** The functions of a field are found by the path and the name of the field, which do not tell the override option that
    defines it: two options can have such a field with the same name, as \c "from.kind" and \c "to.kind" do, or as two
    options with a type of their own.  The name of the option makes the keys of their functions different in the data
    provider and in the process-wide call map, also where the calls are registered without the REST schema (see
    TypeScriptActionInterface::registerOverrideOptionCalls()).
*/
class OverrideOptionHelper {
    private {
        *string old;
    }

    constructor(string option) {
        old = _tsai_override_option;
        _tsai_override_option = option;
    }

    destructor() {
        _tsai_override_option = old;
    }

    #! Returns the key of a field's functions: with the override option, if any
    static string getFunctionKey(string path, string name) {
        string key = sprintf("%s-%s", path, name);
        return exists _tsai_override_option ? _tsai_override_option + "-" + key : key;
    }
}

#! Thread-local flag for pool clone mode
thread_local *bool _pool_clone_mode;

#! Thread-local flag: the module registers the apps of its catalogues (see CatalogueRegistrationHelper)
thread_local *bool _tsai_catalogue_registration;

#! Marks the module's registration of the apps of its catalogues in the current thread
/** An app is initialized on demand for the first caller that uses it, also for a sandboxed caller; its registration
    is made by the module's own code with the catalogue's code, and changes the process-wide registries for every
    caller (TsaiProcessState::canChangeProcessState()).  The class is not public: code that imports the module cannot
    create it (qoretechnologies/qore#7185).
*/
class CatalogueRegistrationHelper {
    private {
        *bool old;
    }

    constructor() {
        old = _tsai_catalogue_registration;
        _tsai_catalogue_registration = True;
    }

    destructor() {
        _tsai_catalogue_registration = old;
    }

    static *bool get() {
        return _tsai_catalogue_registration;
    }
}

#! The start of an app that this thread runs: \c app, \c removals and \c info; see AppStartHelper
thread_local *hash<auto> _app_start;

#! Records the start of an app that the thread runs; see TypeScriptActionInterface::checkCurrentStart()
class AppStartHelper {
    private {
        *hash<auto> old;
    }

    constructor(string app, int removals) {
        old = _app_start;
        _app_start = {"app": app, "removals": removals};
    }

    destructor() {
        _app_start = old;
    }

    #! Stores the information of the app for the objects that the start prepares before the app is registered
    static setInfo(hash<AppInfo> info) {
        if (_app_start.app == info.app.name) {
            _app_start.info = info;
        }
    }

    #! Returns the information of the app that the thread's start prepares, if there is one
    static *hash<AppInfo> getInfo(string app) {
        return _app_start.app == app ? _app_start.info : NOTHING;
    }

    #! Returns True if the thread is starting the app
    static bool isStarting(string app) {
        return _app_start.app == app;
    }

    #! Returns the number of removals of the app when the thread's start of it began, or @ref nothing without a start
    static *int getRemovals(string app) {
        return _app_start.app == app ? _app_start.removals : NOTHING;
    }
}

#! What a mark of an app belongs to; see TypeScriptActionInterface::app_mark_owners
class AppMarkOwner {
    public {
        #! @ref True as long as the object exists; read through a weak reference
        bool valid = True;
    }
}

#! Changes the registration of an app in one step: no other thread starts, registers or removes the app meanwhile
/** The thread of the step can use the class again for the same app, as a listener of the catalogue can that runs in the
    step.  A step is short and runs no code of an app: a stop of a thread that waits for one is deferred
*/
class AppChangeHelper {
    private {
        string app;
        bool claimed;
        AppMarkOwner owner();
    }

    constructor(string app) {
        self.app = app;
        claimed = defer_thread_cancel(TsaiProcessState::Internal.beginAppChange, app, owner);
    }

    destructor() {
        if (claimed) {
            defer_thread_cancel(TsaiProcessState::Internal.endAppChange, app);
        }
    }
}

#! Registers an action in the catalogue, and knows if the catalogue has stored it
/** The catalogue runs a registration that names an object of this class as its owner in runPublication(), and delivers
    the change afterwards; no lock of the catalogue is held between the two.  This owner has no lock of its own
*/
class ActionStoreOwner inherits DataProvider::PublishedSchemaObject {
    private:internal {
        #! if the action was stored; @ref nothing: the catalogue has not called this owner
        *bool stored;
        *code after_store;
    }

    #! Registers the action; to be called once
    /** The catalogue ignores the owner if the thread holds the lock of a REST schema (see
        DataProvider::noteRegistrationOwner()), and in a sandboxed thread, but the module registers its actions as its
        own code, also for a sandboxed caller

        @param action the action
        @param after_store called when the catalogue has the action, before it calls its change listeners; not called
        if the catalogue ignores the owner
    */
    registerAction(hash<DataProviderActionInfo> action, *code after_store) {
        self.after_store = after_store;
        # a list, whose actions the catalogue stores without a stop in between: a stop in the store of a single action
        # would leave the action out of the list of its connection scheme
        DataProvider::runRegistrationScope(sub () {
            DataProvider::noteRegistrationOwner(action.app, action.action, self);
            DataProviderActionCatalog::registerActions((action,));
        });
    }

    #! Runs the registration; if it raises an error, nothing is stored
    auto runPublication(code publish) {
        stored = False;
        auto rv = publish();
        stored = True;
        if (after_store) {
            after_store();
        }
        return rv;
    }

    #! Returns if the catalogue has stored the action of this call, or @ref nothing if it ignored the owner
    *bool isStored() {
        return stored;
    }
}

#! Keeps other threads from removing an app while an action of it is stored in the catalogue
/** See TypeScriptActionInterface::beginActionStore().  A removal that waits goes on when the catalogue has the action:
    it does not wait for the change listeners, which can need any lock that the removing thread holds
*/
class ActionStoreHelper {
    private {
        string app;
        *string num;
    }

    constructor(string app, int removals) {
        self.app = app;
        num = defer_thread_cancel(TsaiProcessState::Internal.beginActionStore, app, removals);
    }

    #! Registers the action in the catalogue
    /** If the catalogue ignores the owner, the mark stays until the listeners that the catalogue calls on this thread
        have ended
    */
    registerAction(ActionStoreOwner owner, hash<DataProviderActionInfo> action) {
        string app = self.app;
        *string num = self.num;
        owner.registerAction(action, sub () {
            if (num) {
                defer_thread_cancel(TsaiProcessState::Internal.endActionStore, app, num);
            }
        });
    }

    #! Ends the mark if the action was not stored, or without a call of the owner
    destructor() {
        if (num) {
            defer_thread_cancel(TsaiProcessState::Internal.endActionStore, app, num);
        }
    }
}

#! Thread-local flag: the functions of an answer are registered (see AnswerFunctionsHelper)
thread_local *bool _tsai_answer_functions;

#! Marks the processing of an answer that can have functions, such as the options that depend on other options
/** The functions stay in the provider that got the answer: they can hold values of its request.  They are not in the
    process-wide call map, and their keys have a prefix, so that no other lookup finds them.
*/
class AnswerFunctionsHelper {
    public {
        #! The prefix of the key of a function of an answer
        const KeyPrefix = "answer:";
    }

    private {
        *bool old;
    }

    constructor() {
        old = _tsai_answer_functions;
        _tsai_answer_functions = True;
    }

    destructor() {
        _tsai_answer_functions = old;
    }

    #! Returns True if the functions of an answer are registered; an app that is registered meanwhile is no answer
    static bool get() {
        return _tsai_answer_functions && !CatalogueRegistrationHelper::get();
    }

    #! Returns True for the key of a function of an answer
    static bool isAnswerKey(*string key) {
        return key.val() && key.equalPartial(KeyPrefix);
    }
}

#! Thread-local storage for closures captured during pool clone mode
thread_local *hash<string, code> _pool_clone_closures;

#! Helper class for managing pool clone mode
/** When active, registerAsyncCall() and registerAsyncCallArgs() will capture closures to the thread-local
    _pool_clone_closures hash instead of modifying global state (acmap).
*/
class PoolCloneModeHelper {
    private {
        *bool old;
    }

    constructor() {
        old = _pool_clone_mode;
        _pool_clone_mode = True;
        _pool_clone_closures = {};
    }

    destructor() {
        _pool_clone_mode = old;
        remove _pool_clone_closures;
    }

    #! Returns the closures captured during clone mode
    static *hash<string, code> getClosures() {
        return _pool_clone_closures;
    }
}
}
