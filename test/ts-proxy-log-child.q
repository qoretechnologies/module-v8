#!/usr/bin/env qore
# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# the child of ts-proxy-log.qtest: makes calls through the server process with the login in TS_PROXY_LOG_TEST_LOGIN and
# writes its log at DEBUG to the given file; prints what the calls returned as JSON, without the login
%modern
%requires TypeScriptActionInterface
%requires DataProvider
%requires Logger
%requires json
%requires HttpServer
%requires process

class WaitingObserver inherits Observer {
    public {
        Queue q();
    }

    update(string id, hash<auto> data) {
        q.push(data);
    }
}

#! A service that refuses each request and repeats the login header in its answer
class RepeatingHandler inherits AbstractHttpRequestHandler {
    hash<HttpResponseInfo> handleRequest(hash<auto> cx, hash<auto> hdr, *data b) {
        return <HttpResponseInfo>{
            "code": 401,
            "body": make_json({"error": "not valid: " + hdr.authorization}),
        };
    }
}

#! A process whose output comes in the given parts, one for each read
class OutputProcess inherits Process {
    public {
        list<string> parts;
        int no;
        # called once, when a part has been read and is not returned yet
        *code reading;
    }

    constructor(int no, list<string> parts) : Process("true") {
        self.no = no;
        self.parts = parts;
        wait();
    }

    int id() {
        return no;
    }

    bool running() {
        return parts.val();
    }

    *binary readStdoutBinary(int size, *timeout timeout) {
        *binary rv = parts ? binary(shift parts) : NOTHING;
        if (reading) {
            code call = remove reading;
            call();
        }
        return rv;
    }

    *binary readStderrBinary(int size, *timeout timeout) {
    }
}

#! Calls the given code when a message with the given text is logged, before the file gets the message
class CallingAppender inherits LoggerAppenderWithLayout {
    private {
        string text;
        *code call;
    }

    constructor(string text, code call) : LoggerAppenderWithLayout("calling", new LoggerLayoutPattern("%m")) {
        self.text = text;
        self.call = call;
        open();
    }

    processEventImpl(int type, auto params) {
        if (type == EVENT_LOG && call && params.find(text) >= 0) {
            code now = remove call;
            now();
        }
    }
}

LoggerAppenderFile appender("file", new LoggerLayoutPattern("%p %m%n"), ARGV[0]);
appender.open();
Logger logger("ts-proxy-log", LoggerLevel::getLevelDebug());
logger.addAppender(appender);
DataProvider::setGlobalLogger(logger);

string token = ENV.TS_PROXY_LOG_TEST_LOGIN;
if (ARGV[1] != "direct") {
    TypeScriptActionInterface::startServer();
}
TypeScriptActionInterface::initApp("proxy-log", True);
TypeScriptAppRestConnection conn({"name": "c1", "url": "tsrest-proxy-log://", "opts": {"token": token}});

AbstractDataProvider sub provider(string action) {
    return TypeScriptActionInterface::getDataProvider("proxy-log", conn).getChildProviderEx(action);
}

#! Returns the error of the call to the repeating service, and if its text has the login
hash<auto> sub repeated() {
    HttpServer server();
    on_exit delete server;
    server.setDefaultHandler("repeating", new RepeatingHandler());
    int port = server.addListener(<HttpListenerOptionInfo>{"node": "127.0.0.1", "service": 0}).port;
    try {
        provider("repeated").doRequest({"url": sprintf("http://127.0.0.1:%d/", port)});
        return {};
    } catch (hash<ExceptionInfo> ex) {
        return {
            "err": ex.err,
            "answer": ex.desc.find("not valid: ") >= 0,
            "login": ex.desc.find(token) >= 0,
        };
    }
}

auto sub result(code call) {
    try {
        return call();
    } catch (hash<ExceptionInfo> ex) {
        return ex.err;
    }
}

if (ARGV[1] == "unknown") {
    # an option with a value that is not text: its logins cannot be determined
    conn = new TypeScriptAppRestConnection({"name": "c2", "url": "tsrest-proxy-log://",
        "opts": {"token": token + "\xff"}});
    result(auto sub () { return provider("output").doRequest({}); });
    conn = new TypeScriptAppRestConnection({"name": "c3", "url": "tsrest-proxy-log://", "opts": {"token": token}});
    printf("RESULT: %s\n", make_json({"output": result(auto sub () { return provider("output").doRequest({}); })}));
    TypeScriptActionInterface::shutdownServer();
    exit(0);
}

if (ARGV[1] == "direct") {
    # the calls run in this process
    hash<auto> rv = {
        "failed": result(auto sub () { return provider("failed").doRequest({}); }),
        "repeated": repeated(),
        "throws": result(auto sub () { return provider("throws").doRequest({}); }),
    };
    rv.large = result(auto sub () { return provider("large").doRequest({}); });
    conn = new TypeScriptAppRestConnection({"name": "c2", "url": "tsrest-proxy-log://",
        "opts": {"token": token + "\xff"}});
    result(auto sub () { return provider("failed").doRequest({}); });
    printf("RESULT: %s\n", make_json(rv));
    exit(0);
}

if (ARGV[1] == "two") {
    # two processes, whose output is read in turns, with a login in a line that is not complete at the first read
    JavaScriptProgramProxy proxy();
    on_error {
        # the server processes end also if a call fails
        JavaScriptProgramProxy::shutdown();
        TypeScriptActionInterface::shutdownServer();
    }
    result(auto sub () {
        return proxy.getDynamicType("GET-REQUEST-TYPE", "proxy-log", "dependent", "c1", {"token": token}, {"key": "k"});
    });
    OutputProcess first(1, ("app first " + token.substr(0, 13), token.substr(13) + " end\napp first rest"));
    OutputProcess second(2, ("app second " + token.substr(0, 5), token.substr(5) + " end\napp second rest"));
    for (int i = 0; i < 2; ++i) {
        # the first one is still running when a missing output is to be logged, too
        proxy.testLogChildOutput(first, True);
        proxy.testLogChildOutput(second);
    }
    # both have ended: the rest of their output has no end of a line
    proxy.testLogChildOutput(first, True);
    proxy.testLogChildOutput(second, True);
    # nothing is left
    proxy.testLogChildOutput(first, True);
    JavaScriptProgramProxy::shutdown();
    TypeScriptActionInterface::shutdownServer();
    printf("RESULT: {}\n");
    exit(0);
}

if (ARGV[1] == "threads") {
    # a second thread reads the end of a line and logs it while the first one is about to write what it read before
    JavaScriptProgramProxy proxy();
    on_error {
        JavaScriptProgramProxy::shutdown();
        TypeScriptActionInterface::shutdownServer();
    }
    result(auto sub () {
        return proxy.getDynamicType("GET-REQUEST-TYPE", "proxy-log", "dependent", "c1", {"token": token}, {"key": "k"});
    });
    OutputProcess process(1, ("app one\napp two " + token.substr(0, 13), token.substr(13) + " end\napp three\n"));
    Queue done();
    LoggerAppenderFile file = remove appender;
    logger.removeAppender(file);
    logger.addAppender(new CallingAppender("app one", sub () {
        background sub () {
            on_exit done.push(True);
            proxy.testLogChildOutput(process);
        }();
        # an error here would not be seen: the row checks that the second thread wrote first
        done.get(30s);
    }));
    logger.addAppender(file);
    proxy.testLogChildOutput(process);
    # a second thread that logs the output while the first one reads: it can only go on when the first one has the part
    OutputProcess read(2, ("app cut " + token.substr(0, 5), token.substr(5) + " end\n"));
    Counter ended(1);
    bool waits = False;
    read.reading = sub () {
        background sub () {
            on_exit {
                done.push(True);
                ended.dec();
            }
            proxy.testLogChildOutput(read);
        }();
        # ends at once if nothing keeps the second thread from reading
        try {
            done.get(2s);
        } catch (hash<ExceptionInfo> ex) {
            waits = ex.err == "QUEUE-TIMEOUT";
        }
    };
    proxy.testLogChildOutput(read);
    ended.waitForZero();
    JavaScriptProgramProxy::shutdown();
    TypeScriptActionInterface::shutdownServer();
    printf("RESULT: {\"waits\": %s}\n", waits ? "true" : "false");
    exit(0);
}

if (ARGV[1] == "long") {
    # texts that take the most time, and connections whose logins have the same first or last characters
    JavaScriptProgramProxy proxy();
    on_error {
        JavaScriptProgramProxy::shutdown();
        TypeScriptActionInterface::shutdownServer();
    }
    string middle = reverse(token);
    string alike = token.substr(0, 12) + middle.substr(0, 14);
    string ends = middle.substr(0, 14) + token.substr(-12);
    string chars = "qz\u00bcabcdefgh" + get_random_string(24) + "abcdefgh\u00bc" + "z";
    foreach string login in (token, alike, ends, chars) {
        result(auto sub () {
            return proxy.getDynamicType("GET-REQUEST-TYPE", "proxy-log", "dependent", "c1", {"token": login},
                {"key": "k"});
        });
    }
    list<string> texts = (
        "app slow \u20ac" + strmul(token.substr(0, 4) + " ", 64 * 1024) + "end\n",
        sprintf("app alike %s... %s... end\n", token.substr(0, 22), alike.substr(0, 22)),
        sprintf("app ends ...%s ...%s end\n", token.substr(-22), ends.substr(-22)),
        # a text that was cut before it is logged: a short part of a login is left before the dots
        "app short " + token.substr(0, 6) + "... end\n",
        # the first byte of the next character of the text is that of the login, or the last byte of the one before
        "app char " + chars.substr(0, chars.length() - 2) + "\u00a4 end\n",
        "app last \u00fc" + chars.substr(3) + " end\n",
        # a read that ends in the login, one that ends where the line has its largest length, and one byte more
        "app across " + token.substr(0, 9), token.substr(9) + " end\n",
        "app edge " + strmul("x", 256 * 1024 - 22) + " " + token.substr(0, 12), token.substr(12) + " end\n",
        "app over " + strmul("x", 256 * 1024 - 21) + " " + token.substr(0, 12),
        token.substr(12) + " app rest\napp behind\n",
        "app large " + strmul("text ", 8 * 1024 * 1024) + "\n",
        "app done\n",
    );
    OutputProcess process(1, texts);
    date start = now_us();
    while (process.running()) {
        proxy.testLogChildOutput(process);
    }
    int ms = (now_us() - start).durationMilliseconds();
    JavaScriptProgramProxy::shutdown();
    TypeScriptActionInterface::shutdownServer();
    printf("RESULT: %d\n", ms);
    exit(0);
}

if (ARGV[1] == "many") {
    list<JavaScriptProgramProxy> proxies = (new JavaScriptProgramProxy(), new JavaScriptProgramProxy());
    on_error {
        JavaScriptProgramProxy::shutdown();
        TypeScriptActionInterface::shutdownServer();
    }
    code use = sub (int i, hash<auto> options) {
        result(auto sub () {
            return proxies[i].getDynamicType("GET-REQUEST-TYPE", "proxy-log", "dependent", "c1", options,
                {"key": "k"});
        });
    };
    code others = hash<auto> sub (int count) {
        return map {sprintf("token_%d", $1): get_random_string(24)}, xrange(1, count);
    };
    string again = "us" + reverse(token);
    string last = "la" + reverse(token);
    use(0, {"token": token});
    use(0, {"token": again});
    # written now, and read when the first login is forgotten: the first read does not get all of it, and the last line
    # goes on after the second one
    OutputProcess process(1, ("app old " + token + strmul(" ", 64 * 1024) + "\n",
        "app old " + token + "\napp open " + token.substr(0, 10),
        token.substr(10) + " app rest\napp again " + again + " " + last + " end\n"));
    use(0, others(400));
    use(0, others(400));
    use(0, {"token": again});
    use(0, others(400));
    use(0, {"token": last});
    while (process.running()) {
        proxies[0].testLogChildOutput(process);
    }
    # a new process, which has output at the first read
    JavaScriptProgramProxy::setTestChildSpawnedHook(sub (Process child) {
        proxies[0].testLogChildOutput(new OutputProcess(child.id(), ("app new\n",)));
    });
    proxies[0].testKillCurrentChild();
    use(0, {"token": last});
    JavaScriptProgramProxy::setTestChildSpawnedHook();
    # more than are kept for one call
    use(1, others(600));
    OutputProcess full(2, ("app full\n",));
    proxies[1].testLogChildOutput(full);
    JavaScriptProgramProxy::shutdown();
    TypeScriptActionInterface::shutdownServer();
    printf("RESULT: {}\n");
    exit(0);
}

hash<auto> rv = {
    "good": result(auto sub () { return provider("good").doRequest({}).value; }),
    "returns": result(auto sub () { return provider("returns").doRequest({}).value == token; }),
    "failed": result(auto sub () { return provider("failed").doRequest({}); }),
    "output": result(auto sub () { return provider("output").doRequest({}); }),
    # reads the rest of the output of the call before
    "next": result(auto sub () { return provider("failed").doRequest({}); }),
    "repeated": repeated(),
    "options": result(auto sub () {
        return keys provider("event").getActionOptionsWithOptions({"key": "k"});
    }),
};
# a connection whose options are used only for a type
{
    TypeScriptAppRestConnection old = conn;
    on_exit conn = old;
    conn = new TypeScriptAppRestConnection({"name": "c2", "url": "tsrest-proxy-log://",
        "opts": {"token": "zq" + reverse(token)}});
    result(auto sub () { return provider("dependent").getRequestTypeWithData({"key": "k"}); });
}
# ends with an error of the module's own; the message for a type is sent before it
result(auto sub () { return provider("dependent").getRequestTypeWithData({"key": "k"}); });
result(auto sub () { return provider("dependent").getResponseTypeWithData({"key": "k"}); });
result(auto sub () { return provider("event").getEventInfoWithOptions("event", {"key": "k"}); });
rv.event = result(auto sub () {
    TypeScriptActionEventDataProvider events = cast<TypeScriptActionEventDataProvider>(provider("event"));
    WaitingObserver observer();
    events.registerObserver(observer);
    events.observersReady();
    on_exit events.stopEvents();
    return observer.q.get().n;
});
rv.search = result(auto sub () {
    # one record in a block, so that each is an answer of its own
    AbstractDataProviderBulkRecordInterface records = TypeScriptActionInterface::getDataProvider("proxy-log", conn)
        .getChildProviderPath("tables/records").searchRecordsBulk(1);
    list<bool> found = ();
    while ((*hash<auto> block = records.getValue()) && block.token) {
        found += block.token[0] == token;
    }
    return found;
});

sub kill_children() {
    Dir d();
    d.chdir("/proc");
    foreach string pid in (d.listDirs("^[0-9]+$")) {
        *string stat = is_readable("/proc/" + pid + "/stat") ? File::readTextFile("/proc/" + pid + "/stat") : NOTHING;
        if (stat && (stat =~ x/\) [A-Za-z] ([0-9]+) /)[0].toInt() == getpid()) {
            kill(pid.toInt(), SIGKILL);
            rv.killed++;
        }
    }
}

# the output is read in parts, one after each failed call, until its end is there
result(auto sub () { return provider("long").doRequest({}); });
result(auto sub () { return provider("large").doRequest({}); });
for (int i = 0; i < 200 && File::readTextFile(ARGV[0]).find("app after") < 0; ++i) {
    result(auto sub () { return provider("failed").doRequest({}); });
}

# the server process ends and is started again; a call can end with the error of the socket of the killed process
kill_children();
rv.restart = map result(auto sub () { return provider("good").doRequest({}).value; }), xrange(1, 4);
rv.restart_output = result(auto sub () { return provider("output").doRequest({}); });

# the server process ends, and a new one ends as soon as it starts, as it cannot create its log directory: the call
# with the login has an error
setenv("TS_PROXY_LOGDIR", "/dev/null/none");
kill_children();
rv.crash = map result(auto sub () { return provider("good").doRequest({}); }), xrange(1, 4);
TypeScriptActionInterface::shutdownServer();
printf("RESULT: %s\n", make_json(rv));
