# Copyright 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT

#! Capture the host warnings before the synthetic event function stores its checkpoint
class PollWarningCapture inherits LoggerAppenderWithLayout {
    private {
        Mutex m();
        list<string> messages = ();
        Queue saved();
    }

    constructor() : LoggerAppenderWithLayout("poll-capture", new LoggerLayoutPattern("%p %m")) {
    }

    processEventImpl(int type, auto params) {
        if (type == EVENT_LOG && params =~ /Polling (failed|recovered)/) {
            AutoLock al(m);
            push messages, params;
        }
    }

    list<string> run(TypeScriptAppRestConnection conn, Observer observer) {
        open();
        Logger logger("poll-warnings", LoggerLevel::getLevelWarn());
        logger.addAppender(self);
        *LoggerInterface previous = DataProvider::getGlobalLogger();
        DataProvider::setGlobalLogger(logger);
        on_exit DataProvider::setGlobalLogger(previous);
        TypeScriptActionEventDataProvider p = cast<TypeScriptActionEventDataProvider>(
            TypeScriptActionInterface::getDataProvider("js-openapi-test", conn)
                .getChildProviderEx("js-event-checkpoint"));
        p.setCheckpointPersistence({"version": 1, "seq": 0, "state": {"report": True}},
            sub (hash<auto> checkpoint) { saved.push(True); });
        p.registerObserver(observer);
        p.observersReady();
        on_exit p.stopEvents();
        saved.get(30s);
        AutoLock al(m);
        return messages;
    }

    static list<string> expected() {
        return (
            "WARN Polling failed for @js-openapi-test/js-event-checkpoint: HTTP 401",
            "WARN Polling failed for @js-openapi-test/js-event-checkpoint: no response from server",
            "WARN Polling recovered for @js-openapi-test/js-event-checkpoint",
        );
    }
}
