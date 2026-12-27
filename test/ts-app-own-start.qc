# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT

#! Calls code before it wakes the module's own thread
class WakeCondition inherits Condition {
    public {
        *code<nothing()> before;
    }

    broadcast() {
        if (*code<nothing()> c = before) {
            c();
        }
        Condition::broadcast();
    }
}

#! Follows the starts of apps in the module's own thread, which starts an app again after a failed lookup
class OwnStart {
    public {
        #! gets an entry when the thread has ended the start of an app
        Queue ended();

        #! the class of the apps
        const Interface = "TypeScriptActionInterface::TypeScriptActionInterface";
    }

    private {
        StaticMember member = Class::forName(Interface).getStaticMember("app_retry_start");
        *code<nothing()> start = member.getValue();
        #! wakes the thread if it waits for the time of another app
        StaticMember wake_member = Class::forName(Interface).getStaticMember("app_retry_cond");
        Condition saved_wake = wake_member.getValue();
        WakeCondition wake();
        list<PlaceMutex> locks;
        bool running = False;
    }

    constructor(list<PlaceMutex> locks) {
        if (!start) {
            throw "TEST-ERROR", "the module cannot start apps itself";
        }
        if (exists OwnStart::getMember("app_retry_tid")) {
            throw "TEST-ERROR", "the module's own thread runs already";
        }
        wake_member.setValue(wake);
        self.locks = locks;
        foreach PlaceMutex m in (locks) {
            if (m.module) {
                m.notify = \check();
            }
        }
    }

    #! Restores the state before the test; the module's own thread can still wait for the time of an app
    restore() {
        foreach PlaceMutex m in (locks) {
            m.notify = NOTHING;
        }
        enable();
        if (!exists OwnStart::getMember("app_retry_tid")) {
            wake_member.setValue(saved_wake);
        }
    }

    #! Lets the module start apps itself
    enable() {
        remove wake.before;
        member.setValue(start);
    }

    #! The module does not start apps itself
    disable() {
        member.setValue(NOTHING);
    }

    #! Calls code before the module's own thread is started or woken, with the lock of the module held
    before(code<nothing()> c) {
        code<nothing()> own = start;
        wake.before = c;
        member.setValue(sub () {
            c();
            own();
        });
    }

    static auto getMember(string name) {
        return Class::forName(Interface).getStaticMember(name).getValue();
    }

    #! Returns True if the calling thread is the module's own thread and starts an app
    static bool isOwnThread() {
        return OwnStart::getMember("app_retry_tid") == gettid() && exists OwnStart::getMember("app_retry_current");
    }

    #! After a stop of the module's own thread the module still has its TID, and would not start another one
    /** Only code of the host can stop this thread; until the process ends, failed apps are then started by callers only
    */
    static forgetThread() {
        Class::forName(Interface).getStaticMember("app_retry_times").setValue({});
        Class::forName(Interface).getStaticMember("app_retry_tid").setValue(NOTHING);
    }

    #! Called after each unlock of a lock of the module: the own thread ends its start with one
    /** Only the own thread follows its starts.  Another thread that read here that a start is running could go on only
        after the end of this start, and would then report it a second time
    */
    private check() {
        bool starts;
        try {
            if (OwnStart::getMember("app_retry_tid") != gettid()) {
                return;
            }
            starts = exists OwnStart::getMember("app_retry_current");
        } catch (hash<ExceptionInfo> ex) {
            # a thread that a sandbox governs cannot read it, and it is not the module's own thread
            return;
        }
        if (starts) {
            running = True;
        } else if (running) {
            running = False;
            ended.push(True);
        }
    }
}
