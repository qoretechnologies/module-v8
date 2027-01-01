/* indent-tabs-mode: nil -*- */
/*
    v8 Qore module

    Copyright (C) 2020 - 2026 Qore Technologies, s.r.o.

    This library is free software; you can redistribute it and/or
    modify it under the terms of the GNU Lesser General Public
    License as published by the Free Software Foundation; either
    version 2.1 of the License, or (at your option) any later version.

    This library is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
    Lesser General Public License for more details.

    You should have received a copy of the GNU Lesser General Public
    License along with this library; if not, write to the Free Software
    Foundation, Inc., 51 Franklin St, Fifth Floor, Boston, MA  02110-1301  USA
*/

#include "v8-module.h"

#include "QC_JavaScriptProgram.h"
#include "QC_TypeScriptProgram.h"
#include "QC_JavaScriptObject.h"
#include "QC_JavaScriptPromise.h"
#include "QC_SandboxCapture.h"
#include "QC_JavaScriptEntryLimit.h"
#include "QoreV8CallReference.h"
#include "QoreV8Program.h"
#include "QoreV8Environment.h"
#include "QoreV8Platform.h"

#include <dlfcn.h>

#include <mutex>
#include <string>

//static std::unique_ptr<v8::Platform> platform;
std::unique_ptr<QoreV8Platform> platform;
std::shared_ptr<node::InitializationResult> init_result;

//! set in a child process created with fork(); see qore_v8_forked_child()
static bool forked_child = false;
//! the platform in a child process created with fork(), which is never destroyed
static QoreV8Platform* forked_platform = nullptr;
//! the registration of the fork handler of the module
static QoreForkHandlerRegistration* fork_reg = nullptr;

bool qore_v8_forked_child() {
    return forked_child;
}

//! The fork handler of the module in the child process; see qore_v8_forked_child()
/** The platform is never destroyed in the child: its destructor, which is run when the process exits, joins the
    platform's worker threads, which do not exist in the child, so the child would wait for them forever (Linux) or
    abort (macOS).

    The exit-time code of libnode itself is not safe in the child either: libuv's uv_library_shutdown() destructor
    joins the threads of libuv's thread pool, which exist only in the parent (a hang on Linux, an abort on macOS), and
    on macOS the destructor of Node's static SigintWatchdogHelper destroys a Mach semaphore that the child does not
    have (an abort in every child).  The child therefore ends without running exit-time handlers (see
    qore_fork_child_exit_quickly()).

    It takes no lock and allocates no memory, as fork handlers in the child must not
*/
static void v8_fork_child(void* arg) {
    forked_child = true;
    forked_platform = platform.release();
#ifdef _QORE_HAS_FORK_CHILD_QUICK_EXIT
    qore_fork_child_exit_quickly();
#endif
}

static void v8_module_init(QoreModuleInitContext& ctx, ExceptionSink& xsink);
static void v8_module_ns_init(QoreNamespace* rns, QoreNamespace* qns, ExceptionSink& xsink);
static void v8_module_delete();
//static void v8_module_parse_cmd(const QoreString& cmd, ExceptionSink* xsink);

static QoreStringNode* v8_module_init_intern(bool repeat);
static bool qore_v8_node_init_called_here();

// module declaration for Qore 0.9.5+
extern "C" DLLEXPORT void v8_qore_module_desc(QoreModuleInfo& mod_info) {
    mod_info.name = QORE_V8_MODULE_NAME;
    mod_info.version = PACKAGE_VERSION;
    mod_info.desc = "v8 module";
    mod_info.author = "David Nichols";
    mod_info.url = "http://qore.org";
    mod_info.api_major = QORE_MODULE_API_MAJOR;
    mod_info.api_minor = QORE_MODULE_API_MINOR;
    mod_info.init = v8_module_init;
    mod_info.ns_init = v8_module_ns_init;
    mod_info.del = v8_module_delete;
    //mod_info.parse_cmd = v8_module_parse_cmd;
    mod_info.license = QL_LGPL;
    mod_info.license_str = "LGPL-2.1-or-later";

    /*
    mod_info.info = new QoreHashNode(autoTypeInfo);
    mod_info.info->setKeyValue("v8_version", new QoreStringNodeMaker(V8_VERSION), nullptr);
    mod_info.info->setKeyValue("v8_major", V8_MAJOR_VERSION, nullptr);
    mod_info.info->setKeyValue("v8_minor", V8_MINOR_VERSION, nullptr);
    mod_info.info->setKeyValue("v8_micro", V8_MICRO_VERSION, nullptr);
    */
}

QoreNamespace* V8NS = nullptr;
const TypedHashDecl* hashdeclJavaScriptRejectionInfo = nullptr;

/*
struct qore_v8_cmd_info_t {
    qore_v8_module_cmd_t cmd;
    bool requires_arg = true;

    DLLLOCAL qore_v8_cmd_info_t(qore_v8_module_cmd_t cmd, bool requires_arg)
        : cmd(cmd), requires_arg(requires_arg) {
    }
};

// module cmds
typedef std::map<std::string, qore_v8_cmd_info_t> mcmap_t;
static mcmap_t mcmap = {
};
*/

/*
static sig_vec_t sig_vec = {
#ifndef _Q_WINDOWS
    SIGSEGV, SIGBUS
#endif
};
*/

static void qore_v8_node_torn_down();

static void v8_module_shutdown() {
    //printd(5, "v8_module_shutdown()\n");
    // the module cannot be used again in the process, also if V8 and Node.js are not torn down below; a later load
    // of the module raises an error
    qore_v8_node_torn_down();
    if (forked_child) {
        // V8 and Node.js are left as they are in a child process created with fork(); tearing them down would wait
        // for threads and locks that do not exist in the child; see qore_v8_forked_child()
        printd(1, "v8_module_shutdown(): child process created with fork(); skipping V8 teardown\n");
        return;
    }
    if (!QoreV8Program::shutdown()) {
        // JavaScript code is still being executed in another thread; disposing of V8 and tearing down node
        // here would destroy the isolate and the platform under running code, which crashes the process.
        // The process is terminating in any case, so the platform is intentionally leaked instead; the
        // operating system reclaims the memory
        printd(1, "v8_module_shutdown(): JavaScript code is still being executed; skipping V8 teardown\n");
        return;
    }

    v8::V8::Dispose();
    v8::V8::DisposePlatform();

    node::TearDownOncePerProcess();
    platform = nullptr;
}

static void v8_module_init(QoreModuleInitContext& ctx, ExceptionSink& xsink) {
    QoreStringNode* err = v8_module_init_intern(false);
    // the handler only marks a child process created with fork(); it takes no lock.  It is registered once, and also
    // when the initialization of Node.js failed: libnode stays loaded then, and its exit-time code is not safe in a
    // child process (see v8_fork_child()).  It is registered only when this copy of the module initialized Node.js,
    // as only then is the module pinned (see qore_v8_pin_module()); otherwise a module whose initialization failed
    // may be unloaded, and the handler would be left registered in unmapped code
    if (!fork_reg && (!err || qore_v8_node_init_called_here())) {
        fork_reg = qore_register_fork_handler(QFR_MODULE_LEAF, "v8_forked_child", nullptr, nullptr, v8_fork_child,
            nullptr);
        if (!fork_reg && !err) {
            xsink.outOfMemory();
        }
    }
    if (err) {
        xsink.raiseException("MODULE-INIT-ERROR", err);
    }
}

//! The states of the initialization of Node.js in a process; see qore_v8_node_init_state_t
enum qore_v8_node_init_t : int {
    //! Node.js has not been initialized
    QV8NI_NONE = 0,
    //! Node.js was initialized
    QV8NI_DONE = 1,
    //! The initialization of Node.js failed
    QV8NI_FAILED = 2,
    //! Node.js was torn down
    QV8NI_TORN_DOWN = 3,
};

//! The version of the layout of qore_v8_node_init_state_t; a new layout needs a new version
#define QORE_V8_NODE_INIT_STATE_VERSION 1

extern "C" {
//! The state of the initialization of Node.js in the process, which every copy of the module finds (qore#9326)
/** Node.js can be initialized only once in a process: a second call of node::InitializeOncePerProcess() aborts the
    process, and libnode remains loaded when a module that uses it is unloaded.  A copy of this module from another
    file (a build tree and an installed module, or modules of two versions, in the module paths of two Programs) has
    its own data, so the state of the process is kept in this exported record, and a copy of the module uses the
    record of the copy that the process loaded first, which it finds with dlsym(RTLD_DEFAULT) (Qore loads binary
    modules with RTLD_GLOBAL).  A copy whose record is the first one is kept loaded (see qore_v8_pin_module()).

    It is a plain C structure, as copies of the module of other versions read it; its layout is identified by
    \c version, and a new layout needs a new version.  It is accessed only while a copy of the module is
    initialized or torn down, which Qore serializes.
*/
struct qore_v8_node_init_state_t {
    //! the version of the layout; QORE_V8_NODE_INIT_STATE_VERSION
    int version;
    //! the state of the initialization of Node.js; a qore_v8_node_init_t value
    int state;
    //! the file of the module that initialized Node.js
    char module[1024];
    //! the error of the initialization of Node.js, if it failed
    char error[2048];
};

DLLEXPORT qore_v8_node_init_state_t qore_v8_node_init_state = {QORE_V8_NODE_INIT_STATE_VERSION, QV8NI_NONE, "", ""};
}

//! Serializes the initialization of Node.js by this copy of the module; see v8_module_init_intern()
static std::mutex node_init_mutex;
//! True once this copy of the module has called node::InitializeOncePerProcess(), whether or not it succeeded
static bool node_init_called = false;

//! Returns true if this copy of the module has called node::InitializeOncePerProcess(); see v8_module_init()
static bool qore_v8_node_init_called_here() {
    std::lock_guard<std::mutex> lck(node_init_mutex);
    return node_init_called;
}

//! Copies a string to a fixed-size buffer of the state record, truncating it if needed
static void qore_v8_node_init_set(char* buf, size_t size, const char* str) {
    snprintf(buf, size, "%s", str);
}

//! Returns the file of this copy of the module, or an empty string if it cannot be found
/** The address is that of a function with internal linkage: a reference of the module to one of its exported
    symbols can be bound to the definition in another copy of the module that was loaded first
*/
static std::string qore_v8_module_file() {
    Dl_info info;
    if (!dladdr(reinterpret_cast<void*>(&qore_v8_module_file), &info) || !info.dli_fname) {
        return std::string();
    }
    return info.dli_fname;
}

//! Returns the state record of the process (see qore_v8_node_init_state_t), or nullptr with an error in \a err
static qore_v8_node_init_state_t* qore_v8_get_node_init_state(std::string& err) {
    qore_v8_node_init_state_t* st = static_cast<qore_v8_node_init_state_t*>(
        dlsym(RTLD_DEFAULT, "qore_v8_node_init_state"));
    if (!st) {
        // this copy of the module is not in the global scope of the process: it uses its own record
        return &qore_v8_node_init_state;
    }
    if (st->version != QORE_V8_NODE_INIT_STATE_VERSION) {
        // a copy of the module of another version was loaded first; whether it initialized Node.js cannot be told
        Dl_info info;
        err = "another v8 module, of an incompatible version, is loaded in this process";
        if (dladdr(st, &info) && info.dli_fname) {
            err += " ('";
            err += info.dli_fname;
            err += "')";
        }
        err += "; Node.js can be initialized only once in a process";
        return nullptr;
    }
    return st;
}

//! Keeps the module loaded until the process ends; returns 0 for success, -1 for an error, given in \a err
/** Qore unloads a binary module whose initialization fails, or whose load fails after its initialization, and loads
    it again for the next request for it, which would find fresh data in the module, without the result of the
    initialization of Node.js (qore#9326).  The module therefore remains loaded once it initializes Node.js, so that
    every later load of it finds the result of that initialization, as does every other copy of the module, which
    reads its state record (see qore_v8_node_init_state_t); this also keeps the code that the threads of V8's
    platform run mapped.  On glibc a module that defines unique symbols (STB_GNU_UNIQUE), as this one does, is never
    unloaded anyway; dyld unloads it.
*/
static int qore_v8_pin_module(const std::string& file, std::string& err) {
    if (file.empty()) {
        err = "cannot find the file of the v8 module";
        return -1;
    }
    // RTLD_NOLOAD returns a reference to the module that is already loaded, RTLD_NODELETE keeps it loaded when
    // its last reference is closed
    void* handle = dlopen(file.c_str(), RTLD_LAZY | RTLD_NOLOAD | RTLD_NODELETE);
    if (!handle) {
        const char* dl_err = dlerror();
        err = "cannot keep the v8 module '";
        err += file;
        err += "' loaded: ";
        err += dl_err ? dl_err : "unknown error";
        return -1;
    }
    // the reference taken here is not needed: the module stays loaded with RTLD_NODELETE
    dlclose(handle);
    return 0;
}

//! Records that the module was shut down in the process, so that a later load of the module raises an error
static void qore_v8_node_torn_down() {
    // the lock is not acquired in a child process created with fork(): a thread that does not exist in the child could
    // have held it when the process was copied
    std::unique_lock<std::mutex> init_lock(node_init_mutex, std::defer_lock);
    if (!forked_child) {
        init_lock.lock();
    }
    std::string err;
    qore_v8_node_init_state_t* st = qore_v8_get_node_init_state(err);
    if (st) {
        st->state = QV8NI_TORN_DOWN;
    }
}

//! Returns the error for a later load of the module, when Node.js has already been initialized in the process
static QoreStringNode* qore_v8_node_init_again_error(const qore_v8_node_init_state_t& st, bool same_module,
        const std::string& file) {
    SimpleRefHolder<QoreStringNode> err(new QoreStringNode);
    switch (st.state) {
        case QV8NI_FAILED:
            err->concat(st.error);
            err->sprintf(" (the initialization of Node.js failed earlier in this process, %s",
                same_module ? "in a previous load of this module" : "in the v8 module ");
            if (!same_module) {
                err->sprintf("'%s'", st.module);
            }
            err->concat("; Node.js can be initialized only once in a process)");
            break;
        case QV8NI_TORN_DOWN:
            err->concat("the v8 module has been shut down in this process, and Node.js cannot be initialized again");
            break;
        default:
            err->sprintf("Node.js has already been initialized in this process by the v8 module '%s', and this v8 "
                "module ('%s') cannot use it; Node.js can be initialized only once in a process", st.module,
                file.c_str());
            break;
    }
    return err.release();
}

//! Returns true if the Node.js options in the \c NODE_OPTIONS environment variable explicitly enable warnings
/** \c --warnings enables process warnings and \c --trace-warnings prints their stacks.  \c NODE_OPTIONS is a list
    of options separated by white space, in which double quotes group a value with spaces.
*/
static bool qore_v8_node_options_enable_warnings() {
    QoreEnvironmentValue node_options("NODE_OPTIONS");
    if (!node_options) {
        return false;
    }
    const std::string& str = node_options.str();
    std::string token;
    bool quoted = false;
    for (size_t i = 0, e = str.size(); i <= e; ++i) {
        char c = i < e ? str[i] : ' ';
        if (c == '"') {
            quoted = !quoted;
            continue;
        }
        if (!quoted && (c == ' ' || c == '\t' || c == '\n')) {
            if (token == "--warnings" || token == "--trace-warnings") {
                return true;
            }
            token.clear();
            continue;
        }
        token += c;
    }
    return false;
}

#ifdef DEBUG
// Read the scan predicate on the live thread-data hash; the public Qore getter returns a
// copy with freshly counted entries and cannot diagnose a stale count in the source.
static QoreValue f_dbg_thread_data_needs_scan(const QoreListNode*, RuntimeConfig&, ExceptionSink*) {
    return AbstractScannablePrivateData::needsScan(getProgram()->getThreadData());
}

// Supply a scannable Qore element to the deep converter's list writer in the test isolate.
static QoreValue f_dbg_array_with_leaf(const QoreListNode* args, RuntimeConfig&, ExceptionSink* xsink) {
    const QoreObject* js = get_param_value(args, 0).get<const QoreObject>();
    ReferenceHolder<QoreV8ProgramData> pgm(static_cast<QoreV8ProgramData*>(
        js->getReferencedPrivateData(CID_JAVASCRIPTPROGRAM, xsink)), xsink);
    if (!pgm) {
        if (!*xsink) {
            xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "The test JavaScript program has been deleted");
        }
        return QoreValue();
    }
    QoreV8ProgramHelper v8h(xsink, *pgm);
    return v8h ? qore_v8_dbg_array_with_leaf(v8h, get_param_value(args, 1)) : nullptr;
}

//! Sets the code that a change of \c TZ made through \c process.env calls while V8 detects the time zone again
/** Debug builds only, for tests (see qore_v8_dbg_set_env_write_hook()).

    @param hook the code to call, or no value to remove it
*/
static QoreValue f_dbg_env_write_hook(const QoreListNode* args, RuntimeConfig& rc, ExceptionSink* xsink) {
    qore_v8_dbg_set_env_write_hook(get_param_value(args, 0).get<const ResolvedCallReferenceNode>(), xsink);
    return QoreValue();
}

//! Sets the code that a heap check of JavaScriptProgram::requestHeapCheck() calls with its cap after it read the cap
/** Debug builds only, for tests (qoretechnologies/qore#9288)

    @param hook the code to call, or no value to remove it
*/
static QoreValue f_dbg_heap_check_hook(const QoreListNode* args, RuntimeConfig& rc, ExceptionSink* xsink) {
    qore_v8_dbg_set_heap_check_hook(get_param_value(args, 0).get<const ResolvedCallReferenceNode>(), xsink);
    return QoreValue();
}

//! Sets the code that a thread calls before it takes the isolate lock of a program that it uses
/** Debug builds only, for tests: the thread is counted as a user of the program already.  It is called for each entry
    into any program, also for nested ones

    @param hook the code to call, or no value to remove it
*/
static QoreValue f_dbg_entry_hook(const QoreListNode* args, RuntimeConfig& rc, ExceptionSink* xsink) {
    qore_v8_dbg_set_entry_hook(get_param_value(args, 0).get<const ResolvedCallReferenceNode>(), xsink);
    return QoreValue();
}

//! Sets the code that a thread calls when it starts to wait for a program that another thread uses
/** Debug builds only, for tests (qoretechnologies/qore#10082): the thread is in the queue of the program's gate; the
    hook must not use a JavaScript program

    @param hook the code to call, or no value to remove it
*/
static QoreValue f_dbg_gate_wait_hook(const QoreListNode* args, RuntimeConfig& rc, ExceptionSink* xsink) {
    qore_v8_dbg_set_gate_wait_hook(get_param_value(args, 0).get<const ResolvedCallReferenceNode>(), xsink);
    return QoreValue();
}

//! Makes an unused object in the C++ heap of a program that tells when it is finalized
/** Debug builds only, for tests (see qore_v8_dbg_cleanup_probe())

    @param js the program
    @param in_cleanup the object stays used until Node.js cleans up the environment of the program
*/
static QoreValue f_dbg_cleanup_probe(const QoreListNode* args, RuntimeConfig&, ExceptionSink* xsink) {
    const QoreObject* js = get_param_value(args, 0).get<const QoreObject>();
    ReferenceHolder<QoreV8ProgramData> pgm(static_cast<QoreV8ProgramData*>(
        js->getReferencedPrivateData(CID_JAVASCRIPTPROGRAM, xsink)), xsink);
    if (!pgm) {
        if (!*xsink) {
            xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "The test JavaScript program has been deleted");
        }
        return QoreValue();
    }
    QoreV8ProgramHelper v8h(xsink, *pgm);
    if (v8h) {
        qore_v8_dbg_cleanup_probe(v8h.getIsolate(), get_param_value(args, 1).getAsBool());
    }
    return QoreValue();
}

//! Returns the state of the object of dbg_cleanup_probe()
/** Debug builds only, for tests (see qore_v8_dbg_cleanup_probe_state())
*/
static QoreValue f_dbg_cleanup_probe_state(const QoreListNode*, RuntimeConfig&, ExceptionSink*) {
    return new QoreStringNode(qore_v8_dbg_cleanup_probe_state());
}

//! Returns the state of the release task of the page pool (qoretechnologies/qore#10405)
/** Debug builds only, for tests: \c covered tells if the version of V8 is one whose sources were read; \c kept and
    \c pending are 0 or 1: the kept task and the task of a worker thread that runs it; \c taken, \c replaced and
    \c run count the tasks; \c running is the number of tasks that are being run (0 or 1); \c alive is the number of
    tasks of the form of the release task that exist, read together with the others
*/
static QoreValue f_dbg_release_task_state(const QoreListNode*, RuntimeConfig&, ExceptionSink* xsink) {
    int kept, pending, running;
    int64_t taken, replaced, run, alive;
    platform->getReleaseTaskKeeper().getState(kept, pending, running, taken, replaced, run, alive);
    ReferenceHolder<QoreHashNode> rv(new QoreHashNode(autoTypeInfo), xsink);
#ifdef QORE_V8_KEEP_RELEASE_TASK
    rv->setKeyValue("covered", true, xsink);
#else
    rv->setKeyValue("covered", false, xsink);
#endif
    rv->setKeyValue("kept", kept, xsink);
    rv->setKeyValue("pending", pending, xsink);
    rv->setKeyValue("running", running, xsink);
    rv->setKeyValue("taken", taken, xsink);
    rv->setKeyValue("replaced", replaced, xsink);
    rv->setKeyValue("run", run, xsink);
    rv->setKeyValue("alive", alive, xsink);
    return rv.release();
}

//! Runs the kept release task of the page pool now (qoretechnologies/qore#10405)
/** Debug builds only, for tests; the function is the one of the task of the worker thread.  It returns when no task
    is being run any more, also by the worker thread.  The task of the worker thread that was posted for the kept task
    stays posted and finds nothing to run; one that a later task needs is posted then, so that two can be posted for a
    while

    @return True if a task was run
*/
static QoreValue f_dbg_run_release_task(const QoreListNode*, RuntimeConfig&, ExceptionSink*) {
    QoreV8ReleaseTaskKeeper& keeper = platform->getReleaseTaskKeeper();
    bool ran = keeper.runKept();
    keeper.waitIdle();
    return ran;
}

//! Returns the heap check counts of a program: interrupts requested, their callbacks run, and checks made
/** Debug builds only, for tests (qoretechnologies/qore#9288)
*/
static QoreValue f_dbg_heap_check_stats(const QoreListNode* args, RuntimeConfig&, ExceptionSink* xsink) {
    // the scheduling lock is not taken in a child created with fork(): another thread of the parent could have held it
    if (qore_v8_forked_child()) {
        QoreV8Program::raiseForkedChildError(xsink);
        return QoreValue();
    }
    const QoreObject* js = get_param_value(args, 0).get<const QoreObject>();
    ReferenceHolder<QoreV8ProgramData> pgm(static_cast<QoreV8ProgramData*>(
        js->getReferencedPrivateData(CID_JAVASCRIPTPROGRAM, xsink)), xsink);
    if (!pgm) {
        if (!*xsink) {
            xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "The test JavaScript program has been deleted");
        }
        return QoreValue();
    }
    int64 enqueued, invoked, checks;
    int stranded;
    pgm->getHeapCheckStats(enqueued, invoked, checks, stranded);
    ReferenceHolder<QoreHashNode> rv(new QoreHashNode(autoTypeInfo), xsink);
    rv->setKeyValue("enqueued", enqueued, xsink);
    rv->setKeyValue("invoked", invoked, xsink);
    rv->setKeyValue("checks", checks, xsink);
    rv->setKeyValue("stranded", stranded, xsink);
    rv->setKeyValue("failed", pgm->isHeapCheckFailed(), xsink);
    return rv.release();
}

//! Makes the next drains of heap check interrupts of a program fail without calling the function
/** Debug builds only, for tests (qoretechnologies/qore#9288)
*/
static QoreValue f_dbg_heap_check_fail_drains(const QoreListNode* args, RuntimeConfig&, ExceptionSink* xsink) {
    if (qore_v8_forked_child()) {
        QoreV8Program::raiseForkedChildError(xsink);
        return QoreValue();
    }
    const QoreObject* js = get_param_value(args, 0).get<const QoreObject>();
    ReferenceHolder<QoreV8ProgramData> pgm(static_cast<QoreV8ProgramData*>(
        js->getReferencedPrivateData(CID_JAVASCRIPTPROGRAM, xsink)), xsink);
    if (!pgm) {
        if (!*xsink) {
            xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "The test JavaScript program has been deleted");
        }
        return QoreValue();
    }
    pgm->dbgFailHeapCheckDrains((int)get_param_value(args, 1).getAsBigInt());
    return QoreValue();
}

//! Calls code while the calling thread holds the lock of a program, or the lock of the Qore values of the program
/** Debug builds only, for tests of a child process that is created meanwhile with fork() by another thread

    @param js the program, which the code must not use
    @param code the code to call
    @param values if true, the lock of the program's Qore values is held
*/
static QoreValue f_dbg_call_locked(const QoreListNode* args, RuntimeConfig&, ExceptionSink* xsink) {
    if (qore_v8_forked_child()) {
        QoreV8Program::raiseForkedChildError(xsink);
        return QoreValue();
    }
    const QoreObject* js = get_param_value(args, 0).get<const QoreObject>();
    ReferenceHolder<QoreV8ProgramData> pgm(static_cast<QoreV8ProgramData*>(
        js->getReferencedPrivateData(CID_JAVASCRIPTPROGRAM, xsink)), xsink);
    if (!pgm) {
        if (!*xsink) {
            xsink->raiseException("JAVASCRIPT-PROGRAM-ERROR", "The test JavaScript program has been deleted");
        }
        return QoreValue();
    }
    pgm->dbgCallLocked(get_param_value(args, 1).get<const ResolvedCallReferenceNode>(),
        get_param_value(args, 2).getAsBool(), xsink);
    return QoreValue();
}
#endif

static QoreStringNode* v8_module_init_intern(bool repeat) {
    // Node.js is initialized at most once in a process; a later load of the module (after a load that failed), and
    // any other copy of the module, has the result of the first initialization (qore#9326)
    std::lock_guard<std::mutex> init_lock(node_init_mutex);
    std::string file = qore_v8_module_file();
    qore_v8_node_init_state_t* st;
    {
        std::string err;
        st = qore_v8_get_node_init_state(err);
        if (!st) {
            return new QoreStringNode(err.c_str());
        }
    }
    if (st->state != QV8NI_NONE) {
        // a later load of this copy of the module after Node.js was initialized by it succeeds
        if (node_init_called && st->state == QV8NI_DONE) {
            return nullptr;
        }
        return qore_v8_node_init_again_error(*st, node_init_called, file);
    }
    {
        std::string err;
        if (qore_v8_pin_module(file, err)) {
            // Node.js has not been initialized: a later load of the module can try again
            return new QoreStringNode(err.c_str());
        }
    }

    if (!V8NS) {
        V8NS = new QoreNamespace("V8");
        preinitJavaScriptObjectClass();
        // before the class whose methods return it
        hashdeclJavaScriptRejectionInfo = init_hashdecl_JavaScriptRejectionInfo(*V8NS);
        V8NS->addSystemClass(initJavaScriptProgramClass(*V8NS));
        V8NS->addSystemClass(initTypeScriptProgramClass(*V8NS));
        V8NS->addSystemClass(initJavaScriptObjectClass(*V8NS));
        V8NS->addSystemClass(initJavaScriptPromiseClass(*V8NS));
        V8NS->addSystemClass(initSandboxCaptureClass(*V8NS));
        V8NS->addSystemClass(initJavaScriptEntryLimitClass(*V8NS));
#ifdef QORE_HAVE_PRIVATE_DATA_VALUE_CHECK
        qore_class_set_private_data_visitor(QC_JAVASCRIPTPROGRAM, qore_v8_program_check_values);
        qore_class_set_private_data_visitor(QC_TYPESCRIPTPROGRAM, qore_v8_program_check_values);
        qore_class_set_private_data_visitor(QC_JAVASCRIPTOBJECT, qore_v8_object_check_values);
        qore_class_set_private_data_visitor(QC_JAVASCRIPTPROMISE, qore_v8_object_check_values);
        qore_class_set_private_data_value_free(QC_SANDBOXCAPTURE);
#endif
#ifdef QORE_HAVE_CALL_REFERENCE_VALUE_CHECK
        qore_call_reference_set_values_visitor(typeid(QoreV8CallReference), qore_v8_call_reference_check_values);
#endif
#ifdef DEBUG
        V8NS->addBuiltinVariant("dbg_thread_data_needs_scan", f_dbg_thread_data_needs_scan, QCF_NO_FLAGS,
            QDOM_THREAD_CONTROL | QDOM_UNCONTROLLED_API, boolTypeInfo, 0);
        V8NS->addBuiltinVariant("dbg_array_with_leaf", f_dbg_array_with_leaf, QCF_NO_FLAGS,
            QDOM_EMBEDDED_LOGIC | QDOM_UNCONTROLLED_API, listTypeInfo, 2,
            QC_JAVASCRIPTPROGRAM->getTypeInfo(), QORE_PARAM_NO_ARG, "js", objectTypeInfo, QORE_PARAM_NO_ARG, "leaf");
        V8NS->addBuiltinVariant("dbg_env_write_hook", f_dbg_env_write_hook, QCF_NO_FLAGS,
            QDOM_PROCESS | QDOM_UNCONTROLLED_API, nothingTypeInfo, 1, codeOrNothingTypeInfo, QORE_PARAM_NO_ARG,
            "hook");
        V8NS->addBuiltinVariant("dbg_heap_check_hook", f_dbg_heap_check_hook, QCF_NO_FLAGS,
            QDOM_PROCESS | QDOM_UNCONTROLLED_API, nothingTypeInfo, 1, codeOrNothingTypeInfo, QORE_PARAM_NO_ARG,
            "hook");
        V8NS->addBuiltinVariant("dbg_entry_hook", f_dbg_entry_hook, QCF_NO_FLAGS,
            QDOM_PROCESS | QDOM_UNCONTROLLED_API, nothingTypeInfo, 1, codeOrNothingTypeInfo, QORE_PARAM_NO_ARG,
            "hook");
        V8NS->addBuiltinVariant("dbg_gate_wait_hook", f_dbg_gate_wait_hook, QCF_NO_FLAGS,
            QDOM_PROCESS | QDOM_UNCONTROLLED_API, nothingTypeInfo, 1, codeOrNothingTypeInfo, QORE_PARAM_NO_ARG,
            "hook");
        V8NS->addBuiltinVariant("dbg_cleanup_probe", f_dbg_cleanup_probe, QCF_NO_FLAGS,
            QDOM_EMBEDDED_LOGIC | QDOM_UNCONTROLLED_API, nothingTypeInfo, 2,
            QC_JAVASCRIPTPROGRAM->getTypeInfo(), QORE_PARAM_NO_ARG, "js", boolTypeInfo, QORE_PARAM_NO_ARG,
            "in_cleanup");
        V8NS->addBuiltinVariant("dbg_cleanup_probe_state", f_dbg_cleanup_probe_state, QCF_NO_FLAGS,
            QDOM_EMBEDDED_LOGIC | QDOM_UNCONTROLLED_API, stringTypeInfo, 0);
        V8NS->addBuiltinVariant("dbg_heap_check_stats", f_dbg_heap_check_stats, QCF_NO_FLAGS,
            QDOM_EMBEDDED_LOGIC | QDOM_UNCONTROLLED_API, hashTypeInfo, 1,
            QC_JAVASCRIPTPROGRAM->getTypeInfo(), QORE_PARAM_NO_ARG, "js");
        V8NS->addBuiltinVariant("dbg_heap_check_fail_drains", f_dbg_heap_check_fail_drains, QCF_NO_FLAGS,
            QDOM_EMBEDDED_LOGIC | QDOM_UNCONTROLLED_API, nothingTypeInfo, 2,
            QC_JAVASCRIPTPROGRAM->getTypeInfo(), QORE_PARAM_NO_ARG, "js", bigIntTypeInfo, QORE_PARAM_NO_ARG, "n");
        V8NS->addBuiltinVariant("dbg_release_task_state", f_dbg_release_task_state, QCF_NO_FLAGS,
            QDOM_EMBEDDED_LOGIC | QDOM_UNCONTROLLED_API, hashTypeInfo, 0);
        V8NS->addBuiltinVariant("dbg_run_release_task", f_dbg_run_release_task, QCF_NO_FLAGS,
            QDOM_PROCESS | QDOM_UNCONTROLLED_API, boolTypeInfo, 0);
        V8NS->addBuiltinVariant("dbg_call_locked", f_dbg_call_locked, QCF_NO_FLAGS,
            QDOM_THREAD_CONTROL | QDOM_UNCONTROLLED_API, nothingTypeInfo, 3,
            QC_JAVASCRIPTPROGRAM->getTypeInfo(), QORE_PARAM_NO_ARG, "js", codeTypeInfo, QORE_PARAM_NO_ARG, "code",
            boolTypeInfo, QORE_PARAM_NO_ARG, "values");
#endif
    }

    // An unhandled promise rejection is reported as a warning (with its stack) instead of being raised as an
    // uncaught exception.  Node's default would end the "process", which for an embedded program means the
    // program is marked invalid for good: every program that shares it (for example all TypeScript apps loaded
    // into one ts-proxy) then fails with "has been destroyed" until the host process is restarted, because of a
    // single promise nobody was waiting for (such as a network write that timed out in the background).  Handlers
    // a program registers for "unhandledRejection" itself still run.
    std::vector<std::string> args = {"qore", "--unhandled-rejections=warn"};
    // Node.js reports the use of an experimental feature once in each program; every TypeScriptProgram uses
    // module.stripTypeScriptTypes() (on Node.js builds with TypeScript support), which printed "ExperimentalWarning:
    // stripTypeScriptTypes is an experimental feature and might change at any time" on stderr for every program.
    // Warnings of this type are therefore not printed, with Node's documented --disable-warning option, unless
    // NODE_OPTIONS explicitly enables warnings (--warnings, --trace-warnings).  They are still emitted: a program's
    // process.on('warning') listener receives them, and warnings of every other type are printed as before
    if (!qore_v8_node_options_enable_warnings()) {
        args.push_back("--disable-warning=ExperimentalWarning");
    }
    // NOTE: stdio inheritance must stay enabled; otherwise node marks the stdio file descriptors of the embedding
    // process close-on-exec, so all child processes started by Qore afterwards (ex: with system() or backquote())
    // are started without stdin, stdout, and stderr unless they are explicitly redirected.  No flag here keeps
    // Node.js from making a stdout or stderr pipe non-blocking (kNoStdioInitialization only skips its checks at
    // startup and the restoration at exit); the bootstrap code of each program replaces process.stdout and
    // process.stderr for pipes and sockets instead (see QORE_V8_PROCESS_STDIO_BOOTSTRAP in QoreV8Program.cpp)
    {
        // Node.js reads the environment when it initializes the process (NODE_OPTIONS, OpenSSL and ICU settings)
        QoreEnvironmentReadLock env_lock;
        // from here on, Node.js counts the process as initialized, also if the call fails or throws
        node_init_called = true;
        st->state = QV8NI_FAILED;
        qore_v8_node_init_set(st->module, sizeof st->module, file.c_str());
        qore_v8_node_init_set(st->error, sizeof st->error, "the initialization of Node.js failed");
        init_result =
            node::InitializeOncePerProcess(args, {
                node::ProcessInitializationFlags::kEnableStdioInheritance,
                // Qore owns process signal handling. Node's defaults also replace the JVM's
                // SIGSEGV handler with its WebAssembly trap handler, breaking runtime coexistence.
                node::ProcessInitializationFlags::kNoDefaultSignalHandling,
                node::ProcessInitializationFlags::kNoInitializeV8,
                node::ProcessInitializationFlags::kNoInitializeNodeV8Platform,
            });
    }

    if (!init_result->errors().empty()) {
        SimpleRefHolder<QoreStringNode> err(new QoreStringNode);
        for (const std::string& error : init_result->errors()) {
            if (!err->empty()) {
                err->concat(", ");
            }
            err->concat(error.c_str());
        }
        qore_v8_node_init_set(st->error, sizeof st->error, err->c_str());
        return err.release();
    }

    // Create a v8::Platform instance. `MultiIsolatePlatform::Create()` is a way
    // to create a v8::Platform instance that Node.js can use when creating
    // Worker threads. When no `MultiIsolatePlatform` instance is present,
    // Worker threads are disabled.
    // Node's platform is wrapped, so that the tasks of a program end with it (see QoreV8Platform)
    platform = std::make_unique<QoreV8Platform>(node::MultiIsolatePlatform::Create(4));

    // Initialize V8.
    v8::V8::InitializePlatform(platform.get());
    v8::V8::SetFlagsFromString("--no-hard-abort");
    v8::V8::Initialize();
    st->state = QV8NI_DONE;
    st->error[0] = '\0';

    //printd(5, "v8_module_init_intern()\n");
    return nullptr;
}

static void v8_module_ns_init(QoreNamespace* rns, QoreNamespace* qns, ExceptionSink& xsink) {
    QoreProgram* pgm = getProgram();
    assert(pgm->getRootNS() == rns);
    if (!pgm->getExternalData(QORE_V8_MODULE_NAME)) {
        QoreNamespace* v8ns = V8NS->copy();
        rns->addNamespace(v8ns);
        /*
        // issue #4153: in case we only have the calling context here
        ExceptionSink xsink;
        QoreExternalProgramContextHelper pch(&xsink, pgm);
        if (!xsink) {
            pgm->setExternalData(QORE_V8_MODULE_NAME, new QoreV8Program(pgm, v8ns));
        }
        */
    }
}

static void v8_module_delete() {
    /*
    if (qore_v8_pgm) {
        qore_v8_pgm->doDeref();
        qore_v8_pgm = nullptr;
    }
    */
#ifdef DEBUG
    {
        // the debug hook is a Qore value held in a C++ static: it must be released before the types are freed, not
        // by the static destructors (see "Releasing Module State at Shutdown" in the Qore module guide)
        ExceptionSink xsink;
        qore_v8_dbg_set_env_write_hook(nullptr, &xsink);
        qore_v8_dbg_set_heap_check_hook(nullptr, &xsink);
        qore_v8_dbg_set_entry_hook(nullptr, &xsink);
        qore_v8_dbg_set_gate_wait_hook(nullptr, &xsink);
    }
#endif
    if (V8NS) {
        delete V8NS;
        V8NS = nullptr;
    }
    v8_module_shutdown();
    qore_unregister_fork_handler(fork_reg);
    fork_reg = nullptr;
}

/*
static void v8_module_parse_cmd(const QoreString& cmd, ExceptionSink* xsink) {
    //printd(5, "v8_module_parse_cmd() cmd: '%s'\n", cmd.c_str());

    const char* p = strchr(cmd.c_str(), ' ');
    QoreString str;
    QoreString arg;
    if (p) {
        QoreString nstr(&cmd, p - cmd.c_str());
        str = nstr;
        arg = cmd;
        arg.replace(0, p - cmd.c_str() + 1, (const char*)nullptr);
        arg.trim();
    } else {
        str = cmd;
        str.trim();
    }

    mcmap_t::const_iterator i = mcmap.find(str.c_str());
    if (i == mcmap.end()) {
        QoreStringNode* desc = new QoreStringNodeMaker("unrecognized command '%s' in '%s' (valid commands: ",
            str.c_str(), cmd.c_str());
        for (mcmap_t::const_iterator i = mcmap.begin(), e = mcmap.end(); i != e; ++i) {
            if (i != mcmap.begin())
                desc->concat(", ");
            desc->sprintf("'%s'", i->first.c_str());
        }
        desc->concat(')');
        xsink->raiseException("V8-PARSE-COMMAND-ERROR", desc);
        return;
    }

    if (i->second.requires_arg) {
        if (arg.empty()) {
            xsink->raiseException("V8-PARSE-COMMAND-ERROR", "missing argument / command name in parse command: '%s'",
                cmd.c_str());
            return;
        }
    } else {
        if (!arg.empty()) {
            xsink->raiseException("V8-PARSE-COMMAND-ERROR", "extra argument / command name in parse command: '%s'",
                cmd.c_str());
            return;
        }
    }

    QoreProgram* pgm = getProgram();
    QoreV8Program* v8pgm = static_cast<QoreV8Program*>(pgm->getExternalData(QORE_V8_MODULE_NAME));
    //printd(5, "parse-cmd '%s' v8pgm: %p v8ns: %p\n", arg.c_str(), v8pgm, v8pgm->getV8Namespace());
    if (!v8pgm) {
        QoreNamespace* v8ns = V8NS->copy();
        pgm->getRootNS()->addNamespace(v8ns);
        v8pgm = new QoreV8Program(pgm, v8ns);
        pgm->setExternalData(QORE_V8_MODULE_NAME, v8pgm);
        pgm->addFeature(QORE_V8_MODULE_NAME);
    }

    i->second.cmd(xsink, arg, v8pgm);
}
*/
