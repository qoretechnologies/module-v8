# -*- mode: qore; indent-tabs-mode: nil -*-
#! Qore TypeScriptProxy module definition

/*  TypeScriptProxy.qc Copyright 2024 - 2026 Qore Technologies, s.r.o.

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

#! Main namespace for the TypeScriptProxy module
public namespace TypeScriptProxy {
#! Proxy command "CALL": an async call without the directory of the app
/** Not sent any more: \c ts-proxy refuses it with \c PROTOCOL-ERROR; see @ref PC_APP_CALL
*/
public const PC_CALL = "CALL";

#! Proxy command "APP-CALL": make an async call and return the response
/** Arguments:
    - string: the name of the app
    - *string: the directory of a dynamic app, from the registration of the app in the parent process
    - *string: the name of the action
    - string: the key of the function
    - *list: the arguments of the function

    @since %TypeScriptProxy 1.2
*/
public const PC_APP_CALL = "APP-CALL";

#! Proxy command "SETUP-EVENT": setup the process with the given event source
public const PC_SETUP_EVENT = "SETUP-EVENT";

#! Proxy comment "RELEASE-EVENT": stop processing the given event source
public const PC_RELEASE_EVENT = "RELEASE-EVENT";

#! Proxy command "GET-REQUEST-TYPE": retrieve a dynamic type based on JS calls
public const PC_GET_REQUEST_TYPE = "GET-REQUEST-TYPE";

#! Proxy command "GET-RESPONSE-TYPE": retrieve a dynamic type based on JS calls
public const PC_GET_RESPONSE_TYPE = "GET-RESPONSE-TYPE";

#! Proxy command "GET-EVENT-TYPE": retrieve a dynamic type based on JS calls
public const PC_GET_EVENT_TYPE = "GET-EVENT-TYPE";

#! Proxy command "GET-DYNAMIC-OPTIONS": retrieve dynamic options based on JS calls
public const PC_GET_DYNAMIC_OPTIONS = "GET-DYNAMIC-OPTIONS";

#! Proxy command "SEARCH-RECORDS": start a bulk record search action based on JS calls
public const PC_SEARCH_RECORDS = "SEARCH-RECORDS";

#! Proxy command "GET-RECORDS": retrieve records based on JS calls
public const PC_GET_RECORDS = "GET-RECORDS";

#! Proxy command "RELEASE-SEARCH": release search based on JS calls
public const PC_RELEASE_SEARCH = "RELEASE-SEARCH";

#! Proxy command "EXIT": exit the process
public const PC_EXIT = "EXIT";

#! Valid commands
public const ValidCommands = {
    PC_CALL: True,
    PC_APP_CALL: True,
    PC_SETUP_EVENT: True,
    PC_RELEASE_EVENT: True,
    PC_GET_REQUEST_TYPE: True,
    PC_GET_RESPONSE_TYPE: True,
    PC_GET_EVENT_TYPE: True,
    PC_GET_DYNAMIC_OPTIONS: True,
    PC_SEARCH_RECORDS: True,
    PC_GET_RECORDS: True,
    PC_RELEASE_SEARCH: True,
    PC_EXIT: True,
};

#! Child response "STARTED"
/** body:
    - string pkey: the process unique hash key
    - int pid: the PID of the child process
*/
public const CC_STARTED = "STARTED";

#! Child response "OK"
public const CC_OK = "OK";

#! Child response "ERR" when an exception occurs
public const CC_ERR = "ERR";

#! Child command: "EVENT"
public const CC_EVENT = "EVENT";

#! Child commnad: "EVENT-START"
public const CC_EVENT_START = "EVENT-START";

#! Child command: "EVENT-TERMINATED"
public const CC_EVENT_TERMINATED = "EVENT-TERMINATED";

#! Child command: "EVENT-CHECKPOINT"
/** Sent by the child when an event function stores a delivery checkpoint, so that the parent can make it
    durable through the host's checkpoint callback.

    @since TypeScriptProxy 1.1
*/
public const CC_EVENT_CHECKPOINT = "EVENT-CHECKPOINT";

#! Child command: "STATUS"
public const CC_STATUS = "STATUS";

#! Valid responses
public const ValidResponses = {
    CC_OK: True,
    CC_ERR: True,
};

#! Class with proxy API methods to support clients and servers
public class TypeScriptProxy {
    public {
        const DefaultIoTimeout = 15s;

        #! The time that getCommand() waits for the text of a command once its size has arrived
        /** The other process sends the text at once after the size and gives up after @ref DefaultIoTimeout, so a text
            that is not there after twice that time does not come any more: the other process does not run, but has not
            ended either, as its end is seen at once

            @since %TypeScriptProxy 1.2.1
        */
        const CommandTextTimeout = 30s;

        #! The most values that valueNames() describes
        const MaxNamedValues = 100;

        #! The most elements of a list or a hash that valueNames() describes
        const MaxNamedElements = 20;

        #! The deepest nesting that valueNames() describes
        const MaxNamedDepth = 8;

        #! The most characters of a key that valueNames() gives
        const MaxNameSize = 100;
    }

    private {
        #! Socket connection to the other process
        Socket s();

        #! Is this a server?
        bool server;

        #! The number of the last command received by getCommand()
        *int command_no;
    }

    #! Creates the object
    constructor(bool server) {
        self.server = server;
    }

    #! Returns what a value is, for a log message: its keys and the types of its values, and never a value
    /** The arguments of a call and its result are not for a log.  At most 100 values, 20 elements of a list or a hash
        and 8 levels are described, whatever the size of the value.

        @param v the value

        @return a hash with the same keys, a list, or the name of a type; the class for an object

        @since %TypeScriptProxy 1.1
    */
    static auto valueNames(auto v) {
        int budget = MaxNamedValues;
        return TypeScriptProxy::valueNamesIntern(v, 0, \budget);
    }

    #! Returns what a value is; \a budget is the number of values that may still be described
    private:internal static auto valueNamesIntern(auto v, int depth, reference<int> budget) {
        switch (v.typeCode()) {
            case NT_LIST: {
                if (depth >= MaxNamedDepth || budget <= 0) {
                    return sprintf("list (%d elements)", v.size());
                }
                list<auto> rv = ();
                foreach auto e in (v) {
                    if ($# == MaxNamedElements || budget <= 0) {
                        push rv, sprintf("%d more elements", v.size() - $#);
                        break;
                    }
                    --budget;
                    push rv, TypeScriptProxy::valueNamesIntern(e, depth + 1, \budget);
                }
                return rv;
            }
            case NT_HASH: {
                if (depth >= MaxNamedDepth || budget <= 0) {
                    return sprintf("hash (%d keys)", v.size());
                }
                hash<auto> rv = {};
                foreach hash<auto> i in (v.pairIterator()) {
                    if ($# == MaxNamedElements || budget <= 0) {
                        rv."..." = sprintf("%d more keys", v.size() - $#);
                        break;
                    }
                    --budget;
                    rv{i.key.substr(0, MaxNameSize)} = TypeScriptProxy::valueNamesIntern(i.value, depth + 1, \budget);
                }
                return rv;
            }
            case NT_OBJECT:
                return v.className();
        }
        return v.type();
    }

    #! Returns the text of an exception for a log
    /** The same as get_exception_string(), but only the name and the message of an error of an app are given, and the
        names of the argument of another error: the request and the response that a client adds to its errors are not
        for a log, and the caller gets them with the exception.

        If the text cannot be made, this function gives only the code of the error and that of the reason, so that a
        caller that handles an exception always comes to its next step.  This is so in a thread that was stopped (that
        is cancelled, or whose program was interrupted or has reached its time limit), as each loop raises the error of
        the stop again, and for an error that has text with an invalid encoding, for example.

        @param ex the exception

        @return the text

        @since %TypeScriptProxy 1.1
    */
    static string exceptionText(hash<ExceptionInfo> ex) {
        try {
            return get_exception_string(TypeScriptProxy::withoutErrorData(ex));
        } catch (hash<ExceptionInfo> reason) {
            # not with defer_thread_cancel(): the text can call code of the program that was stopped
            return TypeScriptProxy::errorCodeText(ex, reason);
        }
    }

    #! Returns the text of an exception whose text cannot be made: its code, and that of the reason
    /** Without a loop, so it works in a thread that was stopped; the description of the reason can have data of the
        error, and is not given

        @param ex the exception
        @param reason the exception that was raised when the text was made

        @return the text

        @since %TypeScriptProxy 1.1
    */
    static string errorCodeText(hash<ExceptionInfo> ex, hash<ExceptionInfo> reason) {
        return sprintf("%s (no text: %s)", ex.err, reason.err);
    }

    #! Returns the name and the message of an error of an app
    /** @param err the error: a string, a hash or a JavaScript object

        @return the text

        @since %TypeScriptProxy 1.1
    */
    static string errorText(auto err) {
        # an error can be in another one with one of these names
        for (int i = 0; i < 3; ++i) {
            switch (err.typeCode()) {
                case NT_STRING:
                    return err.val() ? err : "an error without a message";
                case NT_HASH:
                case NT_OBJECT:
                    break;
                default:
                    return "an error without a message";
            }
            auto message = TypeScriptProxy::errorKey(err, "message");
            if (message.typeCode() == NT_STRING && message.val()) {
                auto name = TypeScriptProxy::errorKey(err, "name");
                return name.typeCode() == NT_STRING && name.val() ? name + ": " + message : message;
            }
            err = TypeScriptProxy::errorKey(err, "_err") ?? TypeScriptProxy::errorKey(err, "err");
        }
        return "an error without a message";
    }

    #! Returns the exception and its causes without the data of errors (see exceptionText())
    /** @param ex the exception

        @return the exception with a text and an argument that can be logged

        @since %TypeScriptProxy 1.1
    */
    static hash<ExceptionInfo> withoutErrorData(hash<ExceptionInfo> ex) {
        switch (ex.err) {
            case "JAVASCRIPT-ASYNC-ERROR":
                # the description can have the data of a response
                ex.desc = TypeScriptProxy::errorKey(ex.arg, "message").typeCode() == NT_STRING
                    ? TypeScriptProxy::errorText(ex.arg)
                    : "Error in async request";
                remove ex.arg;
                break;
            case "JAVASCRIPT-EXCEPTION":
                remove ex.arg;
                ex.desc = TypeScriptProxy::withoutErrorArguments(ex.desc);
                break;
            default:
                ex.desc = TypeScriptProxy::withoutErrorArguments(ex.desc);
                auto cause = TypeScriptProxy::errorKey(ex.arg, "ex");
                if (cause instanceof hash<ExceptionInfo>) {
                    ex.arg = {"ex": TypeScriptProxy::withoutErrorData(cause)};
                } else if (exists ex.arg && ex.arg.typeCode() != NT_INT) {
                    # an integer is the error number of the system
                    ex.arg = TypeScriptProxy::valueNames(ex.arg);
                }
                break;
        }
        if (ex.next) {
            ex.next = TypeScriptProxy::withoutErrorData(ex.next);
        }
        return ex;
    }

    #! Returns the text of an error without the arguments that get_exception_string() adds
    /** The text of an error of a helper process is that of get_exception_string()
    */
    private:internal static auto withoutErrorArguments(auto desc) {
        return desc.typeCode() == NT_STRING
            ? regex_subst(desc, " \\(arg: .*", " (arg: ...)", RE_Global)
            : desc;
    }

    #! Returns the value of a key of the data of an error, if it has the key
    /** No exception is raised, as it would replace the one that is logged: the data can be a hashdecl without the
        member, or a JavaScript object with a getter that throws
    */
    private:internal static auto errorKey(auto data, string key) {
        if (data.typeCode() == NT_HASH) {
            return data.hasKey(key) ? data{key} : NOTHING;
        }
        if (data.typeCode() == NT_OBJECT && data.className() == "JavaScriptObject") {
            try {
                return call_object_method(data, "getProperty", key);
            } catch () {
                # the property cannot be read
            }
        }
    }

    #! Sends a string to the remote end
    private sendString(string str) {
        sendString(s, str);
    }

    #! Sends a string to the remote end
    private sendString(Socket sock, string str) {
        # first send the size as an 8-byte integer in network byte order
        sock.sendi8(str.size(), DefaultIoTimeout);
        # now send the UTF-8 string
        sock.send(str, DefaultIoTimeout);
    }

    #! Creates a hash for sending
    /** A reply (\c CC_OK, \c CC_ERR) has the number of the command that it answers (\c no), which the
        parent checks
    */
    private string makeSend(string cmd, *hash<auto> info) {
        # the names only: the values of a call's arguments hold the options of a connection, its secret and
        # tokens among them, and this text is logged as an error
        on_error rethrow $1.err, sprintf("%s (cannot serialize: cmd: %y info: %y)", $1.desc, cmd, keys info);
        return make_yaml({
            "cmd": cmd,
        } + (cmd == CC_OK || cmd == CC_ERR ? {"no": command_no} : NOTHING) + info);
    }

    #! Reads a string and returns the corresponding hash
    /** @param to the time to wait for a command to arrive; the text of a command that has arrived is waited for as long
        as the other process can need to send it (see @ref CommandTextTimeout)

        @return the command

        @throw SOCKET-TIMEOUT no command has arrived in time; the next call can wait again
        @throw CMD-ERROR the command is invalid, or its text has not arrived in time; what follows on the socket cannot
        be read as a command any more
    */
    private hash<auto> getCommand(*timeout to) {
        # first read message size
        int i = recvi8(to);
        string yaml;
        try {
            yaml = recv(i, CommandTextTimeout);
        } catch (hash<ExceptionInfo> ex) {
            if (ex.err == "SOCKET-TIMEOUT") {
                throw "CMD-ERROR", sprintf("the text of a command with %d bytes has not arrived within %y", i,
                    CommandTextTimeout);
            }
            rethrow;
        }
        auto v = parse_yaml(yaml);
        if (v.typeCode() != NT_HASH) {
            throw "CMD-ERROR", sprintf("Expecting type \"hash\"; got %y", v.fullType());
        }
        if (v.cmd.typeCode() != NT_STRING) {
            throw "CMD-ERROR", sprintf("Expecting \"cmd\" as a string; got %y", v.cmd.fullType());
        }
        command_no = v.no;
        return v;
    }

    #! Reads an 8-byte integer in network byte order from the socket
    private int recvi8(*timeout to) {
        return s.recvi8(to);
    }

    private string recv(int size, *timeout to) {
        return s.recv(size, to);
    }

    #! Log info messages
    private abstract info(string fmt, ...);

    #! Log error messages
    private abstract error(string fmt, ...);

    #! Log fatal messages
    private abstract fatal(string fmt, ...);
}
}