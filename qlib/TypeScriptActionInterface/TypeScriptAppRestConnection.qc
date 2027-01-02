# -*- mode: qore; indent-tabs-mode: nil -*-
#! Qore TypeScriptActionInterface module definition

/*  TypeScriptActionRestConnection.qc Copyright 2024 - 2026 Qore Technologies, s.r.o.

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

#! Main namespace for the TypeScriptActionInterface module
public namespace TypeScriptActionInterface {
#! Returns the options and the token answer for a call of an app's post-auth function
/** @param info the description of the app's connections
    @param opts the options of the connection, with those taken from the answer
    @param answer the token answer

    @return a hash with two keys:
    - \c conn_opts: the options of the connection, and the values of the answer whose names are not names of
      connection options: a value of the answer never takes the place of an option
    - \c oauth2_answer: the token answer; an app whose provider names an option there, such as the location of the
      account, reads it from here and checks it
*/
hash<auto> sub get_post_auth_args(hash<ConnectionSchemeInfo> info, hash<auto> opts, hash<auto> answer) {
    return {
        "conn_opts": (answer - (keys info.options)) + opts,
        "oauth2_answer": answer,
    };
}

#! The TLS options of connections and clients that the prefixes of drop_tls_options() do not cover
const OtherTlsOptions = {
    "accept_all_certs": True,
};

#! The most names of TLS options that drop_tls_options() logs
const MaxLoggedTlsOptions = 5;

#! The most characters of a name of a TLS option that drop_tls_options() logs
const MaxLoggedTlsOption = 64;

#! Removes the TLS options from the options that an app's function returned for a connection
/** The TLS options of a connection are its owner's: they tell which server the connection's credentials are sent to

    The app chooses the names and their number, so the log has only the first ones, shortened, and the number of the
    others.  A logger that refuses the entry does not make the call fail, which has ended already.

    @param opts the options that the function returned
    @param what what returned them, for the log

    @return the options without all TLS options, also those that only a client has or that a later version can have
*/
*hash<auto> sub drop_tls_options(*hash<auto> opts, string what) {
    *list<string> names = map $1, keys opts, $1 =~ /^(ssl|tls)_/i || OtherTlsOptions{$1.lwr()};
    if (!names) {
        return opts;
    }
    list<string> shown = map $1.length() > MaxLoggedTlsOption ? $1.substr(0, MaxLoggedTlsOption) + "..." : $1,
        names[0..(MaxLoggedTlsOptions - 1)];
    int more = names.size() - shown.size();
    try {
        TSAI::warn("%s: the TLS options are not taken over: %y%s", what, shown,
            more ? sprintf(" and %d more", more) : "");
    } catch (hash<ExceptionInfo> ex) {
        # as in TenantActionRunner::getConnectionTls(): only the stop of the call is no error of the logger
        if (ex.err == "THREAD-CANCELLED" || ex.err == "PROGRAM-INTERRUPTED") {
            rethrow;
        }
    }
    return opts - names;
}

#! Registers an app, if it is not registered yet, before its post-auth functions are looked up
/** A connection can come from another process with its serialized data, and an app is registered when it is used first

    If the app cannot be started, the host's own code gets the error of the start.  Other code is refused an app whose
    start has failed, without the reason: by the check of its sandbox before this call, or here with \c APP-START-ERROR

    @throw APP-ERROR the app is not known in this process
*/
sub register_app_functions(string app) {
    TsaiProcessState::Internal.initApp(app);
    # the names of the registered apps are kept in lower case
    TypeScriptActionInterface::getCamelCaseAppName(app.lwr());
}

#! Generic REST client class for apps provided by the TypeScript API
public class TypeScriptAppRestClient inherits RestClient {
    public {
        #! Explicit oauth1_* option names always stripped before constructing RestClient/RestClientIo
        const ExplicitOAuth1OptionKeys = (
            "oauth1_consumer_key",
            "oauth1_consumer_secret",
            "oauth1_access_token",
            "oauth1_access_token_secret",
            "oauth1_signature_method",
        );

        #! App-declared OAuth 1.0a option names stripped only for apps that opt into OAuth 1.0a signing
        const OAuth1OptionKeys = ExplicitOAuth1OptionKeys + (
            "consumer_key",
            "consumer_secret",
            "access_token",
            "access_token_secret",
        );

        #! Apps that opt into Magento-compatible OAuth 1.0a signing from app-declared credential options
        const OAuth1Apps = {
            "magento": True,
        };
    }

    private {
        TypeScriptAppRestConnection conn;

        #! The header in which the token of an OAuth2 connection is sent beside \c Authorization, if it has one
        *string token_header;
    }

    # the calls of the app are not readable by subclasses (qoretechnologies/qore#6749)
    private:internal {
        *hash<AsyncCallInfo> post_auth;
        *hash<AsyncCallInfo> post_auth_code;
        #! OAuth 1.0a signing credentials when configured by an app's post-auth hook
        *hash<auto> oauth1_opts;
        #! Custom token path (saved for auth error mapping)
        *string custom_token_path_saved;
        #! The connection that the client was created with, which no subclass can change
        TypeScriptAppRestConnection created_conn;

        #! Gives the connection of a client to the module's own code
        static bool internal_set = TsaiProcessState::setInternal({
            "clientGetConnection": \TypeScriptAppRestClient::getCreatedConnection(),
            "clientFinish": \TypeScriptAppRestClient::finishCreated(),
        });

        #! Sets the mask of a client that the module creates for sandboxed code; see finishCreated()
        static code set_created_mask
            = SandboxManager::createTrustedBuildCall(\TypeScriptAppRestClient::setCreatedMask());

        #! Guards the members below; no other code runs with it held
        transient Mutex login_lock();
        #! Options that are to be given to the \c update_options callback
        transient *hash<auto> login_options;
        #! @ref True while a thread gives @ref login_options to the callback
        transient bool login_storing = False;
        #! The logins that threads are taking, by the thread ID; see takeLogin()
        transient hash<string, hash<auto>> login_takers = {};
        #! The newest value of each option that the callback has: those that the client was created with, and those
        #! that were queued for the callback since; see removeGivenOptions()
        transient *hash<auto> login_given;
        #! The options that the app's function returned after the newest refresh, and the token of that login
        transient *hash<auto> login_function;
    }

    #! calls the base class HTTPClient constructor and optionally connects to the REST server
    constructor(TypeScriptAppRestConnection conn, hash<auto> opts, *softbool do_not_connect)
            : RestClient(TypeScriptAppRestClient::getRestClientOptions(opts, conn.getAppName()), True) {
        # a strong reference: for code that was lent the connection, only the client has the copy that it is made from
        self.conn = conn;
        created_conn = conn;
        register_app_functions(conn.getAppName());
        post_auth = TsaiProcessState::getPostAuthCall(conn.getAppName());
        post_auth_code = TsaiProcessState::getPostAuthCodeCall(conn.getAppName());
        oauth1_opts = TypeScriptAppRestClient::extractOAuth1Options(opts, conn.getAppName());
        custom_token_path_saved = opts.custom_token_path;
        if (TypeScriptAppRestClient::hasOAuth2TokenHeader(opts)) {
            token_header = opts.token_api_key_header;
            # the header that carries the token is a credential, as it is for RestClient when it is given the option
            addSensitiveHeaders(token_header);
        }
        # the login in the client's options is the one that the owner of the connection has stored
        login_given = map {$1.key: $1.value}, {
            "token": token,
            "token_type": token_type,
            "oauth2_refresh_token": refresh_token,
            "oauth2_token_expiry": oauth2_token_expiry,
        }.pairIterator(), exists $1.value;
        # a client that belongs to the module gets its mask when it is constructed: see finishCreated()
        if (conn.hasSecretUrlPath() && self.hasCallableMethod("setUrlPathMask")
            && (!opts{TsaiProcessState::FinishClient} || SandboxManager::isObjectOwnedByCaller(self))) {
            setSecretPathMask();
        }

        if (!do_not_connect) {
            checkLogin();
            connect();
        }
    }

    #! Sets the mask that the client's own connection gives; no caller gives another one
    private:internal setSecretPathMask() {
        TypeScriptAppRestConnection c = created_conn;
        call_object_method(self, "setUrlPathMask", string sub (string p) {
            return c.scrubSecretUrlText(p);
        });
    }

    #! Finishes a client that was created with the option @ref TsaiProcessState::FinishClient
    /** Only code that owns a client can mask it.  A client that the module creates for sandboxed code belongs to the
        module, so the module sets its mask as its own code; the sandboxed code can neither change nor remove it.

        The trusted call is made after the construction, from a static method: made from the constructor or another
        method of the client, it is refused if a closure of sandboxed code is on the call stack (see the Qore issue on
        owner checks in a trusted build).

        @param client the client; it is not to be given out if this method raises an exception
        @param connect connect the client, as its constructor does if \a do_not_connect is not set

        @return the client
    */
    private:internal static TypeScriptAppRestClient finishCreated(TypeScriptAppRestClient client, *bool connect) {
        if (client.created_conn.hasSecretUrlPath() && client.hasCallableMethod("setUrlPathMask")
            && !client.hasUrlPathMask()) {
            call_function(set_created_mask, client);
        }
        if (connect) {
            client.checkLogin();
            client.connect();
        }
        return client;
    }

    #! Sets the mask of a new client as the module's own code; called only by finishCreated()
    private:internal static setCreatedMask(TypeScriptAppRestClient client) {
        client.setSecretPathMask();
    }

    #! Signs requests with OAuth 1.0a or sends the client's token in the token header of an OAuth2 connection
    /** Called for a request when it is sent, also when it is sent again after a refresh or a refusal, so the
        header has the token the client holds at that moment (see getRestClientOptions()).  \c RestClient signs a
        polling or a streaming request once: if such a request makes the refresh, it still carries the header of
        the token before.

        A subclass that signs requests itself calls this method first.
    */
    private signRequest(string method, *string path, *data body, reference<hash<auto>> hdr) {
        if (token_header && (*string token = getToken())) {
            hdr{token_header} = token;
        }
        if (oauth1_opts) {
            *string form_body = TypeScriptAppRestClient::extractFormUrlEncodedBody(body, hdr);
            hdr.Authorization = TypeScriptAppRestClient::buildOAuth1AuthorizationHeader(
                method, getURL(), path, oauth1_opts, NOTHING, NOTHING, form_body);
        }
    }

    #! Maps Magento admin 2FA refusal on custom token acquisition to an actionable error message
    private hash<auto> customGetTokenIntern(*reference<hash<auto>> info, *bool refresh) {
        try {
            return RestClient::customGetTokenIntern(\info, refresh);
        } catch (hash<ExceptionInfo> ex) {
            TypeScriptAppRestClient::rethrowMappedCustomTokenError(ex, custom_token_path_saved);
            rethrow;
        }
    }

    #! Returns the body string when Content-Type is application/x-www-form-urlencoded, otherwise NOTHING
    static *string extractFormUrlEncodedBody(*data body, *hash<auto> hdr) {
        if (!body.val() || !hdr) {
            return NOTHING;
        }
        *string ct;
        foreach hash<auto> i in (hdr.pairIterator()) {
            if (i.key.lwr() == "content-type" && i.value.typeCode() == NT_STRING) {
                ct = i.value;
                break;
            }
        }
        if (ct.val() && ct =~ /^application\/x-www-form-urlencoded\b/i) {
            return body.typeCode() == NT_BINARY ? body.toString("UTF-8") : string(body);
        }
        return NOTHING;
    }

    #! Returns @ref True when OAuth 1.0a signing is explicitly enabled for this app or option set
    static bool isOAuth1Enabled(hash<auto> opts, *string app) {
        if (opts.oauth1_consumer_key.val()) {
            return True;
        }
        *string app_name = app ?? (opts.app.typeCode() == NT_STRING ? opts.app : NOTHING);
        return app_name.val() && OAuth1Apps{app_name.lwr()} ? True : False;
    }

    #! Extracts a string OAuth 1.0a option from primary or fallback key, throwing OAUTH1-ERROR if present with wrong type
    private:internal static *string extractOAuth1StringOpt(hash<auto> opts, string primary, *string fallback) {
        if (exists opts{primary}) {
            if (opts{primary}.typeCode() != NT_STRING) {
                throw "OAUTH1-ERROR", sprintf("invalid OAuth 1.0a option %y: expected string, got %s",
                    primary, opts{primary}.fullType());
            }
            if (opts{primary}.val()) {
                return opts{primary};
            }
        }
        if (fallback.val() && exists opts{fallback}) {
            if (opts{fallback}.typeCode() != NT_STRING) {
                throw "OAUTH1-ERROR", sprintf("invalid OAuth 1.0a option %y: expected string, got %s",
                    fallback, opts{fallback}.fullType());
            }
            if (opts{fallback}.val()) {
                return opts{fallback};
            }
        }
        return NOTHING;
    }

    #! Validates an OAuth 1.0a signature_method and returns the matching crypto digest constant
    private:internal static string resolveOAuth1Digest(string sig_method) {
        switch (sig_method) {
            case "HMAC-SHA256":
                return CRYPTO_DIGEST_SHA256;
            case "HMAC-SHA1":
                return CRYPTO_DIGEST_SHA1;
            default: {
                string shown = sig_method.size() > 64 ? (sig_method.substr(0, 64) + "...") : sig_method;
                throw "OAUTH1-ERROR", sprintf("unsupported OAuth 1.0a signature_method %y; supported methods: "
                    "\"HMAC-SHA256\", \"HMAC-SHA1\"", shown);
            }
        }
    }

    #! Returns OAuth 1.0a options when OAuth 1.0a signing is enabled for the app and all four credentials are present
    static *hash<auto> extractOAuth1Options(hash<auto> opts, *string app) {
        if (!TypeScriptAppRestClient::isOAuth1Enabled(opts, app)) {
            return NOTHING;
        }
        *string ck = TypeScriptAppRestClient::extractOAuth1StringOpt(opts, "oauth1_consumer_key", "consumer_key");
        *string cs = TypeScriptAppRestClient::extractOAuth1StringOpt(opts, "oauth1_consumer_secret", "consumer_secret");
        *string at = TypeScriptAppRestClient::extractOAuth1StringOpt(opts, "oauth1_access_token", "access_token");
        *string ats = TypeScriptAppRestClient::extractOAuth1StringOpt(opts, "oauth1_access_token_secret",
            "access_token_secret");
        if (ck.val() && cs.val() && at.val() && ats.val()) {
            string sig_method = "HMAC-SHA256";
            if (exists opts.oauth1_signature_method) {
                if (opts.oauth1_signature_method.typeCode() != NT_STRING) {
                    throw "OAUTH1-ERROR", sprintf("invalid OAuth 1.0a option \"oauth1_signature_method\": expected "
                        "string, got %s", opts.oauth1_signature_method.fullType());
                }
                if (opts.oauth1_signature_method.val()) {
                    sig_method = opts.oauth1_signature_method;
                }
            }
            TypeScriptAppRestClient::resolveOAuth1Digest(sig_method);
            return {
                "consumer_key": ck,
                "consumer_secret": cs,
                "access_token": at,
                "access_token_secret": ats,
                "signature_method": sig_method,
            };
        }
        return NOTHING;
    }

    #! Percent-encodes a string according to RFC 5849 Section 3.6 / RFC 3986 unreserved characters
    /** @param str the UTF-8 string to encode
        @return percent-encoded string with uppercase hexadecimal escapes
    */
    private:internal static string rfc5849PercentEncode(string str) {
        binary b = str.toBinary();
        string out = "";
        int len = b.size();
        for (int i = 0; i < len; ++i) {
            int c = b[i];
            if ((c >= 0x41 && c <= 0x5A)       # A-Z
                || (c >= 0x61 && c <= 0x7A)    # a-z
                || (c >= 0x30 && c <= 0x39)    # 0-9
                || c == 0x2D || c == 0x2E || c == 0x5F || c == 0x7E) { # - . _ ~
                out += chr(c);
            } else {
                out += sprintf("%%%02X", c);
            }
        }
        return out;
    }

    #! Normalizes a key using PHP parse_str() top-level key rules (after NUL truncation): strips leading
    #! ASCII spaces and translates '.', ' ', and '[' to '_'.
    private:internal static string normalizePhpKey(string k) {
        k =~ s/^ +//;
        k =~ s/[ .\[]/_/g;
        return k;
    }

    #! Compares two strings as PHP 8 \c ksort() compares string keys (SORT_REGULAR, \c zendi_smart_strcmp())
    /** Two numeric strings (as PHP's \c is_numeric_string_ex() accepts them: optional leading and trailing
        whitespace, sign, digits, decimal point and exponent, ex: \c "1e1", \c "010", \c " 9.5") compare as numbers,
        any other pair by its bytes; ported from PHP 8.4 (Zend/zend_operators.c) for Magento's OAuth 1.0a signature
        order (qore#8681)

        @param s1 the first string
        @param s2 the second string
        @return -1, 0 or 1 as \a s1 is less than, equal to or greater than \a s2

        @note the comparison is not transitive for a mix of numeric and other strings (ex: \c "9.0" < \c "1e1" as
        numbers, but \c "1e1" < \c "5a" < \c "9.0" as bytes)
    */
    static int phpSmartStrcmp(string s1, string s2) {
        *hash<auto> n1 = TypeScriptAppRestClient::phpNumericString(s1);
        *hash<auto> n2 = n1 ? TypeScriptAppRestClient::phpNumericString(s2) : NOTHING;
        if (n1 && n2) {
            float d1 = n1.dval;
            float d2 = n2.dval;
            # integers that both overflowed to the same side and are equal as doubles are compared as strings
            if (!(n1.oflow && n1.oflow == n2.oflow && d1 - d2 == 0.0)) {
                if (n1.is_double || n2.is_double) {
                    if (!n1.is_double) {
                        if (n2.oflow) {
                            return -n2.oflow;
                        }
                        return TypeScriptAppRestClient::phpNormalizeCompare(float(n1.lval) - d2);
                    }
                    if (!n2.is_double) {
                        if (n1.oflow) {
                            return n1.oflow;
                        }
                        return TypeScriptAppRestClient::phpNormalizeCompare(d1 - float(n2.lval));
                    }
                    if (!(d1 == d2 && d1.infp())) {
                        return TypeScriptAppRestClient::phpNormalizeCompare(d1 - d2);
                    }
                } else {
                    return n1.lval <=> n2.lval;
                }
            }
        }
        return TypeScriptAppRestClient::phpBinaryStrcmp(s1, s2);
    }

    #! Returns keys in the order of PHP 8 \c ksort() (SORT_REGULAR) of an array with these string keys in this order
    /** Keys that compare equal (phpSmartStrcmp()) keep their order, as PHP 8 sorts are stable; the sort algorithm is
        a port of PHP 8.4's \c zend_sort() (Zend/zend_sort.c), as the order of keys whose comparison is not transitive
        depends on it (qore#8681)

        @param key_list the keys in the order of the array
        @return the keys in the order that \c ksort() gives them
    */
    static list<string> phpKsortKeys(list<string> key_list) {
        list<int> order = range(key_list.size());
        TypeScriptAppRestClient::zendSort(key_list, \order, 0, order.size());
        return map key_list[$1], order;
    }

    #! ZEND_NORMALIZE_BOOL()
    private:internal static int phpNormalizeCompare(float n) {
        return n > 0.0 ? 1 : (n < 0.0 ? -1 : 0);
    }

    #! zend_binary_strcmp(): byte order, then length
    private:internal static int phpBinaryStrcmp(string s1, string s2) {
        binary b1 = s1.toBinary();
        binary b2 = s2.toBinary();
        int len = b1.size() < b2.size() ? b1.size() : b2.size();
        for (int i = 0; i < len; ++i) {
            if (b1[i] != b2[i]) {
                return b1[i] < b2[i] ? -1 : 1;
            }
        }
        return b1.size() <=> b2.size();
    }

    #! is \a c an ASCII digit
    private:internal static bool phpIsDigit(*int c) {
        return exists c && c >= 0x30 && c <= 0x39;
    }

    #! is \a c whitespace for PHP's numeric strings: ' ', '\\t', '\\n', '\\r', '\\v', '\\f'
    private:internal static bool phpIsNumericSpace(*int c) {
        return exists c && (c == 0x20 || c == 0x09 || c == 0x0a || c == 0x0d || c == 0x0b || c == 0x0c);
    }

    #! zend_strtod() of the ASCII string \a s from \a start: the longest prefix [+-]digits[.digits][e[+-]digits]
    /** @param end set to the offset after the number (\a start if there is none)
    */
    private:internal static float phpStrtod(binary b, string s, int start, reference<int> end) {
        int p = start;
        if (b[p] == 0x2d || b[p] == 0x2b) {
            ++p;
        }
        int mantissa_digits = 0;
        while (TypeScriptAppRestClient::phpIsDigit(b[p])) {
            ++p;
            ++mantissa_digits;
        }
        if (b[p] == 0x2e) {
            ++p;
            while (TypeScriptAppRestClient::phpIsDigit(b[p])) {
                ++p;
                ++mantissa_digits;
            }
        }
        if (!mantissa_digits) {
            end = start;
            return 0.0;
        }
        if (b[p] == 0x65 || b[p] == 0x45) {
            int e = p + 1;
            if (b[e] == 0x2d || b[e] == 0x2b) {
                ++e;
            }
            if (TypeScriptAppRestClient::phpIsDigit(b[e])) {
                while (TypeScriptAppRestClient::phpIsDigit(b[e])) {
                    ++e;
                }
                p = e;
            }
        }
        end = p;
        # the text is ASCII digits, signs, '.' and 'e' only: strtod() rounds it as zend_strtod() does
        return float(s.substr(start, p - start));
    }

    #! _is_numeric_string_ex() with a dval and allow_errors = false
    /** @return NOTHING if \a s is not numeric, otherwise a hash: \c is_double, \c lval (int), \c dval (float) and
        \c oflow (-1, 0, 1: an integer that overflowed a 64-bit long)
    */
    private:internal static *hash<auto> phpNumericString(string s) {
        binary b = s.toBinary();
        int length = b.size();
        if (!length) {
            return NOTHING;
        }
        # a numeric string has only ASCII characters other than NUL, so offsets in s and b are the same below
        for (int i = 0; i < length; ++i) {
            if (!b[i] || b[i] >= 0x80) {
                return NOTHING;
            }
        }
        # is_numeric_string_ex(): a first char above '9' is not numeric
        if (b[0] > 0x39) {
            return NOTHING;
        }
        int str = 0;
        while (TypeScriptAppRestClient::phpIsNumericSpace(b[str])) {
            ++str;
        }
        int ptr = str;
        bool neg;
        if (b[ptr] == 0x2d) {
            neg = True;
            ++ptr;
        } else if (b[ptr] == 0x2b) {
            ++ptr;
        }
        bool is_double;
        int oflow = 0;
        int digits = 0;
        # MAX_LENGTH_OF_LONG of a 64-bit long
        int max_length_of_long = 20;
        if (TypeScriptAppRestClient::phpIsDigit(b[ptr])) {
            while (b[ptr] == 0x30) {
                ++ptr;
            }
            for (; digits < max_length_of_long; ++digits, ++ptr) {
                if (TypeScriptAppRestClient::phpIsDigit(b[ptr])) {
                    continue;
                }
                if (b[ptr] == 0x2e) {
                    is_double = True;
                } else if (b[ptr] == 0x65 || b[ptr] == 0x45) {
                    int e = ptr + 1;
                    if (b[e] == 0x2d || b[e] == 0x2b) {
                        ptr = e++;
                    }
                    if (TypeScriptAppRestClient::phpIsDigit(b[e])) {
                        is_double = True;
                    }
                }
                break;
            }
            if (!is_double && digits >= max_length_of_long) {
                oflow = b[str] == 0x2d ? -1 : 1;
                is_double = True;
            }
        } else if (b[ptr] == 0x2e && TypeScriptAppRestClient::phpIsDigit(b[ptr + 1])) {
            is_double = True;
        } else {
            return NOTHING;
        }
        float dval = 0.0;
        if (is_double) {
            dval = TypeScriptAppRestClient::phpStrtod(b, s, str, \ptr);
        }
        if (ptr != length) {
            int endptr = ptr;
            while (TypeScriptAppRestClient::phpIsNumericSpace(b[endptr])) {
                ++endptr;
            }
            if (endptr != length) {
                return NOTHING;
            }
        }
        if (!is_double) {
            if (digits == max_length_of_long - 1) {
                # strcmp(&ptr[-digits], long_min_digits): the digits and any trailing whitespace after them
                int cmp = TypeScriptAppRestClient::phpBinaryStrcmp(s.substr(ptr - digits), "9223372036854775808");
                if (!(cmp < 0 || (cmp == 0 && b[str] == 0x2d))) {
                    int end;
                    return {
                        "is_double": True,
                        "lval": 0,
                        "dval": TypeScriptAppRestClient::phpStrtod(b, s, str, \end),
                        "oflow": b[str] == 0x2d ? -1 : 1,
                    };
                }
            }
            # with the sign, so that -9223372036854775808 does not overflow
            int lval = digits ? int((neg ? "-" : "") + s.substr(ptr - digits, digits)) : 0;
            return {"is_double": False, "lval": lval, "dval": 0.0, "oflow": 0};
        }
        return {"is_double": True, "lval": 0, "dval": dval, "oflow": oflow};
    }

    #! php_array_key_compare_unstable_i() and the stable fallback on the position in the array
    private:internal static int phpKsortCompare(list<string> key_list, int a, int b) {
        int rv = TypeScriptAppRestClient::phpSmartStrcmp(key_list[a], key_list[b]);
        return rv ? rv : (a > b ? 1 : -1);
    }

    #! swaps two elements of \a order
    private:internal static zendSwap(reference<list<int>> order, int a, int b) {
        int t = order[a];
        order[a] = order[b];
        order[b] = t;
    }

    #! zend_sort_3()
    private:internal static zendSort3(list<string> key_list, reference<list<int>> order, int a, int b, int c) {
        if (!(TypeScriptAppRestClient::phpKsortCompare(key_list, order[a], order[b]) > 0)) {
            if (!(TypeScriptAppRestClient::phpKsortCompare(key_list, order[b], order[c]) > 0)) {
                return;
            }
            TypeScriptAppRestClient::zendSwap(\order, b, c);
            if (TypeScriptAppRestClient::phpKsortCompare(key_list, order[a], order[b]) > 0) {
                TypeScriptAppRestClient::zendSwap(\order, a, b);
            }
            return;
        }
        if (!(TypeScriptAppRestClient::phpKsortCompare(key_list, order[c], order[b]) > 0)) {
            TypeScriptAppRestClient::zendSwap(\order, a, c);
            return;
        }
        TypeScriptAppRestClient::zendSwap(\order, a, b);
        if (TypeScriptAppRestClient::phpKsortCompare(key_list, order[b], order[c]) > 0) {
            TypeScriptAppRestClient::zendSwap(\order, b, c);
        }
    }

    #! zend_sort_4()
    private:internal static zendSort4(list<string> key_list, reference<list<int>> order, int a, int b, int c, int d) {
        TypeScriptAppRestClient::zendSort3(key_list, \order, a, b, c);
        if (TypeScriptAppRestClient::phpKsortCompare(key_list, order[c], order[d]) > 0) {
            TypeScriptAppRestClient::zendSwap(\order, c, d);
            if (TypeScriptAppRestClient::phpKsortCompare(key_list, order[b], order[c]) > 0) {
                TypeScriptAppRestClient::zendSwap(\order, b, c);
                if (TypeScriptAppRestClient::phpKsortCompare(key_list, order[a], order[b]) > 0) {
                    TypeScriptAppRestClient::zendSwap(\order, a, b);
                }
            }
        }
    }

    #! zend_sort_5()
    private:internal static zendSort5(list<string> key_list, reference<list<int>> order, int a, int b, int c, int d, int e) {
        TypeScriptAppRestClient::zendSort4(key_list, \order, a, b, c, d);
        if (TypeScriptAppRestClient::phpKsortCompare(key_list, order[d], order[e]) > 0) {
            TypeScriptAppRestClient::zendSwap(\order, d, e);
            if (TypeScriptAppRestClient::phpKsortCompare(key_list, order[c], order[d]) > 0) {
                TypeScriptAppRestClient::zendSwap(\order, c, d);
                if (TypeScriptAppRestClient::phpKsortCompare(key_list, order[b], order[c]) > 0) {
                    TypeScriptAppRestClient::zendSwap(\order, b, c);
                    if (TypeScriptAppRestClient::phpKsortCompare(key_list, order[a], order[b]) > 0) {
                        TypeScriptAppRestClient::zendSwap(\order, a, b);
                    }
                }
            }
        }
    }

    #! zend_insert_sort() of the \a nmemb elements of \a order from \a start
    private:internal static zendInsertSort(list<string> key_list, reference<list<int>> order, int start, int nmemb) {
        switch (nmemb) {
            case 0:
            case 1:
                return;
            case 2:
                if (TypeScriptAppRestClient::phpKsortCompare(key_list, order[start], order[start + 1]) > 0) {
                    TypeScriptAppRestClient::zendSwap(\order, start, start + 1);
                }
                return;
            case 3:
                TypeScriptAppRestClient::zendSort3(key_list, \order, start, start + 1, start + 2);
                return;
            case 4:
                TypeScriptAppRestClient::zendSort4(key_list, \order, start, start + 1, start + 2, start + 3);
                return;
            case 5:
                TypeScriptAppRestClient::zendSort5(key_list, \order, start, start + 1, start + 2, start + 3, start + 4);
                return;
        }
        int end = start + nmemb;
        int sentry = start + 6;
        for (int i = start + 1; i < sentry; ++i) {
            int j = i - 1;
            if (!(TypeScriptAppRestClient::phpKsortCompare(key_list, order[j], order[i]) > 0)) {
                continue;
            }
            while (j != start) {
                --j;
                if (!(TypeScriptAppRestClient::phpKsortCompare(key_list, order[j], order[i]) > 0)) {
                    ++j;
                    break;
                }
            }
            for (int k = i; k > j; --k) {
                TypeScriptAppRestClient::zendSwap(\order, k, k - 1);
            }
        }
        for (int i = sentry; i < end; ++i) {
            int j = i - 1;
            if (!(TypeScriptAppRestClient::phpKsortCompare(key_list, order[j], order[i]) > 0)) {
                continue;
            }
            while (True) {
                j -= 2;
                if (!(TypeScriptAppRestClient::phpKsortCompare(key_list, order[j], order[i]) > 0)) {
                    ++j;
                    if (!(TypeScriptAppRestClient::phpKsortCompare(key_list, order[j], order[i]) > 0)) {
                        ++j;
                    }
                    break;
                }
                if (j == start) {
                    break;
                }
                if (j == start + 1) {
                    --j;
                    if (TypeScriptAppRestClient::phpKsortCompare(key_list, order[i], order[j]) > 0) {
                        ++j;
                    }
                    break;
                }
            }
            for (int k = i; k > j; --k) {
                TypeScriptAppRestClient::zendSwap(\order, k, k - 1);
            }
        }
    }

    #! zend_sort() (a hybrid insertion sort and quick sort) of the \a nmemb elements of \a order from \a base
    private:internal static zendSort(list<string> key_list, reference<list<int>> order, int base, int nmemb) {
        while (True) {
            if (nmemb <= 16) {
                TypeScriptAppRestClient::zendInsertSort(key_list, \order, base, nmemb);
                return;
            }
            int start = base;
            int end = start + nmemb;
            int offset = nmemb >> 1;
            int pivot = start + offset;
            if (nmemb >> 10) {
                int delta = offset >> 1;
                TypeScriptAppRestClient::zendSort5(key_list, \order, start, start + delta, pivot, pivot + delta, end - 1);
            } else {
                TypeScriptAppRestClient::zendSort3(key_list, \order, start, pivot, end - 1);
            }
            TypeScriptAppRestClient::zendSwap(\order, start + 1, pivot);
            pivot = start + 1;
            int i = pivot + 1;
            int j = end - 1;
            # the partition loop of zend_sort(); "break" is its "goto done"
            while (True) {
                bool done;
                while (TypeScriptAppRestClient::phpKsortCompare(key_list, order[pivot], order[i]) > 0) {
                    ++i;
                    if (i == j) {
                        done = True;
                        break;
                    }
                }
                if (done) {
                    break;
                }
                --j;
                if (j == i) {
                    break;
                }
                while (TypeScriptAppRestClient::phpKsortCompare(key_list, order[j], order[pivot]) > 0) {
                    --j;
                    if (j == i) {
                        done = True;
                        break;
                    }
                }
                if (done) {
                    break;
                }
                TypeScriptAppRestClient::zendSwap(\order, i, j);
                ++i;
                if (i == j) {
                    break;
                }
            }
            TypeScriptAppRestClient::zendSwap(\order, pivot, i - 1);
            if (i - 1 - start < end - i) {
                TypeScriptAppRestClient::zendSort(key_list, \order, start, i - start - 1);
                base = i;
                nmemb = end - i;
            } else {
                TypeScriptAppRestClient::zendSort(key_list, \order, i, end - i);
                nmemb = i - start - 1;
            }
        }
    }

    #! Builds an OAuth 1.0a Authorization header value compatible with Magento 2.4.9's verifier
    /** Implements OAuth 1.0a HMAC signing matching \c Magento\\Framework\\Oauth\\Helper\\Request::_processRequest()
        and \c Magento\\Framework\\Oauth\\Helper\\Signature\\Hmac::normalizeParameters().

        Intentional deviations from strict RFC 5849 Section 3.4.1.3.2 to match Magento 2.4.9:
        - Duplicate parameter keys keep only the last value (Magento merges into a PHP associative array).
        - Parameters are sorted by raw, decoded key as PHP 8 \c ksort() sorts them (phpKsortKeys(): two numeric
          strings, ex: \c 1e1, \c 010, \c 9.5, compare as numbers, any other pair by bytes) before percent-encoding,
          so array indexes >= 10 (e.g. \c filter_groups[10] vs \c filter_groups[1]) and numeric-string keys match
          Magento's verifier; Magento sorts with the header's \c oauth_signature in the array, which this does too,
          and leaves it out of the signature base string (qore#8681).
        - \c application/x-www-form-urlencoded request bodies (when \a form_body is given) are merged before query
          string parameters, ignoring any \c oauth_* body keys.

        @param method HTTP method (e.g. \c "GET", \c "POST")
        @param base_url base server URL
        @param path request path (may include query string or be a full URL)
        @param oauth1_opts hash with \c consumer_key, \c consumer_secret, \c access_token, \c access_token_secret,
            and optional \c signature_method (default \c "HMAC-SHA256")
        @param timestamp optional fixed epoch seconds string (for deterministic tests)
        @param nonce optional fixed nonce string (for deterministic tests)
        @param form_body optional \c application/x-www-form-urlencoded request body string
        @return formatted \c "OAuth ..." Authorization header value
    */
    static string buildOAuth1AuthorizationHeader(string method, string base_url, *string path,
            hash<auto> oauth1_opts, *string timestamp, *string nonce, *string form_body) {
        foreach string field in (("consumer_key", "consumer_secret", "access_token", "access_token_secret")) {
            auto val = oauth1_opts{field};
            if (!exists val) {
                throw "OAUTH1-ERROR", sprintf("missing required OAuth 1.0a option %y", field);
            }
            if (val.typeCode() != NT_STRING) {
                throw "OAUTH1-ERROR", sprintf("invalid OAuth 1.0a option %y: expected string, got %s",
                    field, val.fullType());
            }
            if (!val.val()) {
                throw "OAUTH1-ERROR", sprintf("missing required OAuth 1.0a option %y: value must be a non-empty string",
                    field);
            }
        }
        string sig_method = "HMAC-SHA256";
        if (exists oauth1_opts.signature_method) {
            if (oauth1_opts.signature_method.typeCode() != NT_STRING) {
                throw "OAUTH1-ERROR", sprintf("invalid OAuth 1.0a option \"signature_method\": expected string, got %s",
                    oauth1_opts.signature_method.fullType());
            }
            if (oauth1_opts.signature_method.val()) {
                sig_method = oauth1_opts.signature_method;
            }
        }
        string digest = TypeScriptAppRestClient::resolveOAuth1Digest(sig_method);
        string full_url;
        if (path.val() && path =~ /^https?:\/\//i) {
            full_url = path;
        } else {
            string trimmed_base = regex_subst(base_url, "/+$", "");
            if (!path.val()) {
                full_url = trimmed_base + "/";
            } else if (path[0] == "/") {
                # strip any path component from base_url when path is absolute
                hash<UrlInfo> bu = parse_url(trimmed_base);
                string scheme = (bu.protocol ?? "https").lwr();
                string host = (bu.host ?? "").lwr();
                string port_part = bu.port && !((scheme == "http" && bu.port == 80)
                    || (scheme == "https" && bu.port == 443))
                    ? ":" + string(bu.port)
                    : "";
                full_url = sprintf("%s://%s%s%s", scheme, host, port_part, path);
            } else {
                full_url = trimmed_base + "/" + path;
            }
        }

        # Separate query string from normalized base URL
        string query_str = "";
        string url_no_frag = regex_subst(full_url, "#.*$", "");
        int qpos = index(url_no_frag, "?");
        string url_without_query = qpos >= 0 ? substr(url_no_frag, 0, qpos) : url_no_frag;
        if (qpos >= 0) {
            query_str = substr(url_no_frag, qpos + 1);
        }

        hash<UrlInfo> u = parse_url(url_without_query);
        string scheme = (u.protocol ?? "https").lwr();
        string host = (u.host ?? "").lwr();
        string port_part = u.port && !((scheme == "http" && u.port == 80)
            || (scheme == "https" && u.port == 443))
            ? ":" + string(u.port)
            : "";
        string norm_path = u.path.val() ? u.path : "/";
        string norm_url = sprintf("%s://%s%s%s", scheme, host, port_part, norm_path);

        string ts = timestamp.val() ? timestamp : string(get_epoch_seconds(now_utc()));
        string nc = nonce.val() ? nonce : get_random_bytes(16).toHex();

        list<list<string>> oauth_params = (
            ("oauth_consumer_key", oauth1_opts.consumer_key),
            ("oauth_nonce", nc),
            ("oauth_signature_method", sig_method),
            ("oauth_timestamp", ts),
            ("oauth_token", oauth1_opts.access_token),
            ("oauth_version", "1.0"),
        );

        # Associative map (last-value-wins) matching Magento\Framework\Oauth\Helper\Request::_processRequest().
        # Keyed by rfc5849PercentEncode(k) -> (raw_k, v) so raw decoded keys containing NUL bytes ('%00')
        # can be stored without triggering Qore's HASH-KEY-ERROR while preserving exact raw-key sorting (qore#8677).
        hash<string, list<string>> params;
        foreach list<string> kv in (oauth_params) {
            params{TypeScriptAppRestClient::rfc5849PercentEncode(kv[0])} = kv;
        }
        # Magento's array has the header's oauth_signature after the other OAuth parameters while it is sorted; it
        # takes part in the sort, which matters for keys whose comparison is not transitive (qore#8681)
        params.oauth_signature = ("oauth_signature", "");
        if (form_body.val()) {
            # Match Magento's removeNestedArrays(parse_str($body)) + unanchored _isProtocolParameter filter
            foreach string part in (form_body.split("&")) {
                if (!part.val()) {
                    continue;
                }
                int eq = index(part, "=");
                string raw_k = eq >= 0 ? substr(part, 0, eq) : part;
                string raw_v = eq >= 0 ? substr(part, eq + 1) : "";
                # In application/x-www-form-urlencoded, '+' represents space
                raw_k =~ s/\+/ /g;
                raw_v =~ s/\+/ /g;
                string k = decode_url(raw_k);
                string v = decode_url(raw_v);
                # PHP parse_str() (php_register_variable_ex) treats the key name as a C-string and truncates
                # at the first NUL byte before checking for '['/']' or translating '.', ' ', '[' to '_' (qore#8677).
                int nul = index(k, chr(0));
                if (nul >= 0) {
                    k = substr(k, 0, nul);
                }
                int lb = index(k, "[");
                if (lb >= 0 && index(k, "]", lb + 1) > lb) {
                    # Bracketed key turns the PHP base key into an array, overwriting any earlier
                    # scalar at that base key; Hmac::isValidValue() then drops the array entry (qore#8668).
                    string base_key = TypeScriptAppRestClient::normalizePhpKey(substr(k, 0, lb));
                    if (base_key.val() && base_key !~ /oauth_[a-z_-]+/) {
                        remove params{TypeScriptAppRestClient::rfc5849PercentEncode(base_key)};
                    }
                    continue;
                }
                k = TypeScriptAppRestClient::normalizePhpKey(k);
                if (k.val() && k !~ /oauth_[a-z_-]+/) {
                    params{TypeScriptAppRestClient::rfc5849PercentEncode(k)} = (k, v);
                }
            }
        }
        if (query_str.val()) {
            # Pass 1: Magento\Framework\Oauth\Helper\Request::_extractQueryStringParams() uses
            # explode('&') + explode('=') keeping only parts with count == 2 whose raw key is not a
            # protocol parameter (!_isProtocolParameter(), unanchored /oauth_[a-z_-]+/), then
            # rawurldecode() (preserving literal '+' characters, '.' and NUL bytes in keys).
            foreach string part in (query_str.split("&")) {
                if (!part.val()) {
                    continue;
                }
                # Use index()/rindex() rather than split("=") because Qore's split() drops a trailing empty element
                # (PHP explode() keeps it, so "?a[0]=" has 2 elements and "?a[0]=b=" has 3).
                int eq = index(part, "=");
                if (eq >= 0 && eq == rindex(part, "=") && substr(part, 0, eq) !~ /oauth_[a-z_-]+/) {
                    string dk = decode_url(substr(part, 0, eq));
                    string dv = decode_url(substr(part, eq + 1));
                    params{TypeScriptAppRestClient::rfc5849PercentEncode(dk)} = (dk, dv);
                }
            }
            # Pass 2: Magento\Framework\Oauth\Helper\Signature\Hmac::sign() merges removeNestedArrays(parse_str($query)):
            # - NUL bytes truncate the key name before bracket/normalization handling (PHP C-string parse_str)
            # - bracketed keys (e.g. a[0]=x+y) become nested arrays and are dropped, leaving Pass 1's literal '+'
            # - simple keys decode '+' as space and translate '.', ' ', '[' to '_' (adding e.g. q_x beside q.x)
            foreach string part in (query_str.split("&")) {
                if (!part.val()) {
                    continue;
                }
                int eq = index(part, "=");
                string raw_k = eq >= 0 ? substr(part, 0, eq) : part;
                string raw_v = eq >= 0 ? substr(part, eq + 1) : "";
                raw_k =~ s/\+/ /g;
                raw_v =~ s/\+/ /g;
                string k = decode_url(raw_k);
                string v = decode_url(raw_v);
                int nul = index(k, chr(0));
                if (nul >= 0) {
                    k = substr(k, 0, nul);
                }
                int lb = index(k, "[");
                if (lb >= 0 && index(k, "]", lb + 1) > lb) {
                    # Bracketed key turns the PHP base key into an array, overwriting any earlier
                    # scalar at that base key (from Pass 1, form body, or earlier in Pass 2);
                    # Hmac::removeNestedArrays() / isValidValue() then drops the array entry (qore#8668).
                    string base_key = TypeScriptAppRestClient::normalizePhpKey(substr(k, 0, lb));
                    if (base_key.val()) {
                        remove params{TypeScriptAppRestClient::rfc5849PercentEncode(base_key)};
                    }
                    continue;
                }
                k = TypeScriptAppRestClient::normalizePhpKey(k);
                if (k.val()) {
                    params{TypeScriptAppRestClient::rfc5849PercentEncode(k)} = (k, v);
                }
            }
        }

        # Sort by raw decoded key as PHP 8 ksort() sorts the keys (qore#8681), then leave out oauth_signature as
        # Hmac::normalizeParameters() does
        list<string> sorted_keys = TypeScriptAppRestClient::phpKsortKeys(map $1[0], params.values());
        list<list<string>> sorted_entries = map params{TypeScriptAppRestClient::rfc5849PercentEncode($1)},
            sorted_keys, $1 != "oauth_signature";
        string param_str = join("&", (
            map TypeScriptAppRestClient::rfc5849PercentEncode($1[0]) + "="
                + TypeScriptAppRestClient::rfc5849PercentEncode($1[1]),
            sorted_entries
        ));

        string base_string = method.upr() + "&"
            + TypeScriptAppRestClient::rfc5849PercentEncode(norm_url) + "&"
            + TypeScriptAppRestClient::rfc5849PercentEncode(param_str);

        string signing_key = TypeScriptAppRestClient::rfc5849PercentEncode(oauth1_opts.consumer_secret) + "&"
            + TypeScriptAppRestClient::rfc5849PercentEncode(oauth1_opts.access_token_secret);

        string signature = hmac(digest, base_string, signing_key).toBase64();

        list<list<string>> header_params = oauth_params + (("oauth_signature", signature),);
        return "OAuth " + join(", ", (
            map sprintf("%s=\"%s\"",
                TypeScriptAppRestClient::rfc5849PercentEncode($1[0]),
                TypeScriptAppRestClient::rfc5849PercentEncode($1[1])),
            header_params
        ));
    }

    #! Rethrows a clearer error when Magento's admin token endpoint refuses login, preserving Magento's message
    static rethrowMappedCustomTokenError(hash<ExceptionInfo> ex, *string token_path) {
        string desc = ex.desc ?? "";
        bool is_magento_admin_token = (token_path.val() && token_path =~ /\/integration\/admin\/token$/i)
            || desc =~ /\/integration\/admin\/token\b/i;
        if (!is_magento_admin_token) {
            return;
        }
        *string server_msg;
        *int status_code;
        # the argument can be of any type, also one that raises an exception for a key that it does not have
        auto status = TSAI::getArgValue(ex.arg, "status_code");
        if (status.typeCode() == NT_INT) {
            status_code = status;
        }
        auto deserialized_body = TSAI::getArgValue(ex.arg, "deserialized_body");
        auto body = TSAI::getArgValue(ex.arg, "body");
        auto msg = TSAI::getArgValue(deserialized_body, "message");
        if (msg.typeCode() == NT_STRING && msg.val()) {
            server_msg = msg;
        } else if ((msg = TSAI::getArgValue(body, "message")).typeCode() == NT_STRING && msg.val()) {
            server_msg = msg;
        } else if (body.typeCode() == NT_STRING && body.val()) {
            string raw_body = trim(body);
            if (raw_body =~ /^\{/) {
                try {
                    auto parsed = parse_json(raw_body);
                    if (parsed.typeCode() == NT_HASH && parsed.message.typeCode() == NT_STRING
                            && parsed.message.val()) {
                        server_msg = parsed.message;
                    }
                } catch () {
                    # keep raw body below
                }
            }
            if (!server_msg.val()) {
                server_msg = raw_body;
            }
        }
        string detail = server_msg ?? desc;
        if (detail =~ /two[- ]factor|2fa|\btfa\b|\/V1\/tfa\//i) {
            throw ex.err, sprintf("Magento refused admin username/password login because Two-Factor "
                "Authentication (2FA) is enabled on this store (%s). Configure an integration access token "
                "(access_token) or OAuth 1.0a credentials (consumer_key, consumer_secret, access_token, "
                "access_token_secret) from Magento Admin > System > Integrations instead.", detail), ex.arg;
        }
        if (server_msg.val() && exists status_code
                && (status_code == 400 || status_code == 401 || status_code == 403)) {
            throw ex.err, sprintf("Magento refused admin username/password login (HTTP %d: %s)",
                status_code, server_msg), ex.arg;
        }
    }

    #! Returns @ref True if the options are those of an OAuth2 connection whose token is sent in a header of its own
    private static bool hasOAuth2TokenHeader(hash<auto> opts) {
        return opts.token_api_key_header.val() && opts.oauth2_grant_type.val() && opts.oauth2_grant_type != "none";
    }

    #! Returns the options for the \c RestClient constructor
    /** \c RestClient takes a token that comes with \c token_api_key_header as an API key: it sends it in that
        header and keeps no token, refresh token or expiry, so it could not refresh the token of an OAuth2
        connection.  For such a connection the option is kept from it; the token is then kept as an OAuth2 token,
        and signRequest() sends it in the header as well.  \c RestClientIo, the client of the connection's ping,
        does both by itself.
    */
    private static hash<auto> getRestClientOptions(hash<auto> opts, *string app) {
        opts -= TsaiProcessState::FinishClient;
        hash<auto> rv = TypeScriptAppRestClient::isOAuth1Enabled(opts, app)
            ? opts - OAuth1OptionKeys
            : opts - ExplicitOAuth1OptionKeys;
        return TypeScriptAppRestClient::hasOAuth2TokenHeader(rv) ? rv - "token_api_key_header" : rv;
    }

    #! Called when OAuth2 login information has been received
    /** @param h the OAuth2 login response hash
        @param refresh used to distinguish an initial login from a token refresh

        A token answer that names no token type is taken as a token of the type the client already uses, a bearer
        token unless the connection says otherwise.  RFC 6749 requires \c token_type in the answer, and
        \c RestClient refuses an answer without one with \c REST-LOGIN-ERROR, but a provider can leave it out:
        Shopify's token answers have none, so an expiring Shopify token could be used until its first refresh and
        not after it (qoretechnologies/qorus#1125).  An answer nested under \c OAuth is left as it is.
    */
    hash<auto> gotOAuth2LoginInfo(hash<auto> h, *bool refresh) {
        if (!h.OAuth && !exists h.token_type && h.access_token.typeCode() == NT_STRING) {
            string type = getTokenType();
            h.token_type = type.val() ? type : "Bearer";
        }
        if (refresh) {
            return gotRefreshedLogin(h);
        }
        hash<auto> rv;
        {
            # code that the client called meanwhile (its logger) can have left a login of this client to this thread
            on_error storeLeftOptions();
            rv = takeLogin(h, False);
        }
        storeLeftOptions();
        return rv;
    }

    #! Takes the login of a refresh, which the provider may give only once
    /** A provider can replace the refresh token with each refresh and refuse the old one from then on, so the client
        takes the new login, and it is given to the \c update_options callback, also if the thread is stopped (it is
        cancelled, or its program is interrupted or at its time limit) when the answer is there.  The app's function is
        called after that: it can take long, and the login does not need it.  The options that it returns are given to
        the callback in a second step.

        The stop is only deferred while the client sets its members, not while the callback or the function runs: the
        thread ends with the next operation after them.  The error is not raised here, as RestClient takes the login
        back if this method raises an exception.
    */
    private:internal hash<auto> gotRefreshedLogin(hash<auto> h) {
        *hash<auto> new_opts;
        hash<auto> rv;
        bool reported;
        {
            # code that the client called meanwhile (its logger) can have left a login of this client to this thread
            on_error storeLeftOptions();
            rv = defer_thread_cancel(hash<auto> sub () {
                if (update_options) {
                    new_opts = RestClient::getUpdateOptionsAfterLogin(h.OAuth ? h.OAuth : h, True);
                }
                return takeLogin(h, True, \reported);
            });
        }
        # as after a first login, the function is called only if RestClient reports the login to the callback, which
        # gets its options: it does not for a client without one, and not for some copies of a client that was lent
        if (storeLeftOptions() && post_auth_code && reported) {
            try {
                *hash<auto> opts = makePostAuthCall(post_auth_code, rv, new_opts, True);
                if (opts && queueLoginOptions(opts, rv.access_token)) {
                    storeLoginOptions(self);
                }
            } catch (hash<ExceptionInfo> ex) {
                logEndedUpdate(ex);
            }
        }
        return rv;
    }

    #! Lets \c RestClient take a login, and remembers meanwhile which one this thread is taking
    /** This is kept in the client, not in the thread: the client calls its logger while it takes the login, and the
        logger can use another client, or this one, in the same thread.

        The options of the login are only queued; the caller stores them after this call.  RestClient would give them to
        the callback with a stop deferred, or when the token request has ended, which is after the app's function; the
        options of this login that it gives then are dropped (see doUpdateOptions()).

        @param h the token answer
        @param refresh if the login is that of a refresh
        @param reported set to @ref True if \c RestClient reports the login to the callback of this client
    */
    private:internal hash<auto> takeLogin(hash<auto> h, bool refresh, *reference<bool> reported) {
        string tid = gettid().toString();
        *hash<auto> outer = defer_thread_cancel(*hash<auto> sub () {
            AutoLock al(login_lock);
            *hash<auto> rv = login_takers{tid};
            # with values of any type: noteTakenOptions() adds the options
            hash<auto!> taker = {"token": (h.OAuth ? h.OAuth : h).access_token, "refresh": refresh};
            login_takers{tid} = taker;
            return rv;
        });
        on_exit defer_thread_cancel(sub () {
            AutoLock al(login_lock);
            if (outer) {
                login_takers{tid} = outer;
            } else {
                remove login_takers{tid};
            }
        });
        hash<auto> rv = RestClient::gotOAuth2LoginInfo(h, refresh);
        reported = defer_thread_cancel(bool sub () { return queueTakenLogin(tid); });
        return rv;
    }

    #! Queues the options of the login that the thread has taken, if \c RestClient has asked for them
    /** It does that only for a login that is reported to the callback of this client.  The login of a refresh is queued
        as a whole, also what has not changed: the callback can have failed for an earlier one

        @param tid the ID of this thread

        @return @ref True if \c RestClient has asked for the options
    */
    private:internal bool queueTakenLogin(string tid) {
        *hash<auto> opts;
        {
            AutoLock al(login_lock);
            *hash<auto> taker = login_takers{tid};
            if (!taker.noted) {
                return False;
            }
            opts = taker.opts;
            # for a login that another one has replaced, queueLoginOptions() keeps only what the client still has
            if (taker.token == token) {
                if (taker.refresh) {
                    opts = getWholeLogin() + opts;
                    remove login_function;
                }
                # other code has given the client another refresh token meanwhile
                if (opts.oauth2_refresh_token && opts.oauth2_refresh_token != refresh_token) {
                    remove opts.oauth2_refresh_token;
                }
            }
        }
        queueLoginOptions(opts);
        return True;
    }

    #! Returns the options with the login that the client has; called with @ref login_lock held
    private:internal hash<auto> getWholeLogin() {
        return map {$1.key: $1.value}, {
            "token": token,
            # the service can write it in another way, which some services do not accept
            "token_type": login_given.token_type ?? token_type,
            "oauth2_refresh_token": refresh_token,
            "oauth2_token_expiry": oauth2_token_expiry,
        }.pairIterator(), exists $1.value;
    }

    #! Remembers the options of a login that this thread takes; see takeLogin()
    private:internal noteTakenOptions(hash<auto> h, *hash<auto> opts) {
        defer_thread_cancel(sub () {
            string tid = gettid().toString();
            AutoLock al(login_lock);
            if (login_takers{tid} && login_takers{tid}.token == h.access_token) {
                login_takers{tid} += {"noted": True, "opts": opts};
            }
        });
    }

    #! Returns the options that \c RestClient reports without those that the callback has already
    /** \c RestClient reports a renewed login as a whole, and a login that this client has reported itself again.  An
        option is left out only if the callback was given this value, or the client was created with it: the
        client can have a token or a refresh token that was not reported yet, from a login whose thread was stopped, and
        a service can give a new refresh token with the same access token
    */
    private:internal *hash<auto> removeGivenOptions(hash<auto> new_opts) {
        return defer_thread_cancel(*hash<auto> sub () {
            AutoLock al(login_lock);
            if (!new_opts.token) {
                return new_opts;
            }
            # what the app's function returned after the login replaces the values of the login
            bool replaced = login_function && login_function.token == new_opts.token;
            # while the login is taken, or afterwards
            *hash<auto> taker = login_takers{gettid().toString()};
            *hash<auto> given = taker.noted && taker.token == new_opts.token
                ? login_given + taker.opts
                : (replaced || login_given.token == new_opts.token ? login_given : NOTHING);
            if (!given) {
                return new_opts;
            }
            if (replaced) {
                new_opts -= keys login_function.opts;
            }
            return map {$1.key: $1.value}, new_opts.pairIterator(),
                !TypeScriptAppRestClient::isGiven($1.key, $1.value, given{$1.key});
        });
    }

    #! Returns @ref True if the callback has the value of an option already
    /** The expiry of a token is calculated from the lifetime in the answer each time that it is reported, so it is a
        little later in a later report of the same login: a stored expiry that is less than a minute early is kept
    */
    private:internal static bool isGiven(string option, auto value, auto given) {
        if (value === given) {
            return True;
        }
        if (option != "oauth2_token_expiry" || value.typeCode() != NT_DATE || given.typeCode() != NT_DATE) {
            return False;
        }
        return value >= given && value < given + 1m;
    }

    #! Gives options to the \c update_options callback
    private doUpdateOptions(*LoggerInterface logger, hash<auto> new_opts) {
        # also without anything new: options are still in the client if no thread could be started to store them
        if (queueLoginOptions(removeGivenOptions(new_opts), NOTHING, new_opts.token)) {
            storeLoginOptions(logger);
        }
    }

    #! Adds options to those for the \c update_options callback, those of the newest login last
    /** One thread at a time calls the callback, with no lock held; a thread that comes meanwhile leaves its options to
        it.  Options of a login that the client has replaced are dropped, except for a refresh token that the client
        still has: the answer that replaced the login had none.

        @param new_opts the options, if any
        @param access_token the token of the login that the options belong to, if they are not of the login that this
        thread is taking
        @param report_token the token of the login that \c RestClient reported, as \a new_opts can be without it

        @return @ref True if the caller must call storeLoginOptions()
    */
    private:internal bool queueLoginOptions(*hash<auto> new_opts, *string access_token,
            *string report_token) {
        return defer_thread_cancel(bool sub () {
            AutoLock al(login_lock);
            *hash<auto> taker = login_takers{gettid().toString()};
            auto login_token = access_token ?? taker.token ?? report_token ?? new_opts.token;
            if (exists login_token && login_token != token) {
                new_opts = (refresh_token && new_opts.oauth2_refresh_token == refresh_token)
                    ? {"oauth2_refresh_token": refresh_token}
                    : NOTHING;
            } else if (!access_token && !taker && refresh_token && new_opts.oauth2_refresh_token
                    && new_opts.oauth2_refresh_token != refresh_token) {
                # RestClient read them while another thread set a login; that thread gives the whole login
                new_opts = NOTHING;
            }
            if (new_opts) {
                login_options += new_opts;
                login_given += new_opts;
                if (access_token && access_token == token) {
                    login_function = {"token": access_token, "opts": new_opts};
                }
            }
            if (!login_options || login_storing || taker) {
                return False;
            }
            return login_storing = True;
        });
    }

    #! Stores the options that this thread queued while it took a login; raises no error
    /** @return @ref False if that was ended by an error, which is logged
    */
    private:internal bool storeLeftOptions() {
        try {
            if (queueLoginOptions()) {
                storeLoginOptions(self);
            }
            return True;
        } catch (hash<ExceptionInfo> ex) {
            logEndedUpdate(ex);
            return False;
        }
    }

    #! Logs that an update of the options was ended; the caller must not raise an error, as the client has the login
    private:internal logEndedUpdate(hash<ExceptionInfo> ex) {
        try {
            LoggerWrapper::error("Connection %y: the update of the options after a refresh was ended: %s", conn.name,
                ex.err);
        } catch () {
            # a logger that takes a lock raises the error of the stop again: the client must keep the login
        }
    }

    #! Calls the \c update_options callback until there are no more options; see queueLoginOptions()
    /** If the thread is stopped, or is stopped while it calls the callback, a new thread calls the callback (again)
        with the stop deferred, and this thread ends: a callback that takes long or waits for a lock never holds a
        stopped thread.  The same is done if the logger raises an error.

        @param logger the logger for an error of the callback
    */
    private:internal storeLoginOptions(*LoggerInterface logger) {
        *hash<auto> opts;
        # a callback that was ended gets its options again, under any newer ones
        on_error defer_thread_cancel(sub () { storeLoginOptionsInThread(logger, opts); });
        while (opts = defer_thread_cancel(*hash<auto> sub () { return takeLoginOptions(); })) {
            # logs an error of the callback, also that of a stop
            RestClient::doUpdateOptions(logger, opts);
            # raises the error of a stop
            AutoLock al(login_lock);
        }
    }

    #! Leaves the options to a new thread, which gives them to the callback with a stop deferred
    /** If no thread can be started, the options stay in the client and are stored with its next ones
    */
    private:internal storeLoginOptionsInThread(*LoggerInterface logger, *hash<auto> opts) {
        {
            AutoLock al(login_lock);
            login_options = opts + login_options;
        }
        try {
            background defer_thread_cancel(sub () { storeAllLoginOptions(logger); });
        } catch (hash<ExceptionInfo> ex) {
            {
                AutoLock al(login_lock);
                login_storing = False;
            }
            LoggerWrapper::error("Connection %y: the options of a login are not stored: %s", conn.name, ex.err);
        }
    }

    #! Calls the \c update_options callback until there are no more options; an error does not end it
    /** \c RestClient logs an error of the callback; an error here is one of the logger.  The options of such a call
        are given to the next call, under the newer ones; if there is none, they stay in the client and are stored with
        its next ones.
    */
    private:internal storeAllLoginOptions(*LoggerInterface logger) {
        *hash<auto> failed;
        while (*hash<auto> opts = takeLoginOptions(failed)) {
            try {
                RestClient::doUpdateOptions(logger, opts);
                remove failed;
            } catch () {
                failed = opts;
            }
        }
    }

    #! Returns the options for the next call of the callback; without any, this thread's turn is over
    /** @param failed options that the callback did not take; they stay in the client if this thread's turn is over
    */
    private:internal *hash<auto> takeLoginOptions(*hash<auto> failed) {
        AutoLock al(login_lock);
        if (!login_options) {
            login_options = failed;
            login_storing = False;
            return;
        }
        # an older refresh token is kept only if there is no newer one
        return failed + remove login_options;
    }

    #! Return OAuth2 options
    /** @return a hash of OAuth2 options
    */
    hash<auto> getOAuth2Options() {
        return conn.getOAuth2Options();
    }

    #! Scrubs secret URL path segments from any exception raised during a REST request
    hash<auto> doRequest(string m, string path, auto body, *reference<hash<auto>> info, softbool decode_errors = True,
            *hash<auto> hdr, *softbool assume_content_type, *code signer, *bool no_auth_retry,
            *int max_response_bytes) {
        try {
            return RestClient::doRequest(m, path, body, \info, decode_errors, hdr, assume_content_type, signer,
                no_auth_retry, max_response_bytes);
        } catch (hash<ExceptionInfo> ex) {
            if (conn && conn.hasSecretUrlPath()) {
                TSAI::raiseStop(ex);
                rethrow ex.err, conn.scrubSecretUrlText(ex.desc), conn.scrubSecretUrlValue(ex.arg);
            }
            rethrow;
        }
    }

    #! Reads OAuth2 token metadata without authenticating or updating this client's token state
    /** @param introspection_url provider's absolute token introspection endpoint
        @param token access token to inspect, which can differ from this client's token

        With \c oauth2_alt_token_url configured, sends a signed form POST to that endpoint using
        the callback and header installed with \c setAltTokenSigner(). The form contains
        \c oauth2_operation=introspect, \c oauth2_token_url=introspection_url, \c client_id,
        \c token, and \c token_type_hint=access_token, plus opaque \c oauth2_token_args.
        Credentials and token-exchange fields are excluded from those extra arguments.
        The alternate service supplies provider credentials and returns the metadata object directly.

        Otherwise sends a form POST to the provider using the configured client credentials and
        token endpoint authentication options. A separate client isolates both paths from token
        refresh, persistence callbacks and logging. There is no fallback between the two paths.

        The request has the token in it, and a direct one has the client secret as well, so it is sent only to an
        address that starts with \c "https://". With \c oauth2_alt_token_url configured, this applies to both
        addresses, as the alternate service sends the token on to \a introspection_url. A server on this host is
        accepted without encryption, as for a token request of \c RestClient.

        @return provider metadata; the caller must validate activity and provider-specific scopes
        @throw OAUTH2-INTROSPECTION-ERROR configuration, signing, transport, or response failure;
            the exception contains no request or response data; if an address is not encrypted, nothing is sent, and
            the description names the option or argument with the address
        @note Configure endpoints and signing before using or copying clients. A signer shared by
            concurrently used clients must be thread safe. Activity and scope formats are provider-specific.
        @par Example
        Inspect a connection's access grant before a protected operation:
        @code{.py}
TypeScriptAppRestClient client = cast<TypeScriptAppRestClient>(connection.get(False));
hash<auto> metadata = client.introspectOAuth2Token(
    "https://provider.example.test/oauth/introspect", client.getToken());
        @endcode
        @since TypeScriptActionInterface 1.1
    */
    hash<auto> introspectOAuth2Token(string introspection_url, string token) {
        hash<auto> oauth = getOAuth2Options();
        bool delegated = oauth.oauth2_alt_token_url.val();
        if (!delegated && introspection_url.val()) {
            # the client secret of the operator goes only to the app's own introspection address
            oauth.oauth2_client_secret = TsaiProcessState::Internal.getIntrospectionSecret(conn, introspection_url,
                oauth.oauth2_client_secret);
        }
        if (!introspection_url.val() || !token.val() || !oauth.oauth2_client_id.val()
                || (delegated ? (!alt_token_signer || !alt_token_signer_header.val())
                    : !oauth.oauth2_client_secret.val())) {
            throw "OAUTH2-INTROSPECTION-ERROR", "Token introspection requires an endpoint, token and client ID, "
                "and either client credentials or an alternate endpoint with a configured request signer.";
        }
        *string refusal;
        try {
            hash<auto> request = {
                "client_id": oauth.oauth2_client_id,
                "token": token,
                "token_type_hint": "access_token",
            };
            hash<auto> hdr = {"Accept": "application/json"};
            if (delegated) {
                request = (oauth.oauth2_token_args ?? {})
                    - ("client_secret", "grant_type", "code", "redirect_uri", "refresh_token", "code_verifier",
                        "username", "password", "assertion", "client_assertion", "client_assertion_type")
                    + request + {"oauth2_operation": "introspect", "oauth2_token_url": introspection_url};
            } else if (oauth.oauth2_token_use_basic_auth || oauth.oauth2_token_auth_secret_only) {
                # OAuth2 Basic credentials are individually form-encoded (RFC 6749 section 2.3.1).
                hdr.Authorization = "Basic " + (oauth.oauth2_token_use_basic_auth
                    ? sprintf("%s:%s", mime_get_urlencoded_string(oauth.oauth2_client_id),
                        mime_get_urlencoded_string(oauth.oauth2_client_secret))
                    : sprintf("%s:", oauth.oauth2_client_secret)).toBase64();
                if (oauth.oauth2_token_use_basic_auth) {
                    remove request.client_id;
                }
            } else {
                request.client_secret = oauth.oauth2_client_secret;
            }
            refusal = delegated
                ? getUnencryptedIntrospectionError(oauth.oauth2_alt_token_url, "oauth2_alt_token_url", request)
                : getUnencryptedIntrospectionError(introspection_url, "introspection_url");
            if (refusal) {
                throw "OAUTH2-INTROSPECTION-ERROR";
            }
            # this client uses no proxy; it trusts the CA certificates of the connection, if any
            *SSLTrustStore trust = TsaiProcessState::Internal.getIntrospectionTrust(conn);
            RestClient inspector((trust ? {"ssl_trust_store": trust} : {}) + {
                "url": delegated ? oauth.oauth2_alt_token_url : introspection_url,
                "data": "url",
                "ssl_verify_cert": True,
                "max_redirects": 0,
                "timeout": getTimeout(),
                "connect_timeout": getConnectTimeout(),
                "headers": hdr,
            }, True);
            auto metadata = delegated
                ? inspector.doSignedRequest(alt_token_signer_header, alt_token_signer, "POST", "", request).body
                : inspector.restPost("", request).body;
            if (metadata.typeCode() != NT_HASH) {
                throw "OAUTH2-INTROSPECTION-ERROR", "Invalid token metadata response.";
            }
            return metadata;
        } catch () {
            throw "OAUTH2-INTROSPECTION-ERROR", refusal ?? "Cannot retrieve token metadata. Check the introspection "
                "endpoint, credentials or request signer, service support, and connectivity.";
        }
    }

    #! Returns why an introspection request is not sent, if a server would get the token without encryption
    /** @param url the address that the request is sent to
        @param name the name of the option or argument with \a url, for the description
        @param request the request to an alternate service, which sends the token on to its \c oauth2_token_url; the
        parts of this address are filled in from the request

        @return the description of the error, which names the option or argument but not the address; @ref nothing if the
        request can be sent
    */
    private:internal *string getUnencryptedIntrospectionError(string url, string name, *hash<auto> request) {
        list<hash<auto>> addresses = ({"url": url, "name": name},);
        if (request) {
            foreach string target in (RestClient::getAlternateTokenTargets(request)) {
                push addresses, {"url": target, "name": "introspection_url"};
            }
        }
        foreach hash<auto> address in (addresses) {
            # RestClient takes an address without a scheme for a path, but here each one is complete: the server that
            # gets the token would be reached without encryption, or is not known
            if (address.url !~ /^https?:\/\//i) {
                return sprintf("The token introspection request was not sent, because the address in %y does not start "
                    "with \"https://\"%s.", address.name,
                    address.url =~ /^{{/ ? " or with a part that has a value in the request" : "");
            }
            try {
                RestClient::checkTokenRequestEncryption(address.url, address.url, address.name);
            } catch (hash<ExceptionInfo> ex) {
                if (ex.err != "OAUTH2-TOKEN-URL-NOT-ENCRYPTED") {
                    rethrow;
                }
                return sprintf("The token introspection request was not sent, because the server in %y would get the "
                    "token without encryption. Use an address that starts with \"https://\".", address.name);
            }
        }
    }

    #! Returns the connection of the client
    TypeScriptAppRestConnection getAppConnection() {
        return conn;
    }

    #! Returns the connection that a client was created with, whatever a subclass returns
    private:internal static TypeScriptAppRestConnection getCreatedConnection(TypeScriptAppRestClient client) {
        return client.created_conn;
    }

    #! Copies a client whose constructor also requires the TypeScript connection
    private AbstractRestClient copySelf(hash<auto> opts) {
        if (token_header) {
            # not among the options that RestClient saved: getRestClientOptions() kept it from it
            opts.token_api_key_header = token_header;
        }
        # the copy can belong to the module: see finishCreated()
        bool finish = conn.hasSecretUrlPath() && SandboxManager::isSandboxed();
        if (finish) {
            opts{TsaiProcessState::FinishClient} = True;
        }
        # RestClient::copyWithUrl() gives the copy the token signer of this client with the origin that it signs for
        RestClient copy = cast<RestClient>(Class::getClass(self).newObject(conn, opts, True));
        if (finish) {
            TypeScriptAppRestClient::finishCreated(cast<TypeScriptAppRestClient>(copy));
        }
        return copy;
    }

    #! Returns options to update after an OAuth2 login
    private *hash<auto> getUpdateOptionsAfterLogin(hash<auto> h, *bool refresh) {
        *hash<auto> rv = RestClient::getUpdateOptionsAfterLogin(h, refresh);
        # the names only, here and below: the token answer and the options taken from it hold the tokens
        LoggerWrapper::debug("Connection %y app %y post-auth answer: %y options: %y (post_auth: %y) refresh: %y",
            conn.name, conn.getAppName(), keys h, keys rv, post_auth, refresh);
        # do not call "post_auth" when refreshing
        if (post_auth && !refresh) {
            rv += makePostAuthCall(post_auth, h, rv, refresh);
        }
        # "post_auth_code" is called after each login; after a refresh, gotRefreshedLogin() calls it
        if (post_auth_code && !refresh) {
            rv += makePostAuthCall(post_auth_code, h, rv, refresh);
        }
        LoggerWrapper::debug("Connection %y app %y post-auth options: %y", conn.name, conn.getAppName(), keys rv);
        noteTakenOptions(h, rv);
        return rv;
    }

    #! Calls an app's post-auth function after a login and returns the options it adds
    /** @param call the function
        @param h the login answer
        @param new_opts the options taken from the answer
        @param refresh @ref True if the login refreshed the token: the connection then has the function's options
        from its first login, so a failure is logged and the options are kept; it is not raised, as the client would
        then drop the new token, and with it a refresh token that the provider has replaced

        @throw CONNECTION-OPTION-ERROR the function refused an option after a first login
        @throw TYPESCRIPT-POST-AUTH-ERROR the function failed otherwise after a first login
    */
    private *hash<auto> makePostAuthCall(hash<AsyncCallInfo> call, hash<auto> h, *hash<auto> new_opts,
            *bool refresh) {
        *hash<auto> rv;
        try {
            rv = TypeScriptActionDataProviderBase::getAsyncValueArgs(self, call, {
                "conn_name": conn.name,
            } + get_post_auth_args(conn.getConnectionSchemeInfo(), {
                "url": getURL(),
            } + conn.getRealOptions() + new_opts, h));
            rv = drop_tls_options(rv, call.label);
            # We have to use the connection scheme if a URL was returned
            if (rv.url && rv.url =~ /^https?:\/\//) {
                rv.url = regex_subst(rv.url, "^https?://", conn.getType() + "://");
            }
            info("Connection %y app %y post-auth adding options: %y", conn.name, conn.getAppName(), keys rv);
        } catch (hash<ExceptionInfo> ex) {
            LoggerWrapper::error("Error executing %s for connection %y: %s (new_opts: %y)", call.label, conn.name,
                TSAI::getErrorLine(ex), keys new_opts);
            if (!refresh) {
                TypeScriptAppRestConnection::raisePostAuthError(conn.getAppName(), call.label, ex);
            }
        }

        hash<auto> config = {
            "url": rv.url ?? getURL(),
            "opts": conn.getRealOptions() + new_opts + rv,
        };
        config = TypeScriptActionInterface::getRestConfig(conn.getAppName(), config);
        if (config.url.val()) {
            setURL(AbstractConnection::getRealUrl(config.url, conn.getConnectionSchemeInfo(), conn.getType()));
        }
        return rv;
    }
}

#! Module-private helper for secret URL path masking and scrubbing (not part of the public API, qore#8630)
#! Must stay non-public (not exported) so sandboxed code cannot call scrub/mask helpers directly (A-B1).
class TypeScriptSecretUrlScrubber {
    #! Replaces \a target in \a text at token/path boundaries
    static string replaceAtBoundary(string text, string target, string replacement, bool require_left) {
        if (!target.val() || !text.val()) {
            return text;
        }
        int tlen = target.length();
        int pos = text.find(target);
        if (pos < 0) {
            return text;
        }
        string out = "";
        int cursor = 0;
        int text_len = text.length();
        while (pos >= 0) {
            int end = pos + tlen;
            bool left_ok = !require_left || pos == 0
                || text[pos - 1] =~ /[\/\s"'=(,:]/;
            bool right_ok = end == text_len
                || text[end] =~ /[\/?#\s"'),;\]\.:>&]/;
            if (left_ok && right_ok) {
                out += text.substr(cursor, pos - cursor) + replacement;
                cursor = end;
                pos = text.find(target, end);
            } else {
                pos = text.find(target, pos + 1);
            }
        }
        if (cursor == 0) {
            return text;
        }
        return out + text.substr(cursor);
    }

    #! Replaces a single URL path segment \a seg in \a text only in path context (preceded by "/" but not "//")
    static string replacePathSegment(string text, string seg, string replacement) {
        if (!seg.val() || !text.val()) {
            return text;
        }
        int slen = seg.length();
        int pos = text.find(seg);
        if (pos < 0) {
            return text;
        }
        string out = "";
        int cursor = 0;
        int text_len = text.length();
        while (pos >= 0) {
            int end = pos + slen;
            bool left_ok = pos > 0 && text[pos - 1] == "/" && (pos < 2 || text[pos - 2] != "/");
            bool right_ok = end == text_len
                || text[end] =~ /[\/?#\s"'),;\]:>&]/;
            if (left_ok && right_ok) {
                out += text.substr(cursor, pos - cursor) + replacement;
                cursor = end;
                pos = text.find(seg, end);
            } else {
                pos = text.find(seg, pos + 1);
            }
        }
        if (cursor == 0) {
            return text;
        }
        return out + text.substr(cursor);
    }

    #! Masks secret segments in a URL path (and any query string) according to \a secret_url_path
    static string maskUrlPath(string path, auto secret_url_path) {
        if (!secret_url_path || !path.val() || path == "/") {
            return path;
        }
        int qpos = path.find("?");
        int fpos = path.find("#");
        int split_pos = qpos >= 0 && fpos >= 0 ? min(qpos, fpos) : (qpos >= 0 ? qpos : fpos);
        string path_only = split_pos >= 0 ? path.substr(0, split_pos) : path;
        bool has_query = qpos >= 0;

        string masked_path;
        if (path_only.val() && path_only != "/") {
            if (secret_url_path.typeCode() == NT_STRING && secret_url_path.val()) {
                try {
                    *list<*string> groups = regex_extract(path_only, secret_url_path);
                    if (groups) {
                        masked_path = path_only;
                        bool replaced = False;
                        foreach *string g in (groups) {
                            if (g.val()) {
                                masked_path = replace(masked_path, g, "<masked>");
                                replaced = True;
                            }
                        }
                        if (!replaced) {
                            masked_path = regex_subst(path_only, "(?:" + secret_url_path + ").*$", "<masked>");
                        }
                    } else if (regex(path_only, secret_url_path)) {
                        # No capture group: mask from the start of the match to the end of the path so a secret
                        # following a matched prefix is never left exposed
                        masked_path = regex_subst(path_only, "(?:" + secret_url_path + ").*$", "<masked>");
                    } else {
                        # Fail closed when a declared secret path regex does not match the path shape
                        masked_path = "/<masked>";
                    }
                    if (path_only[0] == "/" && (!masked_path.val() || masked_path[0] != "/")) {
                        masked_path = "/" + masked_path;
                    }
                } catch () {
                    # Fail closed on any regex compilation or PCRE execution error
                    masked_path = "/<masked>";
                }
            } else {
                masked_path = "/<masked>";
            }
        } else {
            masked_path = path_only;
        }
        return masked_path + (has_query ? "?<masked>" : "");
    }

    #! Masks secret path segments (and any query string) in a URL string while preserving scheme and authority
    static string maskSafeUrl(string url_str, auto secret_url_path) {
        if (!secret_url_path || !url_str.val()) {
            return url_str;
        }
        int scheme_end = url_str.find("://");
        int auth_start = scheme_end >= 0 ? scheme_end + 3 : 0;
        int slash_pos = url_str.find("/", auth_start);
        int q_pos = url_str.find("?", auth_start);
        int h_pos = url_str.find("#", auth_start);
        int path_start = -1;
        foreach int p in ((slash_pos, q_pos, h_pos)) {
            if (p >= 0 && (path_start < 0 || p < path_start)) {
                path_start = p;
            }
        }
        if (path_start < 0) {
            return url_str;
        }
        return url_str.substr(0, path_start)
            + TypeScriptSecretUrlScrubber::maskUrlPath(url_str.substr(path_start), secret_url_path);
    }

    #! Scrubs raw secret URL path segments from \a text using \a raw_path and \a secret_url_path (idempotent)
    static string scrubText(string text, *string raw_path, auto secret_url_path) {
        if (!secret_url_path || !text.val()) {
            return text;
        }
        if (!raw_path.val() || raw_path == "/") {
            return text;
        }
        int qpos = raw_path.find("?");
        string path_only = qpos >= 0 ? raw_path.substr(0, qpos) : raw_path;
        *string raw_query = qpos >= 0 && qpos + 1 < raw_path.length() ? raw_path.substr(qpos + 1) : NOTHING;

        # Normalize trailing slash on path_only so URLs with or without a trailing slash match both forms
        string norm_path = path_only;
        while (norm_path.length() > 1 && norm_path[norm_path.length() - 1] == "/") {
            norm_path = norm_path.substr(0, norm_path.length() - 1);
        }

        if (norm_path.val() && norm_path != "/") {
            bool scrubbed_by_groups = False;
            if (secret_url_path.typeCode() == NT_STRING && secret_url_path.val()) {
                try {
                    *list<*string> groups = regex_extract(norm_path, secret_url_path);
                    if (groups) {
                        list<string> tokens = ();
                        foreach *string g in (groups) {
                            if (g.val() && g != "<masked>") {
                                push tokens, g;
                            }
                        }
                        if (tokens) {
                            # Replace longest tokens first to avoid partial overlap
                            tokens = sort(tokens, int sub (string a, string b) {
                                return b.length() <=> a.length();
                            });
                            foreach string tok in (tokens) {
                                text = TypeScriptSecretUrlScrubber::replaceAtBoundary(text, tok, "<masked>", True);
                            }
                            scrubbed_by_groups = True;
                        }
                    }
                } catch () {
                    # Fall through to whole-path masking on regex error
                }
            }
            if (!scrubbed_by_groups) {
                string masked_norm = TypeScriptSecretUrlScrubber::maskUrlPath(norm_path, secret_url_path);
                while (masked_norm.length() > 1 && masked_norm[masked_norm.length() - 1] == "/") {
                    masked_norm = masked_norm.substr(0, masked_norm.length() - 1);
                }
                text = TypeScriptSecretUrlScrubber::replaceAtBoundary(text, norm_path, masked_norm, False);
                # Also handle a relative path starting directly with the secret path (no leading slash)
                if (norm_path[0] == "/" && norm_path.length() > 1) {
                    string no_lead = norm_path.substr(1);
                    string masked_no_lead = masked_norm[0] == "/" ? masked_norm.substr(1) : masked_norm;
                    int nlen = no_lead.length();
                    if (text.length() >= nlen && text.substr(0, nlen) == no_lead
                            && (text.length() == nlen || text[nlen] =~ /[\/?#]/)) {
                        text = masked_no_lead + text.substr(nlen);
                    }
                }
                # Also scrub individual non-trivial path segments (length >= 3) so sibling paths under the
                # secret (e.g. redirects to /links/<SEC>/other) are masked for True and no-group regex apps
                list<string> segs = ();
                foreach string seg in (norm_path.split("/")) {
                    if (seg.length() >= 3 && seg != "<masked>") {
                        push segs, seg;
                    }
                }
                if (segs) {
                    segs = sort(segs, int sub (string a, string b) {
                        return b.length() <=> a.length();
                    });
                    foreach string seg in (segs) {
                        text = TypeScriptSecretUrlScrubber::replacePathSegment(text, seg, "<masked>");
                    }
                }
            }
        }
        if (raw_query.val()) {
            text = TypeScriptSecretUrlScrubber::replaceAtBoundary(text, "?" + raw_query, "?<masked>", False);
        }
        return text;
    }

    #! Recursively scrubs raw secret URL path segments from \a val using \a raw_path and \a secret_url_path
    static auto scrubValue(auto val, *string raw_path, auto secret_url_path) {
        if (!secret_url_path || !exists val) {
            return val;
        }
        switch (val.typeCode()) {
            case NT_STRING:
                return TypeScriptSecretUrlScrubber::scrubText(val, raw_path, secret_url_path);
            case NT_HASH:
                return map {$1.key: TypeScriptSecretUrlScrubber::scrubValue($1.value, raw_path,
                    secret_url_path)}, val.pairIterator();
            case NT_LIST:
                return map TypeScriptSecretUrlScrubber::scrubValue($1, raw_path, secret_url_path), val;
            default:
                return val;
        }
    }
}

#! Asynchronous REST client class for apps provided by the TypeScript API
/** The client of the connection's ping (@ref TypeScriptAppRestConnection::getAsyncImpl()).  A monitored connection
    is pinged far more often than it is used otherwise, so this is the client that refreshes its token.

    @since TypeScriptActionInterface 1.1
*/
public class TypeScriptAppRestClientIo inherits RestClientIo::RestClientIo {
    private:internal {
        #! OAuth 1.0a signing credentials when configured by an app's post-auth hook
        *hash<auto> oauth1_opts;
        #! Custom token path (saved for auth error mapping)
        *string custom_token_path_saved;
        #! Parent connection when constructed from TypeScriptAppRestConnection
        *TypeScriptAppRestConnection conn;
        #! App name (saved for copySelf() and secret URL path masking)
        *string app_name_saved;
        #! Secret URL path spec resolved from app_name when constructed without conn
        auto secret_url_path_saved;
        #! Raw URL path from opts.url when constructed without conn
        *string raw_url_path_saved;
    }

    #! Creates the client
    /** @param opts the client's options, as @ref TypeScriptAppRestConnection::getConnectionOptions() returns them
        @param shared_mgr an optional connection manager to share, as for \c RestClientIo
        @param app_name an optional app name used to check OAuth 1.0a opt-in and secret URL path masking; omitting
            \a app_name (2-argument construction) or naming an app without a \c secret_url_path rule leaves URL
            paths unmasked
        @param conn an optional parent connection used to wire secret URL path masking

        @throw RESTCLIENTIO-ERROR if the \c url option is missing or invalid
    */
    constructor(hash<auto> opts, *HttpClientIo::HttpClientConnectionManager shared_mgr, *string app_name,
            *TypeScriptAppRestConnection conn)
            : RestClientIo(TypeScriptAppRestClientIo::getMaskedOptions(conn,
                TypeScriptAppRestClient::isOAuth1Enabled(opts, app_name)
                    ? opts - TypeScriptAppRestClient::OAuth1OptionKeys
                    : opts - TypeScriptAppRestClient::ExplicitOAuth1OptionKeys), shared_mgr) {
        oauth1_opts = TypeScriptAppRestClient::extractOAuth1Options(opts, app_name);
        custom_token_path_saved = opts.custom_token_path;
        self.conn = conn;
        app_name_saved = app_name;
        if (conn && conn.hasSecretUrlPath() && self.hasCallableMethod("setUrlPathMask")) {
            # set already for sandboxed code; see getMaskedOptions()
            if (!hasUrlPathMask()) {
                call_object_method(self, "setUrlPathMask", string sub (string p) {
                    return conn.scrubSecretUrlText(p);
                });
            }
        } else if (!conn && app_name.val()) {
            auto sup = TypeScriptActionInterface::getSecretUrlPathForApp(app_name);
            if (sup) {
                secret_url_path_saved = sup;
                # Note: for a copyWithUrl() sibling, raw_url_path_saved comes from the copy's own opts.url; any
                # parent-URL secret segment is still masked via the mask closure copied by RestClientIo::copyWithUrl()
                if (opts.url.val()) {
                    try {
                        raw_url_path_saved = parse_url(opts.url).path;
                    } catch () {
                        # leave raw_url_path_saved unset if opts.url cannot be parsed
                    }
                }
                if (self.hasCallableMethod("setUrlPathMask")) {
                    call_object_method(self, "setUrlPathMask", string sub (string p) {
                        return TypeScriptSecretUrlScrubber::scrubText(p, raw_url_path_saved,
                            secret_url_path_saved);
                    });
                }
            }
        }
    }

    #! Returns the client's options with the URL path mask of its connection
    /** The mask of a connection with a secret part in its URL path is always the client's: a mask source in the
        options is used only if it is a client of the same connection, as for a copy; see copySelf().

        A client that the module creates for sandboxed code belongs to the module, so its constructor cannot set the
        mask with setUrlPathMask(); it gets the mask of a synchronous client of the connection, which sandboxed code
        can neither change nor remove
    */
    private:internal static hash<auto> getMaskedOptions(*TypeScriptAppRestConnection conn, hash<auto> opts) {
        if (!conn || !conn.hasSecretUrlPath()) {
            return opts;
        }
        auto given = remove opts.url_path_mask_source;
        if (given instanceof TypeScriptAppRestClientIo) {
            TypeScriptAppRestClientIo client = cast<TypeScriptAppRestClientIo>(given);
            if (client.conn == conn && client.hasUrlPathMask()) {
                return opts + {"url_path_mask_source": client};
            }
        }
        if (!SandboxManager::isSandboxed()) {
            return opts;
        }
        TypeScriptAppRestClient source(conn,
            conn.getConnectionOptions() + {TsaiProcessState::FinishClient: True}, True);
        return opts + {"url_path_mask_source": TsaiProcessState::Internal.clientFinish(source)};
    }

    #! Preserves app_name and conn on copies created by copyWithUrl()
    private RestClient::AbstractRestClient copySelf(hash<auto> opts) {
        return cast<RestClient::AbstractRestClient>(
            Class::getClass(self).newObject(opts + (conn && conn.hasSecretUrlPath()
                ? {"url_path_mask_source": self}
                : {}), mgr, app_name_saved, conn));
    }

    #! Scrubs secret URL path segments from an exception and returns {desc, arg}, or NOTHING if no masking applies
    private:internal *hash<auto> scrubException(hash<ExceptionInfo> ex) {
        if (conn && conn.hasSecretUrlPath()) {
            return {
                "desc": conn.scrubSecretUrlText(ex.desc),
                "arg": conn.scrubSecretUrlValue(ex.arg),
            };
        }
        if (secret_url_path_saved) {
            return {
                "desc": TypeScriptSecretUrlScrubber::scrubText(ex.desc, raw_url_path_saved, secret_url_path_saved),
                "arg": TypeScriptSecretUrlScrubber::scrubValue(ex.arg, raw_url_path_saved, secret_url_path_saved),
            };
        }
    }

    #! Scrubs secret URL path segments from exceptions raised during async requests
    private hash<RestClient::RestResponseInfo> restDoRequestIntern(string method, string path,
            auto body, *hash<auto> hdr, bool raw,
            *timeout request_timeout_ms, *int max_response_bytes,
            *hash<RestClient::RestRequestContext> request_context) {
        try {
            return RestClientIo::restDoRequestIntern(method, path, body, hdr, raw, request_timeout_ms,
                max_response_bytes, request_context);
        } catch (hash<ExceptionInfo> ex) {
            *hash<auto> scrubbed = scrubException(ex);
            if (scrubbed) {
                TSAI::raiseStop(ex);
                rethrow ex.err, scrubbed.desc, scrubbed.arg;
            }
            rethrow;
        }
    }

    #! Scrubs secret URL path segments from exceptions raised when building responses (including RestFuture::get())
    private hash<RestClient::RestResponseInfo> buildResponse(hash<auto> raw,
            bool req_error_passthru, bool req_allow_any_response, string method,
            string path, *hash<auto> request_headers, *data request_body,
            *hash<RestClient::RestRequestContext> request_context) {
        try {
            return RestClientIo::buildResponse(raw, req_error_passthru, req_allow_any_response, method, path,
                request_headers, request_body, request_context);
        } catch (hash<ExceptionInfo> ex) {
            *hash<auto> scrubbed = scrubException(ex);
            if (scrubbed) {
                TSAI::raiseStop(ex);
                rethrow ex.err, scrubbed.desc, scrubbed.arg;
            }
            rethrow;
        }
    }

    #! Adds OAuth 1.0a Authorization header when configured (standard requests)
    private hash<auto> prepareRequest(string method, reference<string> path, auto body,
            reference<*hash<auto>> hdr, *hash<RestClient::RestRequestContext> request_context) {
        hash<auto> rv = RestClientIo::prepareRequest(method, \path, body, \hdr, request_context);
        signOAuth1IfNeeded(method, path, rv.serialized_body, \hdr);
        return rv;
    }

    #! Adds OAuth 1.0a Authorization header when configured (raw requests)
    private hash<auto> prepareRawRequest(string method, reference<string> path, *data body,
            reference<*hash<auto>> hdr, *hash<RestClient::RestRequestContext> request_context) {
        hash<auto> rv = RestClientIo::prepareRawRequest(method, \path, body, \hdr, request_context);
        signOAuth1IfNeeded(method, path, body, \hdr);
        return rv;
    }

    private:internal signOAuth1IfNeeded(string method, string path, *data body, reference<*hash<auto>> hdr) {
        if (oauth1_opts) {
            *string form_body = TypeScriptAppRestClient::extractFormUrlEncodedBody(body, hdr);
            hdr.authorization = TypeScriptAppRestClient::buildOAuth1AuthorizationHeader(
                method, getUrl(), path, oauth1_opts, NOTHING, NOTHING, form_body);
        }
    }

    #! Maps Magento admin 2FA refusal on custom token acquisition to an actionable error message
    private hash<auto> customGetTokenIntern() {
        try {
            return RestClientIo::customGetTokenIntern();
        } catch (hash<ExceptionInfo> ex) {
            TypeScriptAppRestClient::rethrowMappedCustomTokenError(ex, custom_token_path_saved);
            rethrow;
        }
    }

    #! Called when a token answer has been received
    /** @param h the token answer

        A token answer that names no token type is taken as a token of the type the client already uses, as
        @ref TypeScriptAppRestClient::gotOAuth2LoginInfo() takes it: \c RestClientIo refuses one with
        \c OAUTH2-ERROR, so the ping of a connection with an expiring Shopify token failed from the token's last
        ten minutes on, and the connection never got another token (qoretechnologies/qorus#1125).

        An app's post-auth calls are not made here, as @ref TypeScriptAppRestClient makes them: they ask the app's
        JavaScript with blocking I/O, which Qore refuses on the thread that runs a monitored connection's ping
        (\c SOCKET-SYNC-ON-IO-THREAD-ERROR).  An option that has to follow the token cannot come from such a call;
        the Shopify app names the header of its token with \c token_api_key_header instead, which this client's
        base class sends with every token it gets.
    */
    private hash<auto> gotOAuth2LoginInfo(hash<auto> h) {
        if (!h.OAuth && !exists h.token_type && h.access_token.typeCode() == NT_STRING) {
            h.token_type = getTokenType();
        }
        return RestClientIo::gotOAuth2LoginInfo(h);
    }
}

#! Generic class for app REST connection for an app provided by the TypeScript API
public class TypeScriptAppRestConnection inherits RestConnection {
    private {
        string scheme;
        #! App name in lower case for use with most internal APIs
        string app;
        #! Case-sensitive app name for reporting the app name
        string appname;
        transient hash<ConnectionSchemeInfo> info;
        *hash<string, bool> url_template_options;

        transient Mutex m();
        # the members for the cache have initial values, so that no value in serialized data is taken
        transient hash<string, Condition> cmap = {};
        transient hash<string, int> wmap = {};
        transient hash<string, int> pmap = {};
        #! The values that the app caches for the connection
        /** A value in serialized data is not taken: a transient member with an initial value gets that value
        */
        transient hash<auto> cache = {};
    }

    # the calls of the app are not readable by subclasses (qoretechnologies/qore#6749)
    private:internal {
        #! not used: the functions of the app are looked up when they are called (getPostAuthCalls())
        /** The members stay declared so that a value in serialized data is found and refused, whatever it is
            (checkRestoredData()); no version of the module writes one
        */
        transient auto post_auth;
        #! not used; see \c post_auth
        transient auto post_auth_code;
        auto secret_url_path;
        #! the owner in the configuration that the connection was created with; \c internal_info is public
        /** Never part of the serialized data, which any code can write
        */
        transient *hash<auto> owner;
        #! the tenant that the host's resolver gave while the connection was created; no other tenant is ever used
        /** Set only by the constructor, for a tenant's connection (getCreationTenant()); a copy keeps it
        */
        transient *string creation_tenant;
        #! @ref True only if a constructor made the connection, or the one that it is a copy of
        /** The initial value is also assigned after deserialization, whatever the data has: the owner of a deserialized
            connection is not known
        */
        transient bool constructed = False;
        #! the digest of the URL and the options after the constructor called the app's functions; see isPostAuthDone()
        /** Empty if they were not all called, or one of them gave no options.  The initial value is also assigned after
            deserialization, whatever the data has
        */
        transient string post_auth_state = "";
        #! @ref True if \c info was looked up in this process; see getSchemeInfo()
        /** The initial value is also assigned after deserialization, whatever the data has
        */
        transient bool info_known = False;
        #! @ref True if a constructor made the connection while its app had no post-auth function
        /** A login then calls no function, also if the app is not registered any more when its answer arrives; a copy
            keeps it, and a restored connection does not know it
        */
        transient bool no_post_auth = False;
        #! serializes the calls of the app's functions that are due for the last login; see callDueFunctions()
        transient Mutex due_lock();
        #! the safe URL in the data of a restored connection, which the app's rule masks when it is known
        /** Declared before \c data_checked, whose initial value sets it
        */
        transient *string restored_safe_url;
        #! checks a restored connection
        /** The initial value is made after the other members have been restored; a connection that is being created has
            no names yet, and a copy has those of its original
        */
        transient bool data_checked = checkRestoredData();
        #! @ref True for a connection that getProbe() made, whose configuration is checked by the code that uses it
        transient bool probe = False;
        #! the owner if a tenant's code created or deserialized the connection: used in place of \c owner
        transient *hash<auto> restricted_owner = TypeScriptAppRestConnection::getRestrictedOwner();

        #! Gives the methods for the owner of a connection to the module's own code
        static bool internal_set = TsaiProcessState::setInternal({
            "isTenantMarked": \TypeScriptAppRestConnection::isTenantMarked(),
            "resolveTenant": \TypeScriptAppRestConnection::resolveTenant(),
            "isOwnTenant": \TypeScriptAppRestConnection::isOwnTenant(),
            "isMadeByRestrictedCode": \TypeScriptAppRestConnection::isMadeByRestrictedCode(),
            "hasGroupKey": \TypeScriptAppRestConnection::hasGroupKey(),
            "warnMissingOwner": \TypeScriptAppRestConnection::warnMissingOwner(),
            "getIntrospectionSecret": \TypeScriptAppRestConnection::getIntrospectionSecret(),
            "getIntrospectionTrust": \TypeScriptAppRestConnection::getIntrospectionTrust(),
        });

        #! Writes the owner's marks into the \c internal_info of a connection that the module made; see writeInfo()
        /** Made while the module is initialized, before any code of a tenant runs
        */
        static code write_info
            = SandboxManager::createSystemPolicyCall(\TypeScriptAppRestConnection::writeInfoIntern());

        #! the names of the connections that warnMissingOwner() has logged; under missing_owner_lock
        static hash<string, bool> missing_owner = {};
        static Mutex missing_owner_lock();
        #! the most connections that warnMissingOwner() logs in a process
        const MaxMissingOwners = 1000;

        #! the headers that describe a message and hold nothing private, in lower case (see getPrivateHeaderNames())
        const MessageHeaders = {
            "accept": True,
            "accept-charset": True,
            "accept-encoding": True,
            "accept-language": True,
            "cache-control": True,
            "connection": True,
            "content-encoding": True,
            "content-language": True,
            "content-length": True,
            "content-type": True,
            "date": True,
            "expect": True,
            "pragma": True,
            "transfer-encoding": True,
            "user-agent": True,
        };
        #! the key of the digests of this process: the options hold credentials, and no digest can be compared outside
        static binary state_key = get_random_bytes(32);
        #! the key of a constructor's own variable that markConfig() sets
        const PostAuthMark = "post_auth_mark";

        #! the option that says that the app's post-auth functions are due for the last login; see callDueFunctions()
        const PostAuthDue = "post_auth_due";
        #! the tokens of a login answer, which the options have, and \c post_auth_due does not
        const DueTokenNames = ("access_token", "refresh_token");
    }

    #! Creates the object
    #! creates the TypeScriptAppRestConnection object
    /** @param name the name of the connection
        @param description connection description
        @param url the URL for the connection
        @param attributes various attributes. See below
        @param options connection options

        See @ref ConnectionProvider::AbstractConnection "AbstractConnection" for its constructor \c attributes and \c options reference.

        @throw CONNECTION-OPTION-ERROR missing or invalid connection option
    */
    constructor(string name, string description, string url, hash<auto> attributes = {}, hash<auto> options = {})
            : RestConnection(TypeScriptAppRestConnection::markConfig({
                "name": name,
                "desc": description,
                "url": url,
                "opts": options,
            }, \options), attributes) {
        constructed = True;
        no_post_auth = TypeScriptAppRestConnection::hadNoPostAuthCalls(app);
        setPostAuthState(options);
    }

    #! creates the TypeScriptAppRestConnection object
    /** @param config with the following keys:
        - name (required string): the connection name
        - display_name (optional string): the display name
        - short_desc (optional string): a short description in plain text
        - desc (optional string): a long description with markdown formatting
        - url (required string): the connection URL
        - opts (optional hash): connection options
        - logger (optional LoggerInterface object): logger for the connection
        - post_auth_done (optional bool): @ref True if \c opts has the options of the app's post-auth functions already,
          as the options of a connection that was created before have them: the functions are not called again.  An
          app's function can also check the options, such as the address that a user has given: a host gives this key
          only for options that this module itself has produced for the connection and that nobody has changed since;
          see @ref isPostAuthDone().  The connection has the URL in \c url then, also if the app has a fixed URL or
          takes it from an option; if that URL has no host, as \c "tsrest-app://", the app's own URL is used.
          Ignored if the calling code is restricted
        @param attr optional connection attributes
        - monitor (optional bool): should the connection be monitored? Default: True
        - enabled (optional bool): is the connection enabled? Default: True
        - locked (optional bool): is the connection locked? Default: False
        - debug_data (optional bool): debug data? Default: False
        - tags (optional hash): tags for the connection; no default value

        If the keys \c sandboxed and \c group_namespace are a tenant's and the host has set a tenant context resolver,
        the resolver is asked for the tenant here; see @ref typescriptactioninterface_connection_owner.

        @throw CONNECTION-OPTION-ERROR missing or invalid connection option or attribute
        @throw TS-TENANT-ERROR the owner of the connection is not known
    */
    constructor(hash<auto> config, *hash<auto> attr)
            : RestConnection(TypeScriptAppRestConnection::markConfig(config, \config), attr) {
        owner = config{"sandboxed", "group_namespace"};
        constructed = True;
        no_post_auth = TypeScriptAppRestConnection::hadNoPostAuthCalls(app);
        creation_tenant = TypeScriptAppRestConnection::getCreationTenant(config);
        setPostAuthState(config);
    }

    #! Resets per-instance cache synchronization state on copy while keeping already-cached values
    /** A copy (including via \c getLentCopy() or \c getLentFilePathCopy()) made while
        another thread is computing a value in @ref getSetCacheValue() must not inherit \c m, \c cmap, \c wmap,
        or \c pmap, or calls for that key on the copy would wait forever for a broadcast that will never arrive.
    */
    copy() {
        m = new Mutex();
        cmap = {};
        wmap = {};
        pmap = {};
    }

    #! Returns @ref True if a connection is marked as a tenant's
    /** The marks are those of the connection's \c internal_info and those that the connection was created with, which
        no other code can change; a copy of the connection keeps both.  A method of the class, so that a subclass has no
        part in the answer.

        @param conn the connection
        @param tenants @ref True if the host has set a tenant context resolver

        @throw TS-TENANT-ERROR the connection was deserialized, and the host has tenants
    */
    private:internal static bool isTenantMarked(AbstractConnection conn, bool tenants) {
        *hash<auto> owner = TypeScriptAppRestConnection::getOwner(conn);
        if (owner.unknown && tenants) {
            TypeScriptAppRestConnection::refuseUnknownOwner(conn);
        }
        # an object in the marks has methods of its own under these names: call_pseudo() judges the value by its type
        return call_pseudo(conn.internal_info.sandboxed, "toBool")
            || TypeScriptAppRestConnection::isTenantOwner(owner);
    }

    #! Returns @ref True if restricted code made the connection
    /** The sandbox of this code governs the connection as long as it exists, whichever code uses it
    */
    private:internal static bool isMadeByRestrictedCode(AbstractConnection conn) {
        return TypeScriptAppRestConnection::getOwner(conn).restricted ?? False;
    }

    #! Refuses the use of a deserialized connection, whose data can be any code's
    private:internal static refuseUnknownOwner(AbstractConnection conn) {
        string desc = sprintf("connection %y of app %y is not used: a connection restored from serialized data has no "
            "known owner; create it from its configuration", conn.name,
            cast<TypeScriptAppRestConnection>(conn).appname);
        TSAI::error("%s", desc);
        throw "TS-TENANT-ERROR", desc;
    }

    #! Returns @ref True if the keys of a configuration, or the owner of a connection, are a tenant's
    /** Any value of \c group_namespace but @ref nothing and @ref null is a tenant's identification
    */
    private:internal static bool isTenantOwner(*hash<auto> h) {
        # an object in the marks has methods of its own under these names: call_pseudo() judges the value by its type
        return call_pseudo(h.sandboxed, "toBool") || TypeScriptAppRestConnection::hasGroup(h);
    }

    #! Returns @ref True if a connection was created with a \c group_namespace by code that is not restricted
    private:internal static bool hasGroupKey(AbstractConnection conn) {
        return TypeScriptAppRestConnection::hasGroup(TypeScriptAppRestConnection::getOwner(conn));
    }

    #! Returns @ref True if the keys of a configuration, or the owner of a connection, are those of the host's own
    private:internal static bool isHostOwner(*hash<auto> h) {
        return h.sandboxed === False && !TypeScriptAppRestConnection::hasGroup(h);
    }

    #! Returns @ref True if a configuration has a \c group_namespace
    private:internal static bool hasGroup(*hash<auto> h) {
        # an object in the marks has methods of its own under these names: call_pseudo() judges the value by its type
        return exists h.group_namespace && call_pseudo(h.group_namespace, "typeCode") != NT_NULL;
    }

    #! Returns @ref True if a connection was created as the one of the tenant whose restricted code calls
    /** If the host has tenants, code whose sandbox has no isolation domain is no known tenant's

        @param resolver the host's tenant context resolver, if it has set one
        @param conn the connection
    */
    private:internal static bool isOwnTenant(*code resolver, AbstractConnection conn) {
        *hash<auto> owner = TypeScriptAppRestConnection::getOwner(conn);
        *string domain = (new V8::SandboxCapture()).getIsolationDomain();
        if (resolver && !domain.val()) {
            return False;
        }
        if (owner.restricted) {
            return owner.domain === domain;
        }
        return resolver && TypeScriptAppRestConnection::isTenantOwner(owner)
            && TypeScriptAppRestConnection::resolveTenant(resolver, conn).tenant === domain;
    }

    #! Asks the host's resolver for the tenant context of a connection
    /** For a connection that was created as a tenant's, see resolveCreatedTenant().  A deserialized connection is used
        only by a tenant's own code: the context must be the one of the isolation domain of the calling code.

        @throw TS-TENANT-ERROR the connection was created as the host's own and has a tenant context, or its
        \c internal_info has a \c group_namespace or another value than @ref False for \c sandboxed, sandboxed code of
        another tenant, or restricted code without an isolation domain, created the connection, or the connection was
        deserialized and the calling code is not the tenant's, or the resolver gives a tenant's connection another
        tenant than the one of its creation
    */
    private:internal static *hash<auto> resolveTenant(code resolver, AbstractConnection conn) {
        *hash<auto> owner = TypeScriptAppRestConnection::getOwner(conn);
        if (owner.unknown) {
            *string domain = SandboxManager::isSandboxed()
                ? (new V8::SandboxCapture()).getIsolationDomain()
                : NOTHING;
            if (!domain.val()) {
                TypeScriptAppRestConnection::refuseUnknownOwner(conn);
            }
            *hash<auto> rv = call_function(resolver, conn);
            if (rv.tenant !== domain) {
                TypeScriptAppRestConnection::refuseUnknownOwner(conn);
            }
            return rv;
        }
        if (!owner.restricted && TypeScriptAppRestConnection::isTenantOwner(owner)) {
            return TypeScriptAppRestConnection::resolveCreatedTenant(resolver, conn, owner);
        }
        bool host = TypeScriptAppRestConnection::isHostOwner(owner);
        # any code that has the connection can write in it: no key makes the host's connection a tenant's, and a call
        # for a connection whose owner is contradictory is not made at all
        if (host) {
            if (TypeScriptAppRestConnection::hasGroup(conn.internal_info)) {
                TypeScriptAppRestConnection::refuseHostOwner(conn, "its internal_info has the key "
                    "\"group_namespace\"");
            }
            if (exists conn.internal_info.sandboxed && conn.internal_info.sandboxed !== False) {
                TypeScriptAppRestConnection::refuseHostOwner(conn, "its internal_info has another value for this key");
            }
        }
        *hash<auto> ctx = call_function(resolver, conn);
        if (ctx && host) {
            TypeScriptAppRestConnection::refuseHostOwner(conn, "the host gives it a tenant context");
        }
        if (ctx && owner.restricted && (!owner.domain.val() || ctx.tenant != owner.domain)) {
            string desc = sprintf("connection %y is not used: it was created by %s", conn.name, owner.domain.val()
                ? "the code of another tenant than the host's resolver gives"
                : "code whose sandbox has no isolation domain");
            TSAI::error("%s", desc);
            throw "TS-TENANT-ERROR", desc;
        }
        return ctx;
    }

    #! Asks the host's resolver for the tenant context of a connection that was created as a tenant's
    /** The resolver gets the connection itself first, as a host can know its connections by the object.  Any code that
        has the connection can write its \c internal_info, also while the resolver reads it, so the answer is used only
        if it names the tenant that the resolver gave when the connection was created.  Otherwise the resolver gets a
        copy with the owner of the creation in \c internal_info, and its answer must name that tenant too.  If the
        tenant is not known from the creation, the answer for the copy is used, unless the one for the connection
        itself names another tenant.

        @param resolver the host's tenant context resolver
        @param conn the connection
        @param owner the owner that the connection was created with

        @throw TS-TENANT-ERROR the resolver gives another tenant than the one of the creation, or two tenants
    */
    private:internal static *hash<auto> resolveCreatedTenant(code resolver, AbstractConnection conn,
            hash<auto> owner) {
        *string tenant = cast<TypeScriptAppRestConnection>(conn).creation_tenant;
        *hash<auto> ctx;
        *string err;
        try {
            ctx = call_function(resolver, conn);
        } catch (hash<ExceptionInfo> ex) {
            if (TypeScriptAppRestConnection::isStopError(ex)) {
                rethrow;
            }
            err = ex.err;
        }
        if (tenant && ctx.tenant === tenant) {
            return ctx;
        }

        # not limited to the value type that the hash has now
        hash<auto!> marked_info = conn.internal_info ?? {};
        marked_info += {
            "sandboxed": True,
            "group_namespace": owner.group_namespace,
        };
        # a copy has the class of the connection
        TypeScriptAppRestConnection copy = cast<TypeScriptAppRestConnection>(conn.copy());
        TypeScriptAppRestConnection::writeInfo(copy, marked_info, True);
        *hash<auto> rv = call_function(resolver, copy);
        if (rv && (tenant ? rv.tenant !== tenant : (ctx && ctx.tenant !== rv.tenant))) {
            string desc = sprintf("connection %y is not used: the host's resolver gives %s", conn.name, tenant
                ? "another tenant than when the connection was created"
                : "the connection and its copy different tenants");
            TSAI::error("%s", desc);
            throw "TS-TENANT-ERROR", desc;
        }
        if (err) {
            TypeScriptAppRestConnection::logResolverError(conn.name, err, "for the connection itself; its answer for a "
                "copy is used");
        }
        return rv;
    }

    #! Logs an error of the host's resolver that is not raised to the caller, with its code only
    /** The work goes on without the entry if the logger refuses it for the calling code (qoretechnologies/qore#8934)
    */
    private:internal static logResolverError(*string name, string err, string what) {
        try {
            TSAI::error("connection %y: the host's resolver raised %y %s", name, err, what);
        } catch (hash<ExceptionInfo> ex) {
            if (TypeScriptAppRestConnection::isStopError(ex)) {
                rethrow;
            }
        }
    }

    #! Returns the tenant that the host's resolver gives a connection that is being created as a tenant's
    /** The resolver gets a connection of the module with the same configuration, which no other code has.  The
        connection is created also if the resolver has no answer; the tenant is not known then.

        @param config the configuration of the connection that is being created

        @return the tenant, or @ref nothing if the connection is not a tenant's, a tenant's code creates it, no
        resolver is set, or the resolver gives no tenant
    */
    private:internal static *string getCreationTenant(hash<auto> config) {
        if (_tsrc_probe || !TypeScriptAppRestConnection::isTenantOwner(config) || TenantActionRunner::isTenantCode()
            || !TsaiProcessState::Internal.runnerHasResolver()) {
            return;
        }
        try {
            TypeScriptAppRestConnection probe = TypeScriptAppRestConnection::getProbe(
                config - ("sandboxed", "group_namespace"));
            TypeScriptAppRestConnection::writeInfo(probe, {
                "sandboxed": True,
                "group_namespace": config.group_namespace,
            });
            auto tenant = TsaiProcessState::Internal.runnerCallResolver(probe).tenant;
            if (tenant.typeCode() == NT_STRING && tenant.val()) {
                return tenant;
            }
        } catch (hash<ExceptionInfo> ex) {
            if (TypeScriptAppRestConnection::isStopError(ex)) {
                rethrow;
            }
            TypeScriptAppRestConnection::logResolverError(config.name, ex.err, "while the connection was created; its "
                "tenant is not known from the creation");
        }
    }

    #! Returns @ref True for an exception that ends the calling code's work: it is never taken as an answer
    private:internal static bool isStopError(hash<ExceptionInfo> ex) {
        return ex.err =~ /^(THREAD-CANCELLED|PROGRAM-INTERRUPTED|SANDBOX-.*|.*-LIMIT.*)$/;
    }

    #! Logs an error, once for each connection name in a process, for a connection that is used without an owner
    /** Called for a call of the host's own code if the host has a resolver, the resolver gives the connection no tenant
        context and the connection is not marked as a tenant's.  A connection that was created as the host's own is not
        logged.  The call never fails for the log entry: if the logger refuses it, the next call logs it.
    */
    private:internal static warnMissingOwner(AbstractConnection conn) {
        if (!(conn instanceof TypeScriptAppRestConnection) || cast<TypeScriptAppRestConnection>(conn).probe) {
            return;
        }
        if (TypeScriptAppRestConnection::isHostOwner(TypeScriptAppRestConnection::getOwner(conn))) {
            return;
        }
        string name = conn.name;
        try {
            bool last;
            {
                AutoLock al(missing_owner_lock);
                if (missing_owner{name} || missing_owner.size() >= MaxMissingOwners) {
                    return;
                }
                missing_owner{name} = True;
                last = missing_owner.size() == MaxMissingOwners;
            }
            on_error {
                AutoLock al(missing_owner_lock);
                remove missing_owner{name};
            }
            TSAI::error("connection %y has no known owner: it was created without the key \"sandboxed\" in its "
                "configuration, and the host gives it no tenant context; it is used as the host's own, but a later "
                "version will refuse it: create the host's own connections with \"sandboxed\": False%s", name,
                last ? "; other connections without the key are no longer logged" : "");
        } catch (hash<ExceptionInfo> ex) {
            # the logger can refuse the entry of the calling code (qoretechnologies/qore#8934)
        }
    }

    #! Refuses the use of a connection that was created as the host's own, but has the mark of a tenant's
    private:internal static refuseHostOwner(AbstractConnection conn, string reason) {
        string desc = sprintf("connection %y is not used: it was created with the key \"sandboxed\" with False, but %s",
            conn.name, reason);
        TSAI::error("%s", desc);
        throw "TS-TENANT-ERROR", desc;
    }

    #! Returns the owner that a connection was created with; \c unknown is set for a deserialized one
    private:internal static *hash<auto> getOwner(AbstractConnection conn) {
        if (conn instanceof TypeScriptAppRestConnection) {
            TypeScriptAppRestConnection c = conn;
            return c.restricted_owner ?? (c.constructed ? c.owner : {"unknown": True});
        }
    }

    #! Returns the owner of a connection that a tenant's code creates or deserializes, or @ref nothing
    /** The host can govern its own code with a sandbox too: such code may use uncontrolled APIs and has no isolation
        domain (TenantActionRunner::isTenantCode()), and its configuration counts as that of code that no sandbox
        governs
    */
    private:internal static *hash<auto> getRestrictedOwner() {
        if (TenantActionRunner::isTenantCode()) {
            return {
                "restricted": True,
                "sandboxed": True,
                "domain": (new V8::SandboxCapture()).getIsolationDomain(),
            };
        }
    }

    #! Gets or sets a cached value
    /** If the value for \a key is not yet cached, calls \a get (with any additional arguments) without holding
        the cache mutex so concurrent callers for other keys are not blocked, while concurrent callers for the
        same \a key wait for the in-flight computation to finish.  If \a get throws an exception, nothing is
        stored and any waiting thread retries.

        @note The callback \a get must not ask for a key of the same connection: asking for the same \a key on the
        calling thread raises \c LOCK-ERROR, and cross-key cycles between two threads would deadlock.
        @note A return value of @ref nothing is not cached and is recomputed on each call.

        @throw LOCK-ERROR the calling thread recursively requested the same \a key while computing it
    */
    auto getSetCacheValue(string key, code get, ...) {
        m.lock();
        on_exit m.unlock();

        while (True) {
            if (exists (auto v = cache{key})) {
                return v;
            }
            if (!pmap{key}) {
                pmap{key} = gettid();
                break;
            }
            if (pmap{key} == gettid()) {
                throw "LOCK-ERROR", sprintf("TID %d called TypeScriptAppRestConnection::getSetCacheValue() "
                    "recursively for key %y", gettid(), key);
            }
            if (!cmap{key}) {
                cmap{key} = new Condition();
            }
            ++wmap{key};
            {
                on_exit {
                    if (!--wmap{key}) {
                        remove wmap{key};
                        remove cmap{key};
                    }
                }
                cmap{key}.wait(m);
            }
        }

        auto val;
        bool ok = False;
        {
            on_exit {
                remove pmap{key};
                if (ok) {
                    cache{key} = val;
                }
                if (cmap{key}) {
                    cmap{key}.broadcast();
                }
            }
            {
                m.unlock();
                on_exit defer_thread_cancel(sub () { m.lock(); });
                val = call_function_args(get, argv);
                ok = True;
            }
        }
        return val;
    }

    #! Returns the app name
    *string getAppName() {
        return appname;
    }

    #! Returns @ref True if the connection's options have those of the app's post-auth functions
    /** This is the state at the time of the call.  A host that describes the connection to another process asks with
        the values of its description instead, as another thread can change the connection meanwhile.

        @return @ref True if the constructor of this connection, or of the one that it is a copy of, called all
        post-auth functions of the app in this process, each of them gave options, and \c url and \c opts are the same
        as after the constructor, with their types; the order of the options does not count.  @ref False in all other
        cases, such as:
        - the app has no post-auth function, or a function gave no options
        - the connection has an OAuth2 login: its functions are called at the login
        - the functions were not called, as the configuration has \c post_auth_done
        - the connection was restored from serialized data
        - the URL or an option has changed, or an option is an object or code

        @note
        - It says nothing about the owner of the connection.
        - It raises no error, sends no request, waits for nothing and calls no code in an option: if the values cannot
          be compared, the answer is @ref False, also in a thread that is being stopped

        @since %TypeScriptActionInterface 1.5
    */
    bool isPostAuthDone() {
        return isPostAuthDone(url, opts);
    }

    #! Returns @ref True if the given options have those of the app's post-auth functions
    /** A host that describes the connection to another process gives the configuration key \c post_auth_done there
        only if this method returns @ref True for the URL and the options of the description.  The answer is right
        whatever another thread does with the connection at the same time.

        @param url the URL to compare with the one that the connection had after its constructor
        @param opts the options to compare with those that the connection had after its constructor

        @return as isPostAuthDone(), but for the given values in place of the present \c url and \c opts

        @since %TypeScriptActionInterface 1.5
    */
    bool isPostAuthDone(string url, *hash<auto> opts) {
        return post_auth_state != ""
            && post_auth_state == TypeScriptAppRestConnection::getStateDigest(url, opts);
    }

    #! returns the type
    string getType() {
        return scheme;
    }

    #! Returns @ref True if this connection's app masks secret URL path segments
    bool hasSecretUrlPath() {
        return boolean(getSecretUrlPath());
    }

    #! Scrubs the connection's raw secret URL path segments from a diagnostic or error string (idempotent)
    string scrubSecretUrlText(string text) {
        return TypeScriptSecretUrlScrubber::scrubText(text, urlh.path, getSecretUrlPath());
    }

    #! Returns a request or response line for an error text: without the user information and the query of a URL
    /** If \a conn is a TypeScriptAppRestConnection with secret URL path masking, these segments are masked as well
    */
    static *string scrubRequestUri(auto conn, *string uri) {
        if (uri.val()) {
            uri = regex_subst(uri, "://[^/?#@\\s]*@", "://", RE_Global);
            uri = regex_subst(uri, "[?#]\\S*", "", RE_Global);
        }
        if (uri.val() && conn instanceof TypeScriptAppRestConnection
                && cast<TypeScriptAppRestConnection>(conn).hasSecretUrlPath()) {
            return cast<TypeScriptAppRestConnection>(conn).scrubSecretUrlText(uri);
        }
        return uri;
    }

    #! Recursively scrubs the connection's raw secret URL path from strings in a diagnostic value
    auto scrubSecretUrlValue(auto val) {
        return TypeScriptSecretUrlScrubber::scrubValue(val, urlh.path, getSecretUrlPath());
    }

    #! Scrubs secret URL path segments from a PingInfo hash
    private:internal hash<PingInfo> scrubPingInfo(hash<PingInfo> rv) {
        if (getSecretUrlPath()) {
            if (rv.info.val()) {
                rv.info = scrubSecretUrlText(rv.info);
            }
            if (rv.ex) {
                if (rv.ex.desc.val()) {
                    rv.ex.desc = scrubSecretUrlText(rv.ex.desc);
                }
                if (exists rv.ex.arg) {
                    rv.ex.arg = scrubSecretUrlValue(rv.ex.arg);
                }
            }
            if (rv.ping_info) {
                rv.ping_info = scrubSecretUrlValue(rv.ping_info);
            }
        }
        return rv;
    }

    #! Pings the connection with ping flags and scrubs secret URL path segments from failed ping diagnostics
    /** Note: @ref ConnectionProvider::AbstractConnection::ping(bool) delegates to this overload.
    */
    hash<PingInfo> ping(int ping_flags = 0) {
        try {
            return scrubPingInfo(RestConnection::ping(ping_flags));
        } catch (hash<ExceptionInfo> ex) {
            if (getSecretUrlPath()) {
                TSAI::raiseStop(ex);
                rethrow ex.err, scrubSecretUrlText(ex.desc), scrubSecretUrlValue(ex.arg);
            }
            rethrow;
        }
    }

    #! Returns connection info with secret URL path segments masked unless \c with_passwords is @ref True
    hash<ConnectionInfo> getInfo(*hash<auto> opts) {
        hash<ConnectionInfo> h = RestConnection::getInfo(opts);
        if (!opts.with_passwords && h.url_hash && h.url_hash.path.val()) {
            h.url_hash.path = TypeScriptSecretUrlScrubber::maskUrlPath(h.url_hash.path, getSecretUrlPath());
        }
        return h;
    }

    #! Returns the options of the connection without the values of its sensitive options
    /** The app says which options are sensitive.  For a restored connection whose app is not known in this process, or
        has not been started here yet, no value is shown: the information does not start an app, as a list asks all its
        connections for it, and an error would stop the information of all of them.  After the first use of the
        connection the values of the options that are not sensitive are shown

        @param opts the options of the connection

        @return the options to show
    */
    private *hash<auto> getSafeOptions(*hash<auto> opts) {
        if (!hasSchemeInfo()) {
            return opts ? (map {$1: "<masked>"}, keys opts) : opts;
        }
        return RestConnection::getSafeOptions(opts);
    }

    #! Returns @ref True if the connection requires OAuth2 authorization before it can be used
    /** For a restored connection whose app is not known in this process, or has not been started here yet, the answer
        does not start an app, as the information of the connection (@ref getInfo()) has it

        @return @ref True if the connection requires OAuth2 authorization
    */
    bool needsAuth() {
        if (hasSchemeInfo()) {
            return RestConnection::needsAuth();
        }
        *string grant_type = getOAuth2GrantType();
        return needs_auth || ((grant_type == "authorization_code" || grant_type == "implicit")
            && (!opts.token.val() || (opts.oauth2_token_expiry && now_us() > opts.oauth2_token_expiry))
            && (!opts.oauth2_refresh_token.val() || !opts.oauth2_auto_refresh));
    }

    #! Returns the OAuth2 grant type that the connection authenticates with, if any
    /** The features of a connection say if it uses OAuth2 or another credential, such as a key: with them, the
        extended information of a restored connection does not start an app
    */
    private *string getOAuth2GrantType() {
        # the app is not set yet while the constructor of the base class checks the options
        if (!app.val() || hasSchemeInfo()) {
            return RestConnection::getOAuth2GrantType();
        }
        return features{RCF_OAUTH2} ? opts.oauth2_grant_type : NOTHING;
    }

    #! Returns @ref True if the description of the app's connections can be had without starting the app
    private:internal bool hasSchemeInfo() {
        if (!info_known) {
            # the registered schemes only: getScheme() would start the app, or wait for its start
            *hash<ConnectionSchemeInfo> known = ConnectionSchemeCache::get(){scheme};
            return known ? setSchemeInfo(known) : False;
        }
        return True;
    }

    #! Returns the safe URL for display, connection info, and ping results
    private string getShownUrl() {
        string shown = RestConnection::getShownUrl();
        return TypeScriptSecretUrlScrubber::maskSafeUrl(shown, getSecretUrlPath());
    }

    #! Checks if restricted code may use the connection
    /** @param sandboxed the caller is restricted; determined from the calling code if not given

        @throw APP-SANDBOX-ACCESS-DENIED the caller is restricted and may not use the app, or the app could not be
        started
    */
    checkSandboxAccess(*bool sandboxed) {
        RestConnection::checkSandboxAccess(sandboxed);
        if (sandboxed ?? SandboxManager::isRestricted()) {
            TsaiProcessState::Internal.checkAppAccess(app);
        }
    }

    #! Returns an unconnected client for a non-blocking poll operation
    /** @return an unconnected client

        @throw APP-SANDBOX-ACCESS-DENIED the caller is restricted and may not use the app, or the app could not be
        started
    */
    object getPollImpl() {
        if (SandboxManager::isRestricted()) {
            checkSandboxAccess(True);
        }
        return RestConnection::getPollImpl();
    }

    #! Starts a non-blocking ping of the connection
    /** @param logger an optional logger for the poll operation

        @return the poll operation

        @throw APP-SANDBOX-ACCESS-DENIED the caller is restricted and may not use the app, or the app could not be
        started
    */
    Qore::AbstractPollOperation startPollConnect(*Logger::LoggerInterface logger) {
        if (SandboxManager::isRestricted()) {
            checkSandboxAccess(True);
        }
        # the ping's options are taken before its client is made
        callDueFunctions();
        return RestConnection::startPollConnect(logger);
    }

    #! Starts a non-blocking HTTP request on the connection
    /** @param method the HTTP method
        @param path the request path
        @param body the request body
        @param headers optional request headers
        @param logger an optional logger for the poll operation

        @return the poll operation

        @throw APP-SANDBOX-ACCESS-DENIED the caller is restricted and may not use the app, or the app could not be
        started
    */
    Qore::AbstractPollOperation startPollRequest(string method, string path, auto body, *hash<auto> headers,
            *Logger::LoggerInterface logger) {
        if (SandboxManager::isRestricted()) {
            checkSandboxAccess(True);
        }
        # no request is sent without the options of the app's functions
        callDueFunctions();
        return RestConnection::startPollRequest(method, path, body, headers, logger);
    }

    #! returns a data provider object for this connection
    /** @param constructor_options any additional constructor options for the data provider

        @return a data provider object for this connection

        @throw APP-SANDBOX-ACCESS-DENIED the caller is restricted and may not use the app, or the app could not be
        started
    */
    DataProvider::AbstractDataProvider getDataProvider(*hash<auto> constructor_options) {
        if (SandboxManager::isRestricted()) {
            TsaiProcessState::Internal.checkAppAccess(app, True);
        }
        # this call can start the app, or wait for its start: the declarations are checked when the app has started
        return TypeScriptActionInterface::getDataProvider(app, self);
    }

    #! Return OAuth2 options
    /** @return a hash of OAuth2 options
    */
    hash<auto> getOAuth2Options() {
        hash<auto> rv = RestConnection::getOAuth2Options();
        if (getUrlTemplateOptions()) {
            hash<auto> opts = getConnectionOptions();
            map rv{$1} = opts{$1}, ("oauth2_auth_url", "oauth2_token_url"), rv{$1}.val() && opts{$1}.val();
        }
        # the host's code exchange gets the operator's client secret for a connection that can use it
        if (TypeScriptOperatorOAuth2::isWord(rv)) {
            if (*string secret = TypeScriptOperatorOAuth2::getForHost(app, orig_opts ?? {}, isWorkspaceConnection(),
                    getUrlTemplateOptions())) {
                rv.oauth2_client_secret = secret;
            }
        }
        return rv;
    }

    #! Returns @ref True if restricted code (a workspace) owns the connection, or if its owner is not known
    private:internal bool isWorkspaceConnection() {
        *hash<auto> owner = TypeScriptAppRestConnection::getOwner(self);
        # an object in the marks has methods of its own under these names: call_pseudo() judges the value by its type
        return owner.unknown || owner.restricted || call_pseudo(internal_info.sandboxed, "toBool")
            || TypeScriptAppRestConnection::isTenantOwner(owner);
    }

    #! Returns the trust store of the CA certificates of a connection's options, if any
    private:internal static *SSLTrustStore getIntrospectionTrust(TypeScriptAppRestConnection conn) {
        return AbstractConnection::getCaTrustStore(conn.orig_opts);
    }

    #! Returns the client secret for an introspection request to the given address
    /** @param conn the connection
        @param introspection_url the address of the request
        @param secret the client secret of the connection's OAuth2 options

        @return the client secret to send: for a connection that stands for the client secret of the operator, the
        operator's secret if the address is the app's own introspection address

        @throw TYPESCRIPT-REST-CONNECTION-ERROR the connection stands for the operator's client secret, and the address
        is not the app's own or the connection has a setting that the secret cannot be used with
    */
    private:internal static *string getIntrospectionSecret(TypeScriptAppRestConnection conn, string introspection_url,
            *string secret) {
        if (!TypeScriptOperatorOAuth2::isWord(conn.orig_opts) && secret !== TypeScriptOperatorOAuth2::Word) {
            return secret;
        }
        return TypeScriptOperatorOAuth2::getForIntrospection(conn.app, conn.name, introspection_url,
            conn.orig_opts ?? {}, conn.isWorkspaceConnection(), conn.getUrlTemplateOptions());
    }

    #! Returns the ping path from the \c ping_path option
    private *string getPingPath() {
        *hash<string, bool> names = getUrlTemplateOptions();
        return opts.ping_path.val() && names
            ? TypeScriptActionInterface::processUrl(opts.ping_path, opts, names)
            : opts.ping_path;
    }

    #! Called by the constructor to set the real URL
    /** The server that the user gives in the \c url option of the app is the one that the connection's client uses;
        the actions of the app get it as the URL of the connection as well

        @param url the URL of the connection
    */
    private setRealUrl(*string url) {
        RestConnection::setRealUrl(url);
        if (*string server_url = getServerUrl()) {
            real_url = server_url;
        }
    }

    #! Returns the server that the user gave in the \c url option, if the app declares this option for the user
    /** An app with a post-auth function sets its \c url option itself, as the URL of its client only
    */
    private:internal *string getServerUrl() {
        if (!getSchemeInfo().options.url || !opts.url.val() || TsaiProcessState::getPostAuthCall(app)
            || TsaiProcessState::getPostAuthCodeCall(app)) {
            return;
        }
        # the client takes "https" for a URL without a scheme
        return opts.url =~ /^[a-z][a-z0-9+.-]*:\/\//i ? opts.url : "https://" + opts.url;
    }

    #! Returns @ref True if the ping path is appended to the path of the connection's URL
    /** The path of a server that the user gives in the \c url option is a part of its address
    */
    bool pingInheritsConnectionPath() {
        return exists getServerUrl();
    }

    #! Sets child data provider capabilities
    private setChildCapabilities() {
        children_can_support_apis = True;
        if (TypeScriptActionInterface::appSupportsEvents(app)) {
            children_can_support_observers = True;
        }
        if (TypeScriptActionInterface::appSupportsRecords(app)) {
            children_can_support_records = True;
        }
    }

    #! Processes the OAuth2 token response
    private *hash<auto> processOAuth2TokenResponseImpl(hash<auto> resp) {
        # the URL of the connection is given by its options and by the app's post-auth function
        *hash<auto> new_opts = RestConnection::processOAuth2TokenResponseImpl(resp - "url");
        # the names only, here and below: the token answer and the options taken from it hold the tokens
        LoggerWrapper::debug("Connection %y app %y post-auth answer: %y new_opts: %y", name, app, keys resp,
            keys new_opts);
        # only execute post_auth when the token changes
        if (new_opts && (new_opts.token != real_opts.token)) {
            # a new login replaces the mark of an earlier one
            if (exists real_opts{PostAuthDue}) {
                new_opts{PostAuthDue} = NOTHING;
            }
            *list<hash<AsyncCallInfo>> calls = getLoginCalls();
            if (!exists calls) {
                # the token is kept: the service can have replaced the refresh token already
                LoggerWrapper::warn("Connection %y app %y: the app is not registered; the token of the login is "
                    "kept, and the app's post-auth functions are called before the next request", name, app);
                return new_opts + {"post_auth_due": resp - DueTokenNames};
            }
            hash<auto> token_opts = new_opts;
            try {
                foreach hash<AsyncCallInfo> call in (calls) {
                    new_opts += makePostAuthCall(call, new_opts, resp);
                }
            } catch (hash<ExceptionInfo> ex) {
                # the token is stored first, with the mark, in one update; then the error is raised
                doUpdateOptions(self, token_opts + {"post_auth_due": resp - DueTokenNames});
                rethrow;
            }
        }
        LoggerWrapper::debug("Connection %y app %y post-auth options: %y", name, app, keys new_opts);
        return new_opts;
    }

    #! Returns the app's post-auth functions for a login, or @ref nothing if they are due: the app is not registered
    /** @return an empty list also if a constructor made the connection while its app had no function: nothing is left
        out then
    */
    private:internal *list<hash<AsyncCallInfo>> getLoginCalls() {
        try {
            return TypeScriptAppRestConnection::getPostAuthCalls(app);
        } catch (hash<ExceptionInfo> ex) {
            if (ex.err != "APP-ERROR") {
                rethrow;
            }
            return no_post_auth ? () : NOTHING;
        }
    }

    #! Returns @ref True if the app has started in this process without a post-auth function
    /** The app's state is read before and after its functions: if it had started both times, and no removal began in
        between, the functions read were those of the started app, which stored them before it counted as started.  An
        app that is taken out, replaced or still starting meanwhile can have had one: @ref False then, also if its name
        was registered again before its functions were stored
    */
    private:internal static bool hadNoPostAuthCalls(string app) {
        *int removals = TsaiProcessState::Internal.getStartedAppRemovals(app);
        if (!exists removals) {
            return False;
        }
        if (exists TsaiProcessState::getPostAuthCall(app) || exists TsaiProcessState::getPostAuthCodeCall(app)) {
            return False;
        }
        return TsaiProcessState::Internal.getStartedAppRemovals(app) === removals;
    }

    #! Calls the app's post-auth functions for the last login if they are due (option \c post_auth_due)
    /** They are due if the app was not registered when the login's answer arrived, or a function failed: the token was
        kept with the mark.  They are called once for the connection, before its first client is made, with the answer
        of the mark and the tokens of the options.  Their options become the connection's, as those of a connection that
        the host makes from the options and the URL that it stores then; the URL that they give is the connection's
        after the app's rules, as after the login of a client.  The host's \c update_options callback gets the options
        with the mark removed in one update.  A failure keeps the mark, so the next client calls them again

        @throw APP-ERROR the app is not registered: no request is sent without the options of its functions
    */
    private:internal callDueFunctions() {
        if (!exists real_opts{PostAuthDue}) {
            return;
        }
        AutoLock al(due_lock);
        # another thread can have called them meanwhile
        if (!exists real_opts{PostAuthDue}) {
            return;
        }
        *list<hash<AsyncCallInfo>> calls = getLoginCalls();
        if (!exists calls) {
            throw "APP-ERROR", sprintf("connection %y: app %y is not registered; the options of its post-auth "
                "functions are due for the last login, and no request is sent without them", name, appname);
        }
        # the answer of the login, with the tokens that the options have
        hash<auto> answer = real_opts{PostAuthDue} + {"access_token": real_opts.token};
        if (real_opts.oauth2_refresh_token.val()) {
            answer.refresh_token = real_opts.oauth2_refresh_token;
        }
        hash<auto> new_opts = {};
        foreach hash<AsyncCallInfo> call in (calls) {
            new_opts += makePostAuthCall(call, new_opts, answer);
        }
        # the URL is the connection's, as a host stores it (see the post_auth_done key of the constructor): the clients,
        # the poll requests and the ping use it after the app's rules, as after the login of a client
        # (TypeScriptAppRestClient::makePostAuthCall())
        hash<auto> config = TypeScriptActionInterface::getRestConfig(app, {
            "url": new_opts.url ?? real_url,
            "opts": (real_opts - PostAuthDue) + new_opts,
        });
        if (config.url.val()) {
            real_url = AbstractConnection::getRealUrl(config.url, getSchemeInfo(), scheme);
        }
        # the other options are the connection's, as those of one made from the stored options; the clients and the
        # actions get them from orig_opts (getConnectionOptions(), getRealOptions())
        hash<auto> conn_opts = new_opts - "url";
        orig_opts = (orig_opts - PostAuthDue) + conn_opts;
        opts = (opts - PostAuthDue) + conn_opts;
        # last: the check without the lock reads the mark in real_opts, so a thread that finds it gone finds all the
        # options of the functions in place
        real_opts = (real_opts - PostAuthDue) + conn_opts;
        doUpdateOptions(self, new_opts + {"post_auth_due": NOTHING});
    }

    #! Returns the post-auth functions of an app in the order of their calls
    /** The connection does not hold them: they are functions of a program of this process, and a connection can come from
        another one with its serialized data

        @throw APP-ERROR the app is not known in this process; the functions are never left out
    */
    private:internal static list<hash<AsyncCallInfo>> getPostAuthCalls(string app) {
        register_app_functions(app);
        list<hash<AsyncCallInfo>> rv();
        foreach *hash<AsyncCallInfo> call in ((TsaiProcessState::getPostAuthCall(app),
                TsaiProcessState::getPostAuthCodeCall(app))) {
            if (call) {
                rv += call;
            }
        }
        return rv;
    }

    private *hash<auto> makePostAuthCall(hash<AsyncCallInfo> call, *hash<auto> new_opts, hash<auto> resp) {
        try {
            *hash<auto> rv = TypeScriptActionDataProviderBase::getAsyncValueArgs(self, call, {
                "conn_name": name,
            } + get_post_auth_args(getSchemeInfo(), {
                "url": real_url,
            } + real_opts + new_opts, resp));
            rv = drop_tls_options(rv, call.label);
            # We have to use the connection scheme if a URL was returned
            if (rv.url && rv.url =~ /^https?:\/\//) {
                rv.url = regex_subst(rv.url, "^https?://", scheme + "://");
            }
            LoggerWrapper::info("Connection %y app %y %s adding options: %y from %y", name, app, call.label,
                keys (new_opts + rv), keys resp);
            return rv;
        } catch (hash<ExceptionInfo> ex) {
            LoggerWrapper::error("Error executing %s for connection %y: %s (new_opts: %y)", call.label, name,
                TSAI::getErrorLine(ex), keys new_opts);
            # the token that was just authorized cannot be used without the function's options
            TypeScriptAppRestConnection::raisePostAuthError(app, call.label, ex);
        }
    }

    #! performs options validation in the constructor
    /** @param options a hash with options from the constructor
        @param check_required check that all required options are set

        @return validated option hash

        This method can be overloaded in connections where are options created dynamically for example

        @throw CONNECTION-OPTION-ERROR missing or invalid connection option
    */
    private hash<auto> validateOptions(hash<auto> options, bool check_required = True) {
        scheme = "tsrest-" + options.app;
        setupTs(options.app);
        # the required options of a probe (getProbe()) are not checked: the app's function gives its own error for them
        hash<auto> rv = RestConnection::validateOptions(options - "app", check_required && !_tsrc_probe);
        # the mark is data of the host's store: a login answer without the tokens that the options have
        if (exists rv{PostAuthDue} && (rv{PostAuthDue}.typeCode() != NT_HASH || rv{PostAuthDue}{DueTokenNames})) {
            throw "CONNECTION-OPTION-ERROR", sprintf("connection option %y is set by the module: a hash of the answer "
                "of a login without the tokens %y (type given: %y)", PostAuthDue, DueTokenNames,
                rv{PostAuthDue}.type());
        }
        # The clients send the connection's token in the header that "token_api_key_header" names.  A header of
        # that name among the ping's headers would be sent in its place, with the token of the time it was stored:
        # the Shopify app kept its token's header there until it named it with the option
        # (qoretechnologies/qorus#1125).
        if (rv.token_api_key_header.val() && rv.ping_headers.typeCode() == NT_HASH) {
            string token_header = rv.token_api_key_header.lwr();
            rv.ping_headers = (map {$1.key: $1.value}, rv.ping_headers.pairIterator(),
                $1.key.lwr() != token_header) ?? {};
        }
        return rv;
    }

    #! Set up the generic object from the app config
    private setupTs(string app) {
        self.app = app;
        appname = TypeScriptActionInterface::getCamelCaseAppName(app);
        if (!setSchemeInfo(ConnectionSchemeCache::getSchemeEx(scheme))) {
            throw "APP-ERROR", sprintf("app %y is not registered any more", appname);
        }
        if (secret_url_path && safe_url.val()) {
            safe_url = TypeScriptSecretUrlScrubber::maskSafeUrl(safe_url, secret_url_path);
        }
    }

    #! Returns the description of the app's connections
    /** It is looked up by the scheme: the description in the data of a restored connection is not used.  The app is
        looked up when the description is used first, as an app that is not known here is no error for a connection
        that is only restored

        @throw APP-ERROR the app is not known in this process
    */
    private:internal hash<ConnectionSchemeInfo> getSchemeInfo() {
        if (!info_known) {
            register_app_functions(app);
            if (!setSchemeInfo(ConnectionSchemeCache::getSchemeEx(scheme))) {
                throw "APP-ERROR", sprintf("app %y is not registered any more", appname);
            }
        }
        return info;
    }

    #! Sets the description of the app's connections with the app's rules for their URLs
    /** The rules count only if the app is registered after they were read: an app that is being removed loses its name
        first, then its rules, and its scheme at the end

        @return @ref False if the app is being removed; nothing is set then, and a later call looks again
    */
    private:internal bool setSchemeInfo(hash<ConnectionSchemeInfo> info) {
        *hash<string, bool> templates = TypeScriptActionInterface::getUrlTemplateOptions(app);
        auto secret = TypeScriptActionInterface::getSecretUrlPathForApp(app);
        try {
            TypeScriptActionInterface::getCamelCaseAppName(app.lwr());
        } catch (hash<ExceptionInfo> ex) {
            if (ex.err != "APP-ERROR") {
                rethrow;
            }
            return False;
        }
        self.info = info;
        url_template_options = templates;
        secret_url_path = secret;
        if (exists restored_safe_url) {
            safe_url = TypeScriptSecretUrlScrubber::maskSafeUrl(restored_safe_url, secret);
        }
        info_known = True;
        return True;
    }

    #! Returns the app's rule for the parts of the connection's URL that are not shown
    /** @return the rule of the app and not one in the data of a restored connection; @ref True, with which the whole
        path is masked, if the app is not known in this process or has not been started here yet: no app is started
    */
    private:internal auto getSecretUrlPath() {
        # the app is not set yet while the constructor of the base class checks the options
        return !app.val() || hasSchemeInfo() ? secret_url_path : True;
    }

    #! Returns the options whose values the app's URLs have in templates
    /** They are the app's and not those in the data of a restored connection

        @throw APP-ERROR the app is not known in this process
    */
    private:internal *hash<string, bool> getUrlTemplateOptions() {
        # the app is not set yet while the constructor of the base class checks the options
        if (app.val()) {
            getSchemeInfo();
        }
        return url_template_options;
    }

    #! returns a @ref TypeScriptAppRestClient object
    /** @param connect if @ref True "True", then the connection is returned already connected
        @param rtopts this connection type does not accept any runtime options, so this parameter is ignored

        @return a @ref TypeScriptAppRestClient object
    */
    private TypeScriptAppRestClient getImpl(bool connect = True, *hash<auto> rtopts) {
        hash<auto> opts = getClientCreationOptions();
        # the client can belong to the module: see TypeScriptAppRestClient::finishCreated()
        bool finish = hasSecretUrlPath() && SandboxManager::isSandboxed();
        if (finish) {
            opts{TsaiProcessState::FinishClient} = True;
        }
        TypeScriptAppRestClient client = app == "hubspot"
            ? new TypeScriptHubspotRestClient(self, opts, finish || !connect)
            : new TypeScriptAppRestClient(self, opts, finish || !connect);
        return finish ? TsaiProcessState::Internal.clientFinish(client, connect) : client;
    }

    #! Returns the asynchronous client of the connection, which its ping uses
    /** @param connect ignored: the client connects with its first request
        @param rtopts runtime options for the client; the logger and the \c update_options callback are always those of
        the connection

        @return a @ref TypeScriptAppRestClientIo object

        @since TypeScriptActionInterface 1.1
    */
    private object getAsyncImpl(bool connect = True, *hash<auto> rtopts) {
        # the mask of the secret part of the URL path is the connection's, not the caller's
        return new TypeScriptAppRestClientIo(getClientCreationOptions(rtopts - "url_path_mask_source"), NOTHING, app,
            self);
    }

    #! Returns the ConnectionSchemeInfo hash for this object
    private hash<ConnectionSchemeInfo> getConnectionSchemeInfoImpl() {
        return getSchemeInfo();
    }

    #! Returns options for creating a new connection
    /** @param rtopts options that are added to those of the connection

        @return the options of the connection with its URL.  As for a \c RestConnection, the \c update_options callback
        is included only for code that may change the stored options of the connection, and code that may not receive
        the logger of the connection gets it in a \c RestrictedLogger, with which it can log but not change the logger.
        The clients that the connection creates get both in any case.
    */
    *hash<auto> getConnectionOptions(*hash<auto> rtopts) {
        *hash<auto> opts = orig_opts + rtopts;
        *hash<string, bool> names = getUrlTemplateOptions();
        if (opts && names) {
            map opts{$1} = TypeScriptActionInterface::processUrl(opts{$1}, opts, names),
                ("oauth2_auth_url", "oauth2_token_url"), opts{$1}.val();
        }
        hash<auto!> rv = {
            "url": real_url,
            # the immediate caller is read in this method, as the check needs the frame of its caller
            "logger": LoggerWrapper::getLoggerForCaller(logger, SandboxManager::getImmediateCaller()),
        };
        # getClientCreationOptions() gives the callback to the clients of the connection
        if (callerMayUpdateStoredOptions()) {
            rv.update_options = update_options;
        }
        return rv + opts;
    }

    #! Returns the options of a client that this connection creates
    /** The CA certificates in \c ssl_ca_cert_data, which no client reads by itself, are given to the client as a trust
        store, as other connections do.  This is done here and not in getConnectionOptions(), which is also called for
        the URLs of a connection that is being created: no certificate is needed there and no location is read.

        The headers of the connection that can be private are declared to the client as sensitive, so that it sends them
        only to the origin (the scheme, the host and the port) of the request, not to another one that a server
        redirects to, and shows no value of them in its errors and logs.

        @param rtopts the runtime options of the client

        The word that stands for the client secret of the operator (see @ref typescriptactioninterface_operator_secret)
        is replaced by sealed credentials that send it only to the app's own token address.

        @return the options of a client of the connection

        @throw CONNECTION-OPTION-ERROR the CA certificate options are invalid or cannot be read
        @throw TYPESCRIPT-REST-CONNECTION-ERROR the connection stands for the operator's client secret and has a setting
        that the secret cannot be used with; the description names the setting and what to do
    */
    private:hierarchy hash<auto> getClientCreationOptions(*hash<auto> rtopts) {
        # no request is sent without the options of the app's functions
        callDueFunctions();
        hash<auto> rv = RestConnection::getClientCreationOptions(rtopts);
        rv -= PostAuthDue;
        # the operator's client secret goes only into sealed credentials for the app's own token address; checked with
        # the connection's own CA options, before they become a trust store
        TypeScriptOperatorOAuth2::seal(app, name, \rv, isWorkspaceConnection(), getUrlTemplateOptions());
        rv = getCaTrustClientOptions(rv);
        if (*list<string> names = getPrivateHeaderNames(rv)) {
            rv.sensitive_headers = RestClient::RestDiagnostics::mergeSensitiveHeaders(rv.sensitive_headers, names);
        }
        return rv;
    }

    #! Returns the options of the requests that the connection makes itself, without one of its clients
    /** These are the requests of \c startPollRequest() and the check of a proxy.  The headers of the connection that can
        be private are declared as sensitive here too, as in getClientCreationOptions(), and so is the header that
        \c token_api_key_header names: a client declares it itself, but here the caller gives the login with the
        request.
    */
    private hash<auto> getPingHttpOpts() {
        hash<auto> rv = RestConnection::getPingHttpOpts();
        list<string> names = getPrivateHeaderNames(opts) ?? ();
        # a name that no request can have is not declared
        if (opts.token_api_key_header.val() && opts.token_api_key_header =~ /^[!-~]+$/) {
            names += opts.token_api_key_header;
        }
        if (names) {
            rv.sensitive_headers = RestClient::RestDiagnostics::mergeSensitiveHeaders(rv.sensitive_headers, names);
        }
        return rv;
    }

    #! Returns the names of the headers of the connection that can be private
    /** These are the headers of the options \c headers and \c ping_headers, which the user or a post-auth function of the
        app sets, except those that the definition of the app has with the same value, and those that only describe a
        message.  A client itself knows the header that \c token_api_key_header names, and the headers that have a name
        of a credential, such as \c Authorization.

        @param opts the options of the client

        @return the names, if there are any
    */
    private:internal *list<string> getPrivateHeaderNames(hash<auto> opts) {
        hash<string, bool> rv;
        foreach string option in (("headers", "ping_headers")) {
            if (opts{option}.typeCode() != NT_HASH) {
                continue;
            }
            auto defined = getSchemeInfo().options{option}.default_value;
            foreach hash<auto> i in (opts{option}.pairIterator()) {
                # a name that no request can have is left to the client
                if (!MessageHeaders{i.key.lwr()} && i.key =~ /^[!-~]+$/
                    && !(defined.typeCode() == NT_HASH && defined{i.key} === i.value)) {
                    rv{i.key} = True;
                }
            }
        }
        return keys rv;
    }

    #! Returns the value of a URL option
    /*  @param url the URL
        @param allow_relative if @ref True then a relative URL (path only) can be returned; the default (@ref False)
        is to return a full URL
    */
    private string getUrlOptionIntern(string url, *bool allow_relative) {
        url = RestConnection::getUrlOptionIntern(url, allow_relative);
        if (*hash<string, bool> names = getUrlTemplateOptions()) {
            url = TypeScriptActionInterface::processUrl(url, getConnectionOptions(), names);
        }
        return url;
    }

    #! Returns the first line of a text that has more than white space, or @ref nothing "NOTHING" if none has
    private:internal static *string getFirstTextLine(string text) {
        # two anchored patterns whose steps grow with the length of the text: one pattern that looks for a line with
        # text after white space needs steps that grow with the square of its length, and a text of some thousand
        # blanks reached the limit of the regular expression engine, whose error replaced the app's error
        text =~ s/^[ \t\r\n]+//;
        if (!text.size()) {
            return;
        }
        # after the white space, the first line begins with text
        return (text =~ x/^([^\n]*)/)[0];
    }

    #! Raises the error that a post-auth function of an app reported, for the user
    /** An app's \c set_options_post_auth or \c set_options_post_auth_code function derives connection options
        (its URL, headers, ping) from the connection's own; when it fails, the connection cannot work as configured.
        Its error is raised with the function's own message, naming the app, rather than logged: a connection that
        went on without the function's options failed later with an error that did not name the cause
        (qoretechnologies/qore#8493).

        A function that refuses an option throws an error whose \c err property is \c "CONNECTION-OPTION-ERROR"
        (the TypeScript \c ConnectionOptionError); it is raised as \c CONNECTION-OPTION-ERROR.  A function whose
        lookup is optional handles that lookup's failure itself.

        The original exception is not passed on: the error of a JavaScript HTTP client can hold the request with its
        credentials.

        @param app the app name
        @param label the function's description
        @param ex the function's exception

        @throw CONNECTION-OPTION-ERROR the function refused an option
        @throw TYPESCRIPT-POST-AUTH-ERROR the function failed otherwise

        @since %TypeScriptActionInterface 1.1
    */
    static raisePostAuthError(string app, string label, hash<ExceptionInfo> ex) {
        *string display_name = ConnectionSchemeCache::getScheme("tsrest-" + app.lwr()).display_name;
        bool option_error = ex.err == "CONNECTION-OPTION-ERROR"
            || TSAI::getArgValue(ex.arg, "err") === "CONNECTION-OPTION-ERROR";
        string message;
        # the argument can be of any type, also one that raises an exception for a key that it does not have
        auto arg_message = TSAI::getArgValue(ex.arg, "message");
        # the error's own message, if it has a line with text
        *string own_line = arg_message.typeCode() == NT_STRING
            ? TypeScriptAppRestConnection::getFirstTextLine(arg_message)
            : NOTHING;
        if (!exists TSAI::getArgValue(ex.arg, "status") && exists own_line) {
            # the message of a rejected promise's error; that of an HTTP client's error does not have the service's
            # answer, which only the description has then
            message = arg_message;
        } else {
            message = ex.desc;
            # the call adds the function's description, which the error's arg gives
            string suffix = sprintf(" (context: %s)", label);
            if (message.size() > suffix.size() && message.substr(-suffix.size()) == suffix) {
                message = message.substr(0, -suffix.size());
            }
            # the first line only, without the stack that the description of a rejected promise's error adds: it
            # names the files of the app's bundle
            message = (message =~ x/^([^\n]*)/)[0] ?? message;
            message =~ s/ detail: .*$//;
            if (ex.err == "JAVASCRIPT-EXCEPTION") {
                # a JavaScript exception's description starts with the error's class name ("TypeError: ...")
                message =~ s/^[A-Za-z0-9_$]*(Error|Exception): //;
            }
            # the description has the answer of a service only if the error had one (see processError()); its text
            # then goes on with ": ".  Else it is only the general text, with how the error came ("(promise
            # rejected)", "(returned an error)", ...) and its name, and the error's own message says more
            if (message =~ /^Error in async request(?!:)/ && exists own_line) {
                message = arg_message;
            }
        }
        # one line, as everywhere else that a workspace gets the message of an app: the error's own message can have
        # several lines
        # with no text of the error's own (a message of white space that was thrown at once): the class of the error,
        # as the description names it, or else the code of the exception
        message = TypeScriptAppRestConnection::getFirstTextLine(message)
            ?? (ex.desc =~ x/^([A-Za-z0-9_$]*(?:Error|Exception))\b/)[0]
            ?? ex.err;
        throw option_error ? "CONNECTION-OPTION-ERROR" : "TYPESCRIPT-POST-AUTH-ERROR",
            sprintf("%s: %s", display_name ?? app, message), {
                "app": app,
                "function": label,
                "cause": ex.err,
            };
    }

    #! Validates the body of a successful ping response with the app's \c ping_response_errors rules
    /** Some APIs report a refused login in the body of an HTTP 2xx response (Odoo's JSON-RPC login answers a wrong
        password with \c "result": \c false), so the ping succeeded and the error appeared only when the connection
        was used (qoretechnologies/qore#8494).  An app declares the rules that recognize such a response in its
        \c ping_response_errors REST modifier (see TypeScriptActionInterface::getPingResponseErrors()); the first
        rule that matches fails the ping with its message.

        The rules are data: a monitored connection is pinged on an I/O thread, where the app's JavaScript cannot be
        called.

        @param body the response body, deserialized, or a string that is parsed as JSON; other bodies are accepted

        @throw REST-PING-ERROR a rule matched the body; the description names the app and gives the rule's message
        and the text at its \c message_path, if any

        @since %TypeScriptActionInterface 1.1
    */
    validatePingResponse(auto body) {
        RestConnection::validatePingResponse(body);
        *list<hash<auto>> rules = TypeScriptActionInterface::getPingResponseErrors(app);
        if (!rules) {
            return;
        }
        if (body.typeCode() == NT_STRING) {
            try {
                body = parse_json(body);
            } catch (hash<ExceptionInfo> ex) {
                # not a JSON document: the rules address a structured body
                return;
            }
        }
        if (body.typeCode() != NT_HASH && body.typeCode() != NT_LIST) {
            return;
        }
        foreach hash<auto> rule in (rules) {
            auto value = TypeScriptAppRestConnection::getBodyValue(body, rule.path);
            if (!exists value || value === NULL) {
                continue;
            }
            if (rule.hasKey("value") && !TypeScriptAppRestConnection::sameValue(value, rule.value)) {
                continue;
            }
            string message = rule.message;
            if (rule.message_path) {
                auto detail = TypeScriptAppRestConnection::getBodyValue(body, rule.message_path);
                # the service's text on one line: Odoo's ends with a newline
                if (detail.typeCode() == NT_STRING && (detail = trim(regex_subst(detail, "\\s+", " ", RE_Global)))
                    && detail != message) {
                    message += ": " + detail;
                }
            }
            throw "REST-PING-ERROR", sprintf("%s: %s", getSchemeInfo().display_name ?? appname, message);
        }
    }

    #! Returns the value at a dot-separated path in a response body; a numeric part indexes a list
    private:internal static auto getBodyValue(auto body, string path) {
        foreach string part in (path.split(".")) {
            switch (body.typeCode()) {
                case NT_HASH:
                    body = body{part};
                    break;
                case NT_LIST:
                    if (part !~ /^[0-9]+$/) {
                        return;
                    }
                    body = body[part.toInt()];
                    break;
                default:
                    return;
            }
        }
        return body;
    }

    #! Returns @ref True if a response value is a rule's value: numbers by value, other types only the same type
    private:internal static bool sameValue(auto value, auto expected) {
        softlist<int> numeric = (NT_INT, NT_FLOAT, NT_NUMBER);
        if (inlist(value.typeCode(), numeric) && inlist(expected.typeCode(), numeric)) {
            return value == expected;
        }
        return value.typeCode() == expected.typeCode() && value == expected;
    }

    #! Checks the data of a restored connection: it has the names of one app, and no functions
    /** The app's provider, its post-auth functions and its options are looked up by the names.  The key of an app is its
        name in lower case.

        @throw DESERIALIZATION-ERROR the app, the name of the app, the scheme and the URL are not those of one app, one
        of the first three is missing, or the data has a value for the post-auth functions
    */
    private:internal bool checkRestoredData() {
        if (exists post_auth || exists post_auth_code) {
            throw "DESERIALIZATION-ERROR", sprintf("the data of connection %y has post-auth functions; they are only "
                "taken from the app", TypeScriptAppRestConnection::getShortText(name));
        }
        # the members of a connection that is being created have no values yet
        if (!exists app && !exists scheme && !exists appname && !exists name && !exists url) {
            return True;
        }
        # a URL that an app's post-auth function gave can have no scheme
        if (!app.val() || scheme != "tsrest-" + app || !appname.val() || appname.lwr() != app
            || (url =~ /^tsrest-/i && url.lwr().find(scheme + "://") != 0)) {
            throw "DESERIALIZATION-ERROR", sprintf("the data of connection %y has the names of different apps: app %y, "
                "name %y, scheme %y, URL scheme %y", TypeScriptAppRestConnection::getShortText(name),
                TypeScriptAppRestConnection::getShortText(app), TypeScriptAppRestConnection::getShortText(appname),
                TypeScriptAppRestConnection::getShortText(scheme),
                # no other part of the URL, which can have user information
                TypeScriptAppRestConnection::getShortText((url =~ x/^(tsrest-[^:]*):/i)[0]));
        }
        # the public safe URL of the data is masked by the app's rule when it is known (setSchemeInfo()), and as a
        # whole path until then, as getShownUrl() shows it; a copy has it already
        if (!exists restored_safe_url && !constructed && safe_url.val()) {
            restored_safe_url = safe_url;
            safe_url = TypeScriptSecretUrlScrubber::maskSafeUrl(safe_url, True);
        }
        return True;
    }

    #! Returns a text of serialized data for an error message, where it can have any length
    private:internal static *string getShortText(*string text) {
        return text.size() > 100 ? text.substr(0, 100) + "..." : text;
    }

    #! Returns the options for the constructor, and says in the constructor's own variable if the functions gave options
    /** @param config the configuration
        @param own the variable of the constructor: PostAuthMark is set in it in all cases, so no value of the caller
        counts; the caller's hash is not changed

        A thread that creates a connection while it creates another one, or after an error, has another variable
    */
    private:internal static hash<auto> markConfig(hash<auto> config, reference<hash<auto>> own) {
        bool done = False;
        hash<auto> rv = TypeScriptAppRestConnection::getConfig(config, \done);
        # a copy that holds any value
        hash<auto!> marked = own;
        marked{PostAuthMark} = done;
        own = marked;
        return rv;
    }

    #! Keeps the digest of the URL and the options if the app's functions gave their options
    private:internal setPostAuthState(hash<auto> own) {
        if (own{PostAuthMark} === True) {
            post_auth_state = TypeScriptAppRestConnection::getStateDigest(url, opts);
        }
    }

    #! Returns the digest of a URL and options with their types, or an empty string if a value has none
    /** It raises no error: neither the creation of a connection nor its description fails for the digest.  In a thread
        that is being stopped, the next operation of the caller raises the error of the stop
    */
    private:internal static string getStateDigest(string url, *hash<auto> opts) {
        try {
            string text = "";
            if (TypeScriptAppRestConnection::addStateText(\text, url)
                && TypeScriptAppRestConnection::addStateText(\text, opts)) {
                return SHA256_hmac(text, state_key);
            }
        } catch () {
            # the values cannot be compared
        }
        return "";
    }

    #! Adds a value with its type to the text of a digest; returns @ref False for a value that is no plain data
    private:internal static bool addStateText(reference<string> text, auto value) {
        # no method call on the value: code in a hash under the method's name, or an object's own method, would be
        # called
        switch (call_pseudo(value, "typeCode")) {
            case NT_HASH:
                list<string> names = sort(keys value);
                text += sprintf("h%d;", names.size());
                foreach string key in (names) {
                    if (!TypeScriptAppRestConnection::addStateText(\text, key)
                        || !TypeScriptAppRestConnection::addStateText(\text, value{key})) {
                        return False;
                    }
                }
                return True;
            case NT_LIST:
                text += sprintf("l%d;", value.size());
                foreach auto element in (value) {
                    if (!TypeScriptAppRestConnection::addStateText(\text, element)) {
                        return False;
                    }
                }
                return True;
            case NT_NOTHING:
            case NT_NULL:
            case NT_BOOLEAN:
            case NT_INT:
            case NT_FLOAT:
            case NT_NUMBER:
            case NT_STRING:
            case NT_BINARY:
            case NT_DATE:
                # the serialized form has the type, the exact value and the encoding of a string
                text += Serializable::serialize({"v": value}).toHex() + ";";
                return True;
        }
        return False;
    }

    #! Returns options for @ref TypeScriptAppRestConnection::constructor()
    /** @param config the configuration
        @param all_gave set to @ref True if all of the app's post-auth functions were called and gave options
    */
    static private hash<auto> getConfig(hash<auto> config, *reference<bool> all_gave) {
        # a copy that holds any value: the caller's hash keeps its own value type, and a configuration without
        # options, as {"name": "x", "url": "tsrest-app://"}, is a hash<string, string> that cannot take the options
        # below
        hash<auto!> wide_config = config;
        config = wide_config;
        # the options of the app's functions are in the configuration already: only host code can say so
        bool done = config.post_auth_done === True && !SandboxManager::isRestricted();
        config -= "post_auth_done";
        hash<auto> orig_config = config;
        *string url = config.url;
        if (!url.val()) {
            throw "TYPESCRIPT-REST-CONNECTION-ERROR", "Cannot determine TypeScript REST app; missing URL";
        }
        config.opts = (config.opts ?? {}) + {"app": (url =~ x/^tsrest-(.+):\/\//)[0]};
        if (!exists config.opts.app) {
            throw "TYPESCRIPT-REST-CONNECTION-ERROR", sprintf("Cannot determine TypeScript REST app from URL %y",
                TypeScriptSecretUrlScrubber::maskSafeUrl(get_masked_url(url), True));
        }
        hash<auto> rv = config + TypeScriptActionInterface::getRestConfig(config.opts.app, config);
        # a connection stored with today's client secret of the operator itself gets the word in its place
        TypeScriptOperatorOAuth2::replaceValue(config.opts.app, \rv.opts);
        if (*string opt = TypeScriptActionInterface::getUrlOptionForApp(config.opts.app)) {
            *string val = config.opts{opt};
            if (!val) {
                throw "TYPESCRIPT-REST-CONNECTION-ERROR",
                    sprintf("Required option %y missing for app %y", opt, config.opts.app);
            }
            string scheme = "tsrest-" + config.opts.app.lwr() + "://";
            if (val =~ /^https?:\/\//) {
                val = regex_subst(val, "^https?://", scheme);
            } else if (!regex(val, "^" + scheme)) {
                throw "TYPESCRIPT-REST-CONNECTION-ERROR", sprintf("URL option %y provides URL with invalid scheme "
                    "for app: %y; expecting scheme %y", opt,
                    TypeScriptSecretUrlScrubber::maskSafeUrl(get_masked_url(val), True), scheme);
            }
            rv.url = val;
        }
        # the URL of a configuration that has the options of the app's functions can be one that a function gave; the
        # app's own URL is used if it has no host
        if (done && url !~ /^[^:]+:\/\/([^\/?#]*@)?(:[0-9]*)?([\/?#]|$)/) {
            rv.url = url;
        }

        # For non-OAuth2 connections, call post-auth hooks during construction
        # (for OAuth2 connections, these are called via checkLogin() -> getUpdateOptionsAfterLogin())
        *string grant_type = rv.opts.oauth2_grant_type;
        if ((!grant_type.val() || grant_type == "none") && !_tsrc_probe) {
            string appname = config.opts.app;
            *hash<AsyncCallInfo> post_auth = TsaiProcessState::getPostAuthCall(appname);
            *hash<AsyncCallInfo> post_auth_code = TsaiProcessState::getPostAuthCodeCall(appname);
            if (post_auth || post_auth_code) {
                bool as_host;
                *TypeScriptAppRestConnection probe = TypeScriptAppRestConnection::getTenantProbe(orig_config,
                    \as_host);
                bool gave = !done;
                foreach *hash<AsyncCallInfo> call in ((post_auth, post_auth_code)) {
                    if (call && !done && !TypeScriptAppRestConnection::applyPostAuthCall(probe, call, \rv,
                        "tsrest-" + appname.lwr() + "://", as_host)) {
                        gave = False;
                    }
                }
                all_gave = gave;
            }
        }

        return rv;
    }

    #! Returns the connection that a post-auth call is made for, or @ref nothing for the host's own
    /** The call of a sandboxed caller, and the call for a tenant's connection that trusted code creates, are made for
        a connection that the host's resolver gives the tenant context of.  For trusted code, the resolver gets the
        configuration's keys \c sandboxed and \c group_namespace, as they are, in the connection's \c internal_info
        (see @ref typescriptactioninterface_connection_owner); they are not read for sandboxed code, which wrote the
        configuration itself, except for a connection of the host that the host's own code creates under a sandbox that
        does not restrict it: its call is made as one of trusted code.  The other connections that the main system's
        code creates (TenantActionRunner::isHostCaller()) are those of trusted code here: a configuration that does not
        tell the owner is refused.

        @param config the configuration of the connection being created
        @param as_host set to @ref True if the call is made as one of trusted code for the host's own sandboxed code

        @throw TS-TENANT-ERROR the owner of the connection is not known (checkHostOwner())
        @throw TS-TENANT-HOOK-MISSING the host has set a hook for tenants but no tenant context resolver, so the owner
        of the connection is not known
    */
    private:internal static *TypeScriptAppRestConnection getTenantProbe(hash<auto> config, reference<bool> as_host) {
        if (SandboxManager::isSandboxed()) {
            if (TypeScriptAppRestConnection::isHostOwner(config) && TsaiProcessState::Internal.runnerIsHostCode()) {
                TypeScriptAppRestConnection probe = TypeScriptAppRestConnection::getProbe(
                    config - ("sandboxed", "group_namespace"));
                TypeScriptAppRestConnection::writeInfo(probe, {"sandboxed": False});
                if (TsaiProcessState::Internal.runnerIsTenantSource(probe)) {
                    TypeScriptAppRestConnection::refuseHostConfig(config);
                }
                as_host = True;
                return;
            }
            if (!TsaiProcessState::Internal.runnerIsHostCaller()) {
                return TypeScriptAppRestConnection::getProbe(config);
            }
        }
        hash<auto> hooks = TsaiProcessState::Internal.runnerHookState();
        if (!hooks.resolver) {
            # a host that uses tenants and has no resolver cannot tell the owner of the connection: it is refused
            # before the app's post-auth function can run for it as trusted code, whatever its configuration says
            if (hooks.tenants_used) {
                throw TenantActionRunner::ErrorHookMissing, sprintf("TypeScriptAppRestConnection: connection %y: the "
                    "host has set a hook for tenants but no tenant context resolver "
                    "(TenantActionRunner::setTenantContextResolver()), so the owner of the connection is not known; "
                    "the connection is refused", config.name), {"hook": "tenant_context_resolver"};
            }
            if (!TypeScriptAppRestConnection::isTenantOwner(config)) {
                # a host without tenants
                return;
            }
        }
        TypeScriptAppRestConnection probe = TypeScriptAppRestConnection::getProbe(
            config - ("sandboxed", "group_namespace"));
        TypeScriptAppRestConnection::writeInfo(probe, config{"sandboxed", "group_namespace"});
        # isTenantCall() is True for each connection if a sandbox governs the code
        if (SandboxManager::isSandboxed()
            ? TsaiProcessState::Internal.runnerIsTenantSource(probe)
            : TenantActionRunner::isTenantCall(probe)) {
            if (TypeScriptAppRestConnection::isHostOwner(config)) {
                TypeScriptAppRestConnection::refuseHostConfig(config);
            }
            # refused by the runner if it has no context for the connection
            TypeScriptAppRestConnection::writeInfo(probe, {"sandboxed": True});
            return probe;
        }
        TypeScriptAppRestConnection::checkHostOwner(config);
    }

    #! Refuses the configuration of a connection without a tenant context that does not say that it is the host's own
    /** The error and its log entry name the connection and the configuration key, and no other value of the
        configuration

        @throw TS-TENANT-ERROR \c sandboxed is not @ref False, or the connection has a \c group_namespace
    */
    private:internal static checkHostOwner(hash<auto> config) {
        *string reason;
        if (TypeScriptAppRestConnection::hasGroup(config)) {
            reason = "its configuration has the key \"group_namespace\", but the host gives it no tenant context";
        } else if (config.sandboxed !== False) {
            reason = "its configuration has no boolean key \"sandboxed\"";
        }
        if (reason) {
            TypeScriptAppRestConnection::refuseConfig(config, reason);
        }
    }

    #! Refuses the configuration of a connection of the host that the host gives a tenant context
    private:internal static refuseHostConfig(hash<auto> config) {
        TypeScriptAppRestConnection::refuseConfig(config,
            "its configuration has the key \"sandboxed\" with False, but the host gives it a tenant context");
    }

    #! Refuses a configuration that does not tell the owner
    private:internal static refuseConfig(hash<auto> config, string reason) {
        string desc = sprintf("connection %y cannot be created: the connection's owner is not known: %s", config.name,
            reason);
        TSAI::error("%s", desc);
        throw "TS-TENANT-ERROR", desc;
    }

    #! Returns the connection that a post-auth call is made for while a connection is created
    /** The function runs before the connection exists, and a tenant's call is made for a connection: the host's
        tenant resolver gives the call's tenant context from it (TenantActionRunner::dispatch(),
        TenantActionRunner::dispatchTrusted()) (qoretechnologies/qore#8493).

        The probe is a connection with the same configuration, created without calling the post-auth functions.

        @param config the configuration of the connection being created
    */
    private:internal static TypeScriptAppRestConnection getProbe(hash<auto> config) {
        _tsrc_probe = True;
        on_exit remove _tsrc_probe;
        TypeScriptAppRestConnection rv(config);
        rv.probe = True;
        return rv;
    }

    #! Writes the owner's marks into the \c internal_info of a connection that the module made for a check
    /** The module's code makes these writes also while code of a tenant is on the stack, so they go through a
        capability of @ref Qore::SandboxManager::createSystemPolicyCall() "SandboxManager::createSystemPolicyCall()",
        made while the module is initialized; nothing but the check of the arguments and the assignment runs in it: no
        connection is made or copied and no value is computed there.  The assignment calls only memberNotification()
        of a subclass of the connection, if the host has made one with it.  Every write of the module into
        \c internal_info or \c transient_info is made here (test/connection-info-writes.qtest finds any other).

        @param conn a probe (getProbe()) or a copy of a connection for the host's resolver (resolveCreatedTenant())
        @param info the owner's marks (\c sandboxed, \c group_namespace) to set; with \a replace the new value as a
        whole
        @param replace @ref True to replace the value as a whole: for a copy that the resolver gets with the owner of
        the creation

        @throw TS-CONNECTION-INFO-ERROR \a info has other values than the owner's marks, or a whole value lacks them
    */
    private:internal static writeInfo(TypeScriptAppRestConnection conn, hash<auto> info, bool replace = False) {
        call_function(write_info, conn, info, replace);
    }

    #! The fixed operation of writeInfo(): the assignment, after a check of its arguments
    private:internal static writeInfoIntern(TypeScriptAppRestConnection conn, hash<auto> info, bool replace) {
        if (replace) {
            # INVARIANT: a whole value has the owner of the creation
            if (info.sandboxed !== True || !info.hasKey("group_namespace")) {
                throw "TS-CONNECTION-INFO-ERROR", "a connection's internal_info is replaced only with the owner's "
                    "marks";
            }
            conn.internal_info = info;
            return;
        }
        if (*list<string> other = keys (info - ("sandboxed", "group_namespace"))) {
            throw "TS-CONNECTION-INFO-ERROR", sprintf("only the owner's marks of a connection's internal_info are set, "
                "not %y", other);
        }
        conn.internal_info += info;
    }

    #! Calls an app's post-auth function for a connection being created and adds the options it returns
    /** @param probe the connection that a tenant's call is made for (getTenantProbe())
        @param call the function
        @param rv the connection's configuration, updated with the function's options
        @param conn_scheme the scheme of the app's connections, which replaces the scheme of a returned HTTP URL
        @param as_host @ref True for a connection of the host that the host's own code creates under a sandbox

        @throw CONNECTION-OPTION-ERROR the function refused an option
        @throw TYPESCRIPT-POST-AUTH-ERROR the function failed otherwise
    */
    private:internal static bool applyPostAuthCall(*TypeScriptAppRestConnection probe, hash<AsyncCallInfo> call,
            reference<hash<auto>> rv, string conn_scheme, *bool as_host) {
        *hash<auto> new_opts;
        hash<auto> args = {
            "conn_name": rv.name,
            "conn_opts": {
                "url": rv.url,
            } + rv.opts,
        };
        try {
            new_opts = as_host
                ? TsaiProcessState::Internal.runnerHostPostAuth(rv.opts.app, call.type, args)
                : TypeScriptActionDataProviderBase::getAsyncValueArgs(probe, call, args);
        } catch (hash<ExceptionInfo> ex) {
            TypeScriptAppRestConnection::raisePostAuthError(rv.opts.app, call.label, ex);
        }
        new_opts = drop_tls_options(new_opts, call.label);
        if (!new_opts) {
            return False;
        }
        # a new hash: the options that were given can be a hash of strings, which takes no other value
        rv.opts = rv.opts + new_opts;
        if (new_opts.url.val()) {
            if (new_opts.url =~ /^https?:\/\//) {
                rv.url = regex_subst(new_opts.url, "^https?://", conn_scheme);
            } else {
                rv.url = new_opts.url;
            }
        }
        return True;
    }
}

#! Set while the probe of a connection is created (TypeScriptAppRestConnection::getProbe())
thread_local *bool _tsrc_probe;

#! Generic REST client class for apps provided by the TypeScript API
public class TypeScriptAwsAppRestClient inherits TypeScriptAppRestClient {
    public {
        #! Qore digest algorithm to use for HMAC calculations; must match AwsSignatureAlgorithm
        const QoreDigest = CRYPTO_DIGEST_SHA256;

        #! AWS signature algorithm used; must match QoreDigest
        const AwsSignatureAlgorithm = "AWS4-HMAC-SHA256";

        #! Fixed termination string
        const AwsTermination = "aws4_request";
    }

    private:internal {
        # the AWS access key ID
        string aws_keyid;
        # the AWS secret access key
        string aws_secret;
        # the AWS region
        string aws_region;
        # the AWS service
        string aws_service;
        # is this request for AWS S3?
        bool aws_s3 = False;
        # temporary session token
        string aws_token;
        # credential scope suffix
        string credential_scope_suffix;
    }

    #! calls the base class HTTPClient constructor and optionally connects to the REST server
    constructor(TypeScriptAwsAppRestConnection conn, hash<auto> opts, *softbool do_not_connect)
            : TypeScriptAppRestClient(conn, opts, do_not_connect) {
        if (!opts.service.val()) {
            throw "AWS-REST-ARG-ERROR", sprintf("Missing required option \"service\" for AWS app %y",
                conn.getAppName());
        }
        aws_service = opts.service;
        aws_s3 = (opts.service == "s3");
        if (!opts.region.val()) {
            throw "AWS-REST-ARG-ERROR", sprintf("Missing required option \"region\" for AWS app %y",
                conn.getAppName());
        }
        aws_region = opts.region;
        if (!opts.access_key_id.val()) {
            throw "AWS-REST-ARG-ERROR", sprintf("Missing required option \"access_key_id\" for AWS app %y",
                conn.getAppName());
        }
        aws_keyid = opts.access_key_id;
        if (!opts.secret_access_key.val()) {
            throw "AWS-REST-ARG-ERROR", sprintf("Missing required option \"secret_access_key\" for AWS app %y",
                conn.getAppName());
        }
        aws_secret = opts.secret_access_key;

        # get credential scope suffix
        credential_scope_suffix = sprintf("%s/%s/%s", aws_region, aws_service, AwsTermination);
    }

    #! Signs requests before sending
    private signRequest(string method, *string path, *data body, reference<hash<auto>> hdr) {
        TypeScriptAppRestClient::signRequest(method, path, body, \hdr);
        # get request time
        date gmtime = Qore::gmtime();
        # get credential scope
        string scope = sprintf("%s/%s", gmtime.format("YYYYMMDD"), credential_scope_suffix);

        # get signature and signed header string
        string signed_headers;

        # add configured headers without overriding
        hdr = headers + hdr;

        # ensure the request path is set correctly
        if (!path.val()) {
            path = getConnectionPath() ?* getDefaultPath() ?* "/";
        }

        # get signature
        string sig = getSignature(method, path, \hdr, body, gmtime, scope, \signed_headers);

        # add authorization header
        hdr.Authorization = sprintf("%s Credential=%s/%s, SignedHeaders=%s, Signature=%s", AwsSignatureAlgorithm,
            aws_keyid, scope, signed_headers, sig);

        # the path without its query, and the names of the headers
        debug("sending (signed) %y: path: %y body: %d bytes hdr: %y", method, path.split("?")[0], body.size(),
            keys hdr);
    }

    string getSignature(string http_method, string path, reference<hash<auto>> hdr, *data body, date gmtime,
            string scope, reference<string> signed_headers) {
        string req_string = getRequestString(http_method, path, \hdr, body, gmtime, scope, \signed_headers);

        # calculate a signature
        string gmdate = gmtime.format("YYYYMMDD");
        # 1: key, date
        binary signing_key = hmac(QoreDigest, gmdate, "AWS4" + aws_secret);
        # 2: hash, region
        signing_key = hmac(QoreDigest, aws_region, signing_key);
        # 3: hash, service
        signing_key = hmac(QoreDigest, aws_service, signing_key);
        # 4: hash, termination
        signing_key = hmac(QoreDigest, AwsTermination, signing_key);

        string sig = hmac(QoreDigest, req_string, signing_key).toHex();

        return sig;
    }

    private string getRequestString(string http_method, string path, reference<hash<auto>> hdr, *data body,
            date gmtime, string scope, reference<string> signed_headers) {
        # get AWS date value
        string aws_date = gmtime.format("YYYYMMDDTHHmmSS") + "Z";
        hdr."X-Amz-Date" = aws_date;
        string csig = getCanonicalSignature(http_method, path, hdr, body, \signed_headers);

        string msg = AwsSignatureAlgorithm + "\n"
            + aws_date + "\n"
            + scope + "\n"
            + csig;

        return msg;
    }

    private string getCanonicalSignature(string http_method, string path, hash<auto> hdr, *data body,
            reference<string> signed_headers) {
        # create the canonical string
        # 1: HTTP request method
        string cstr = http_method + "\n";

        # make canonical URI
        hash<UriQueryInfo> uri_info = parse_uri_query(path);

        # 2: canonical URI parameter
        string uri = uri_info.method ?? "/";

        # normalize the path if not an S3 request
        if (!aws_s3) {
            uri = normalize_dir_unix(uri, "/");
        }

        # URI-encode the path
        uri = encode_url(uri, False);
        # non-AWS-S3 requests must be URI-encoded twice
        # https://docs.aws.amazon.com/general/latest/gr/sigv4-create-canonical-request.html
        if (!aws_s3) {
            uri = encode_url(uri, False);
        }
        # add to canonical string
        cstr += uri + "\n";

        # 3: canonical query string
        if (uri_info.params) {
            # process sorted query parameters in order
            cstr += (
                foldl $1 + "&" + $2, (
                    map
                        sprintf("%s=%s", encode_url($1, True),
                            uri_info.params{$1} === True ? "" : encode_url(uri_info.params{$1}, True)),
                        sort(keys uri_info.params)
                )
            );
        }
        cstr += "\n";

        # 4: canonical headers
        # convert header keys to lowercase
        hdr = map {$1.key.lwr(): $1.value}, hdr.pairIterator();
        # add host header
        hdr += {"host": getHostHeaderValue()};

        # sort headers
        hdr = map {$1: hdr{$1}}, sort(keys hdr);

        cstr += (
            foldl $1 + $2, (
                map
                    sprintf("%s:%s\n", $1, trimall(hdr.$1)),
                    sort(keys hdr)
            )
        ) + "\n";

        # 5: signed headers
        signed_headers = (foldl $1 + ";" + $2, keys hdr);
        cstr += signed_headers + "\n";

        # 6: digest
        cstr += digest(QoreDigest, body ?? "").toHex();
        #printf("CSTR:\n%s\n", cstr);
        return digest(QoreDigest, cstr).toHex();
    }

    static private:internal string trimall(string str) {
        # remove leading and trailing whitespace
        trim str;
        # collapse multiple spaces to a single space
        str =~ s/ +/ /g;
        return str;
    }
}

#! Base class for AWS app REST connections for apps provided by the TypeScript API
public class TypeScriptAwsAppRestConnection inherits TypeScriptAppRestConnection {
    public {
        #! Connection entry info
        const ConnectionScheme = ConnectionProvider::connection_scheme_presentation(
            "TypeScriptActionInterface", "TypeScriptAwsAppRestConnection", "en", <ConnectionSchemeInfo>{
            "options": TypeScriptAppRestConnection::ConnectionScheme.options - ("username", "password") + {
                "region": <ConnectionOptionInfo>{
                    "display_name": "AWS region",
                    "short_desc": "The AWS region to use",
                    "type": "string",
                    "desc": "The AWS region to use",
                    "allowed_values": (
                        <AllowedValueInfo>{
                            "value": "us-east-1",
                        }, <AllowedValueInfo>{
                            "value": "us-east-2",
                        }, <AllowedValueInfo>{
                            "value": "us-west-1",
                        }, <AllowedValueInfo>{
                            "value": "us-west-2",
                        }, <AllowedValueInfo>{
                            "value": "ap-east-1",
                        }, <AllowedValueInfo>{
                            "value": "ap-south-1",
                        }, <AllowedValueInfo>{
                            "value": "ap-northeast-1",
                        }, <AllowedValueInfo>{
                            "value": "ap-northeast-2",
                        }, <AllowedValueInfo>{
                            "value": "ap-northeast-3",
                        }, <AllowedValueInfo>{
                            "value": "ap-southeast-1",
                        }, <AllowedValueInfo>{
                            "value": "ap-southeast-2",
                        }, <AllowedValueInfo>{
                            "value": "ca-central-1",
                        }, <AllowedValueInfo>{
                            "value": "eu-central-1",
                        }, <AllowedValueInfo>{
                            "value": "eu-west-1",
                        }, <AllowedValueInfo>{
                            "value": "eu-west-2",
                        }, <AllowedValueInfo>{
                            "value": "eu-west-3",
                        }, <AllowedValueInfo>{
                            "value": "eu-north-1",
                        }, <AllowedValueInfo>{
                            "value": "sa-east-1",
                        }
                    ),
                    "default_value": "us-east-1",
                    # for when new regions come online
                    "allowed_values_creatable": True,
                },
                "service": <ConnectionOptionInfo>{
                    "display_name": "AWS service",
                    "short_desc": "The AWS service to use",
                    "type": "string",
                    "desc": "The AWS service to use",
                },
                "access_key_id": <ConnectionOptionInfo>{
                    "display_name": "AWS access key ID",
                    "short_desc": "The AWS Access Key ID",
                    "type": "string",
                    "desc": "This should be a severely restricted key that only has access to the specific resources "
                        "you want to use. We recommend you create a new user in the "
                        "(IAM console)[https://console.aws.amazon.com/iam/home#users]",
                    "sensitive": True,
                },
                "secret_access_key": <ConnectionOptionInfo>{
                    "display_name": "AWS secret access key",
                    "short_desc": "The AWS Secret Access Key",
                    "type": "string",
                    "desc": "The AWS Secret Access Key",
                    "sensitive": True,
                },
            },
        } + (RestConnection::ConnectionScheme - "options"));
    }

    #! Creates the object
    #! creates the TypeScriptAppRestConnection object
    /** @param name the name of the connection
        @param description connection description
        @param url the URL for the connection
        @param attributes various attributes. See below
        @param options connection options

        See @ref ConnectionProvider::AbstractConnection "AbstractConnection" for its constructor \c attributes and \c options reference.

        @throw CONNECTION-OPTION-ERROR missing or invalid connection option
    */
    constructor(string name, string description, string url, hash<auto> attributes = {}, hash<auto> options = {})
            : TypeScriptAppRestConnection(name, description, url, attributes, options) {
    }

    #! creates the TypeScriptAppRestConnection object
    /** @param config with the following keys:
        - name (required string): the connection name
        - display_name (optional string): the display name
        - short_desc (optional string): a short description in plain text
        - desc (optional string): a long description with markdown formatting
        - url (required string): the connection URL
        - opts (optional hash): connection options
        - logger (optional LoggerInterface object): logger for the connection
        @param attr optional connection attributes
        - monitor (optional bool): should the connection be monitored? Default: True
        - enabled (optional bool): is the connection enabled? Default: True
        - locked (optional bool): is the connection locked? Default: False
        - debug_data (optional bool): debug data? Default: False
        - tags (optional hash): tags for the connection; no default value

        @throw CONNECTION-OPTION-ERROR missing or invalid connection option or attribute
    */
    constructor(hash<auto> config, *hash<auto> attr) : TypeScriptAppRestConnection(config, attr) {
    }

    #! returns a @ref TypeScriptAwsAppRestClient object
    /** @param connect if @ref True "True", then the connection is returned already connected
        @param rtopts this connection type does not accept any runtime options, so this parameter is ignored

        @return a @ref TypeScriptAwsAppRestClient object
    */
    private TypeScriptAwsAppRestClient getImpl(bool connect = True, *hash<auto> rtopts) {
        hash<auto> opts = getClientCreationOptions();
        # the client can belong to the module: see TypeScriptAppRestClient::finishCreated()
        bool finish = hasSecretUrlPath() && SandboxManager::isSandboxed();
        if (finish) {
            opts{TsaiProcessState::FinishClient} = True;
        }
        TypeScriptAwsAppRestClient client(self, opts, finish || !connect);
        return finish
            ? cast<TypeScriptAwsAppRestClient>(TsaiProcessState::Internal.clientFinish(client, connect))
            : client;
    }
}
}
