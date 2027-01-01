/* -*- mode: c++; indent-tabs-mode: nil -*- */
/** @file QC_JavaScriptEntryLimit.h defines the JavaScriptEntryLimit class (qoretechnologies/qore#10082) */
/*
    Copyright 2026 Qore Technologies, s.r.o.

    Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
    documentation files (the "Software"), to deal in the Software without restriction, including without limitation
    the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
    permit persons to whom the Software is furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all copies or substantial portions of
    the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
    THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
    TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.
*/

#ifndef _QORE_V8_QC_JAVASCRIPTENTRYLIMIT_H
#define _QORE_V8_QC_JAVASCRIPTENTRYLIMIT_H

#include "v8-module.h"

#include <atomic>
#include <memory>
#include <thread>

DLLLOCAL extern qore_classid_t CID_JAVASCRIPTENTRYLIMIT;
DLLLOCAL extern QoreClass* QC_JAVASCRIPTENTRYLIMIT;

DLLLOCAL QoreClass* initJavaScriptEntryLimitClass(QoreNamespace& ns);

//! The private data of a JavaScriptEntryLimit object: a limit of the waits of one thread to enter JavaScript programs
/** The limit is in a list of the thread that made it; it ends when the object is destroyed.  The state is shared with
    the list, so that the object can be destroyed in another thread (which is an error) without a dangling entry
*/
class QoreV8EntryLimit : public AbstractPrivateData {
public:
    //! Starts a limit in the calling thread that ends in \a ms milliseconds; \a ms is greater than 0
    DLLLOCAL QoreV8EntryLimit(int64 ms);

    //! Ends the limit; an error if the calling thread is not the one that made it
    /** The limit ends in either case; the limits of the calling thread are not changed if it is another thread

        @return 0 for no error, -1 if the calling thread is another one, with the exception in \a xsink
    */
    DLLLOCAL int release(ExceptionSink* xsink);

    //! Returns the milliseconds that are left until the limit ends, rounded up, or 0 if it has ended
    /** @return the milliseconds, or -1 if the calling thread is not the one that made the limit, with the exception
        in \a xsink
    */
    DLLLOCAL int64 getRemaining(ExceptionSink* xsink) const;

    //! Returns the milliseconds that are left until the earliest end of the limits of the calling thread
    /** @param ms the milliseconds, rounded up, or 0 if the earliest limit has ended

        @return true if the thread has a limit, false if it has none (\a ms is not changed then)
    */
    DLLLOCAL static bool getThreadRemaining(int64& ms);

    //! The state of a limit, shared by the object and the list of the thread that made it
    struct State {
        //! the end, in microseconds of std::chrono::steady_clock
        int64 end_us;
        //! the thread that made the limit
        std::thread::id owner;
        //! cleared when the limit ends
        std::atomic<bool> active{true};
    };

private:
    std::shared_ptr<State> state;

    //! Raises the error of a use in another thread; returns -1
    DLLLOCAL int raiseOtherThread(const char* what, ExceptionSink* xsink) const;
};

#endif
