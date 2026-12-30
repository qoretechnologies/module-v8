# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT

# The headers determine the Node module ABI. Look for its exact soname before
# a generic development symlink, including in the headers' own install prefix.
# A previous find_library() may have cached an incompatible library.
set(_node_override "${LIBNODE}")
unset(LIBNODE CACHE)
unset(LIBNODE)
if (DEFINED ENV{NODE_INCLUDE_DIR})
    set(_node_include_dir "$ENV{NODE_INCLUDE_DIR}")
elseif (DEFINED ENV{NODE_LIB_DIR} AND EXISTS "$ENV{NODE_LIB_DIR}/../include/node/node_version.h")
    get_filename_component(_node_include_dir "$ENV{NODE_LIB_DIR}/../include/node" REALPATH)
else()
    find_path(_node_include_dir node_version.h PATH_SUFFIXES node NO_CACHE)
endif()
if (NOT EXISTS "${_node_include_dir}/node_version.h")
    message(FATAL_ERROR "Cannot find node_version.h. Set NODE_INCLUDE_DIR to the Node header directory.")
endif()
file(STRINGS "${_node_include_dir}/node_version.h" _node_ver_line
    REGEX "^#[ \t]*define[ \t]+NODE_MODULE_VERSION[ \t]+[0-9]+")
if (NOT _node_ver_line MATCHES "NODE_MODULE_VERSION[ \t]+([0-9]+)")
    message(FATAL_ERROR "Cannot determine NODE_MODULE_VERSION from ${_node_include_dir}/node_version.h")
endif()
set(_node_abi "${CMAKE_MATCH_1}")
# The lowest supported versions: 22.20 and 24.3 are the first in which V8 tells a DOMException (such as the reason
# of an abort) as a native error (nodejs/node#58691), which the module relies on to tell an app's error from its data
foreach (_part MAJOR MINOR PATCH)
    file(STRINGS "${_node_include_dir}/node_version.h" _node_ver_line
        REGEX "^#[ \t]*define[ \t]+NODE_${_part}_VERSION[ \t]+[0-9]+")
    if (NOT _node_ver_line MATCHES "NODE_${_part}_VERSION[ \t]+([0-9]+)")
        message(FATAL_ERROR "Cannot determine NODE_${_part}_VERSION from ${_node_include_dir}/node_version.h")
    endif()
    set(_node_${_part} "${CMAKE_MATCH_1}")
endforeach()
set(_node_version "${_node_MAJOR}.${_node_MINOR}.${_node_PATCH}")
if (_node_version VERSION_LESS 22.20 OR (_node_MAJOR EQUAL 23)
        OR (_node_MAJOR EQUAL 24 AND _node_version VERSION_LESS 24.3))
    message(FATAL_ERROR "Node ${_node_version} (${_node_include_dir}) is not supported: Node 22.20 or a newer 22.x, "
        "or Node 24.3 or newer is required. Set NODE_INCLUDE_DIR to the headers of a supported Node.")
endif()
set(_node_names "libnode.so.${_node_abi}" "libnode.${_node_abi}.dylib" node)
if (DEFINED ENV{NODE_LIB_DIR})
    # Never silently fall back to a different installation.
    find_library(LIBNODE NAMES ${_node_names} PATHS "$ENV{NODE_LIB_DIR}" NO_DEFAULT_PATH NO_CACHE)
elseif (_node_override)
    set(LIBNODE "${_node_override}")
else()
    find_library(LIBNODE NAMES ${_node_names} HINTS "${_node_include_dir}/../../lib" NO_CACHE)
endif()
if (NOT LIBNODE OR NOT EXISTS "${LIBNODE}")
    message(FATAL_ERROR "Cannot find libnode for NODE_MODULE_VERSION=${_node_abi} "
        "(${_node_include_dir}). Set NODE_LIB_DIR to the matching library directory or specify -DLIBNODE.")
endif()
get_filename_component(_libnode_real "${LIBNODE}" REALPATH)
get_filename_component(_libnode_name "${_libnode_real}" NAME)
if (NOT _libnode_name MATCHES "^libnode[.]so[.]${_node_abi}([.]|$)"
        AND NOT _libnode_name MATCHES "^libnode[.]${_node_abi}[.]dylib$")
    message(FATAL_ERROR "Node header/library mismatch: headers in ${_node_include_dir} require "
        "NODE_MODULE_VERSION=${_node_abi}, but ${LIBNODE} resolves to ${_libnode_real}. "
        "Set NODE_LIB_DIR to the matching Node install or fix NODE_INCLUDE_DIR.")
endif()
# Preserve a validated user override, but repeat automatic discovery on reconfigure.
if (_node_override AND NOT DEFINED ENV{NODE_LIB_DIR})
    set(LIBNODE "${LIBNODE}" CACHE FILEPATH "libnode location")
endif()
message(STATUS "Using libnode: ${LIBNODE} (Node ${_node_version}, module ABI version: ${_node_abi})")
