# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT

public namespace TypeScriptActionInterface {

#! The client secrets of the operator for the apps of the shipped catalogue; a class of the module's own code
/** Six apps of the shipped catalogue can use a client secret that the operator sets for the process (see
    ts/src/utils/oauth2-client-secret.ts).  The host's program reads it when the app is registered; the value is then
    kept only here.  The app's REST options, the default value of its connection scheme, the options of its connections
    and everything that is derived from them have the word @ref Word in its place.

    The module's own token requests use the secret through a @ref RestClient::SealedOAuth2Credentials
    "SealedOAuth2Credentials" object that is made for each client (see seal()): it sends the secret only to the app's
    own token address, with the certificate of the server verified and without redirects, for the app's declared grant
    types.  A connection that the secret cannot be used for this way is refused with an error that says that it needs a
    client secret of its own (see getRefusal()).

    The class is not public: only the module's code uses it.
*/
class TypeScriptOperatorOAuth2 {
    public {
        #! The word that stands for the operator's client secret in the options of an app and of its connections
        /** It must not be \c "auto" or \c "cloud", which Qorus gives a meaning of their own
        */
        const Word = "platform";

        #! The apps that can have a client secret of the operator, by their declared names
        const Apps = {
            "DocusignESignature": True,
            "Hubspot": True,
            "Jira": True,
            "NetSuite": True,
            "Pipedrive": True,
            "Zoom": True,
        };

        #! The path that an app's introspection address adds to its token address, for the apps that introspect
        const IntrospectionPaths = {
            "hubspot": "/introspect",
        };

        #! The error of a connection that the operator's client secret cannot be used for
        const Error = "TYPESCRIPT-REST-CONNECTION-ERROR";
    }

    private:internal {
        #! lower-case app name -> the app's declaration with the secret: keys client_secret, client_id, token_url,
        #! grant_type, token_use_basic_auth
        static hash<string, hash<auto>> secret_map = {};

        #! guards secret_map
        static Mutex lock();
    }

    #! Takes the operator's client secret out of the REST options of an app that the host registers
    /** @param app_name the app's declared name
        @param rest the app's REST options; the secret is replaced by @ref Word
        @return the declaration that register() stores, or @ref nothing if the app has no secret of the operator
    */
    static *hash<auto> take(string app_name, reference<hash<auto>> rest) {
        if (!Apps{app_name}) {
            return;
        }
        auto secret = rest.oauth2_client_secret;
        if (secret.typeCode() != NT_STRING || !secret.val() || secret == "auto" || secret == Word) {
            return;
        }
        rest.oauth2_client_secret = Word;
        return {
            "client_secret": secret,
            "client_id": rest.oauth2_client_id,
            "token_url": rest.oauth2_token_url,
            "grant_type": rest.oauth2_grant_type,
            "token_use_basic_auth": rest.oauth2_token_use_basic_auth ?? False,
        };
    }

    #! Stores or removes the declaration of an app, with the operator's secret
    static register(string app, *hash<auto> decl) {
        string appname = app.lwr();
        AutoLock al(lock);
        if (decl) {
            secret_map{appname} = decl;
        } else {
            remove secret_map{appname};
        }
    }

    #! Returns @ref True if the options of a connection stand for the operator's client secret
    static bool isWord(*hash<auto> opts) {
        return opts.oauth2_client_secret === Word;
    }

    #! Returns @ref True if the options of a connection have the operator's client secret itself
    /** A connection that was stored with today's value of the operator gets the word in its place (see replaceValue())
    */
    static bool isValue(string app, *hash<auto> opts) {
        *hash<auto> decl = TypeScriptOperatorOAuth2::getDecl(app);
        return decl && opts.oauth2_client_secret.typeCode() == NT_STRING
            && opts.oauth2_client_secret == decl.client_secret && opts.oauth2_client_id === decl.client_id;
    }

    #! Replaces the operator's client secret itself with @ref Word in the options of a stored connection
    static replaceValue(string app, reference<hash<auto>> opts) {
        if (TypeScriptOperatorOAuth2::isValue(app, opts)) {
            opts.oauth2_client_secret = Word;
        }
    }

    #! Returns the setting of a connection that the operator's client secret cannot be used with, if any
    /** @param app the app of the connection
        @param opts the options of the connection, with the app's defaults
        @param workspace @ref True for a connection that restricted code (a workspace) owns
        @param names the URL template options of the app

        @return a description of the setting, or @ref nothing if the secret can be used
    */
    static *string getRefusal(string app, hash<auto> opts, bool workspace, *hash<string, bool> names) {
        *hash<auto> decl = TypeScriptOperatorOAuth2::getDecl(app);
        if (!decl) {
            return "the operator's client secret is not set for this app in this process";
        }
        if (opts.oauth2_client_id !== decl.client_id) {
            return "option \"oauth2_client_id\" is not the app's own";
        }
        if (opts.oauth2_grant_type !== decl.grant_type) {
            return "option \"oauth2_grant_type\" is not the app's own";
        }
        if (exists opts.oauth2_alt_token_url) {
            return "option \"oauth2_alt_token_url\" is set";
        }
        if (TypeScriptOperatorOAuth2::getTokenUrl(opts.oauth2_token_url, opts, names)
            !== TypeScriptOperatorOAuth2::getTokenUrl(decl.token_url, opts, names)) {
            return "option \"oauth2_token_url\" is not the app's own token address";
        }
        if (exists opts.ssl_verify_cert && !parse_boolean(opts.ssl_verify_cert)) {
            return "option \"ssl_verify_cert\" turns off the verification of the server's certificate";
        }
        if (exists opts.accept_all_certs && parse_boolean(opts.accept_all_certs)) {
            return "option \"accept_all_certs\" turns off the verification of the server's certificate";
        }
        if (exists opts.ssl_verify_mode && !(opts.ssl_verify_mode.toInt() & SSL_VERIFY_PEER)) {
            return "option \"ssl_verify_mode\" turns off the verification of the server's certificate";
        }
        if (exists opts.ssl_pinned_cert) {
            return "option \"ssl_pinned_cert\" is set";
        }
        if (workspace) {
            foreach string opt in (("ssl_ca_cert_data", "ssl_ca_file", "ssl_ca_path", "ssl_trust_store")) {
                if (exists opts{opt}) {
                    return sprintf("option %y gives certificate authorities of the connection's own", opt);
                }
            }
        }
    }

    #! Returns the description of the error of a connection that the operator's client secret cannot be used for
    static string getRefusalDesc(string app, string conn_name, string why) {
        return sprintf("connection %y of app %y cannot use the client secret of the operator: %s; give the connection "
            "a client secret of its own in option \"oauth2_client_secret\", or remove the setting%s", conn_name, app,
            why, why =~ /verif|pinned/ ? " (to trust the token server's own certificate authority, use option "
                "\"ssl_ca_cert_data\" or \"ssl_ca_file\" in a connection of the main system)" : "");
    }

    #! Puts sealed credentials with the operator's secret in place of @ref Word into the options of a client
    /** @param app the app of the connection
        @param conn_name the name of the connection, for the error
        @param opts the options of the client, with the app's defaults; changed
        @param workspace @ref True for a connection that restricted code (a workspace) owns
        @param names the URL template options of the app

        @throw TYPESCRIPT-REST-CONNECTION-ERROR the secret cannot be used for the connection: see getRefusal()
    */
    static seal(string app, string conn_name, reference<hash<auto>> opts, bool workspace,
            *hash<string, bool> names) {
        if (opts.oauth2_client_secret !== Word) {
            return;
        }
        if (*string why = TypeScriptOperatorOAuth2::getRefusal(app, opts, workspace, names)) {
            throw Error, TypeScriptOperatorOAuth2::getRefusalDesc(app, conn_name, why);
        }
        hash<auto> decl = TypeScriptOperatorOAuth2::getDecl(app);
        hash<auto> sopts = {
            "client_id": decl.client_id,
            "client_secret": decl.client_secret,
            "token_url": TypeScriptOperatorOAuth2::getTokenUrl(decl.token_url, opts, names),
            "grant_types": (decl.grant_type, "refresh_token"),
            "token_use_basic_auth": decl.token_use_basic_auth,
        };
        # the CA certificates of a connection of the main system; a workspace's are refused above
        if (opts.ssl_trust_store) {
            sopts.ssl_trust_store = opts.ssl_trust_store;
        } else if (*SSLTrustStore trust = AbstractConnection::getCaTrustStore(opts)) {
            sopts.ssl_trust_store = trust;
        } else if (opts.ssl_ca_path.val()) {
            sopts.ssl_ca_path = opts.ssl_ca_path;
        }
        remove opts.oauth2_client_secret;
        opts.oauth2_sealed_credentials = new SealedOAuth2Credentials(sopts);
    }

    #! Returns the operator's client secret for the code exchange of the host, if the connection can use it
    /** Only the host's code gets it (SandboxManager::isProcessWideRegistrationAllowed()), and only for a connection
        that getRefusal() accepts; any other code gets @ref Word

        @param app the app of the connection
        @param opts the options of the connection, with the app's defaults
        @param workspace @ref True for a connection that restricted code (a workspace) owns
        @param names the URL template options of the app
    */
    static *string getForHost(string app, hash<auto> opts, bool workspace, *hash<string, bool> names) {
        if (opts.oauth2_client_secret !== Word || !SandboxManager::isProcessWideRegistrationAllowed()
            || TypeScriptOperatorOAuth2::getRefusal(app, opts, workspace, names)) {
            return;
        }
        return TypeScriptOperatorOAuth2::getDecl(app).client_secret;
    }

    #! Returns the operator's client secret for an introspection request to the app's own introspection address
    /** @param app the app of the connection
        @param conn_name the name of the connection, for the text of an error
        @param introspection_url the address of the request
        @param opts the options of the connection, with the app's defaults
        @param workspace @ref True for a connection that restricted code (a workspace) owns
        @param names the URL template options of the app

        @throw TYPESCRIPT-REST-CONNECTION-ERROR the address is not the app's own, or the secret cannot be used for the
        connection
    */
    static string getForIntrospection(string app, string conn_name, string introspection_url, hash<auto> opts,
            bool workspace, *hash<string, bool> names) {
        if (*string why = TypeScriptOperatorOAuth2::getRefusal(app, opts, workspace, names)) {
            throw Error, TypeScriptOperatorOAuth2::getRefusalDesc(app, conn_name, why);
        }
        hash<auto> decl = TypeScriptOperatorOAuth2::getDecl(app);
        *string path = IntrospectionPaths{app.lwr()};
        if (!path || introspection_url != TypeScriptOperatorOAuth2::getTokenUrl(decl.token_url, opts, names) + path) {
            throw Error, TypeScriptOperatorOAuth2::getRefusalDesc(app, conn_name, "the introspection address is not "
                "the app's own");
        }
        return decl.client_secret;
    }

    #! Returns the declaration of an app with the operator's secret
    private:internal static *hash<auto> getDecl(string app) {
        AutoLock al(lock);
        return secret_map{app.lwr()};
    }

    #! Returns a token address of an app with the connection's values of the URL template options
    private:internal static *string getTokenUrl(*string url, hash<auto> opts, *hash<string, bool> names) {
        if (!url || !names) {
            return url;
        }
        return TypeScriptActionInterface::processUrl(url, opts, names);
    }
}
}
