# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT

# Restricted programs refuse imports as before: see qore_v8_refuse_imports() in src/QoreV8Program.cpp.
# Requires _node_include_dir (FindQoreLibnode.cmake).
set(_v8_import_callbacks_known
    SetHostImportModuleDynamicallyCallback
    SetHostImportModuleWithPhaseDynamicallyCallback
    SetHostInitializeImportMetaObjectCallback
)
file(READ "${_node_include_dir}/v8-isolate.h" _v8_isolate_h)
string(REGEX MATCHALL "SetHost[A-Za-z0-9]*Import[A-Za-z0-9]*Callback" _v8_import_callbacks "${_v8_isolate_h}")
unset(_v8_isolate_h)
if (NOT "SetHostImportModuleDynamicallyCallback" IN_LIST _v8_import_callbacks)
    message(FATAL_ERROR "${_node_include_dir}/v8-isolate.h has no SetHostImportModuleDynamicallyCallback(): "
        "adapt qore_v8_refuse_imports() in src/QoreV8Program.cpp and cmake/CheckV8ImportCallbacks.cmake to this "
        "version of V8")
endif()
list(REMOVE_DUPLICATES _v8_import_callbacks)
list(REMOVE_ITEM _v8_import_callbacks ${_v8_import_callbacks_known})
if (_v8_import_callbacks)
    message(FATAL_ERROR "${_node_include_dir}/v8-isolate.h has import callbacks that the module does not know: "
        "${_v8_import_callbacks}. Add them to qore_v8_refuse_imports() in src/QoreV8Program.cpp and to "
        "cmake/CheckV8ImportCallbacks.cmake")
endif()
