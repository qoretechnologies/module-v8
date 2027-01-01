# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT

# The headers determine the Node module ABI. Look for its exact soname before
# a generic development symlink, including in the headers' own install prefix.
# A previous find_library() may have cached an incompatible library.
set(_node_override "${LIBNODE}")
unset(LIBNODE CACHE)
unset(LIBNODE)

# Node 22 (V8 12.4) is the oldest version that the module can be built with.
set(_node_min_abi 127)
set(_node_min_name "Node 22 (V8 12.4, NODE_MODULE_VERSION 127)")

# Sets <out> to the NODE_MODULE_VERSION of a header directory, or to an empty string if it cannot be read.
function(qore_node_abi dir out)
    set(${out} "" PARENT_SCOPE)
    if (EXISTS "${dir}/node_version.h")
        file(STRINGS "${dir}/node_version.h" line REGEX "^#[ \t]*define[ \t]+NODE_MODULE_VERSION[ \t]+[0-9]+")
        if (line MATCHES "NODE_MODULE_VERSION[ \t]+([0-9]+)")
            set(${out} "${CMAKE_MATCH_1}" PARENT_SCOPE)
        endif()
    endif()
endfunction()

# Sets <out> to a text with the versions of Node and V8 of a header directory.
function(qore_node_name dir abi out)
    set(node "")
    set(v8 "")
    foreach(part MAJOR MINOR PATCH)
        file(STRINGS "${dir}/node_version.h" line REGEX "^#[ \t]*define[ \t]+NODE_${part}_VERSION[ \t]+[0-9]+")
        if (line MATCHES "_VERSION[ \t]+([0-9]+)")
            list(APPEND node "${CMAKE_MATCH_1}")
        endif()
    endforeach()
    if (EXISTS "${dir}/v8-version.h")
        foreach(part MAJOR MINOR)
            file(STRINGS "${dir}/v8-version.h" line REGEX "^#[ \t]*define[ \t]+V8_${part}_VERSION[ \t]+[0-9]+")
            if (line MATCHES "_VERSION[ \t]+([0-9]+)")
                list(APPEND v8 "${CMAKE_MATCH_1}")
            endif()
        endforeach()
    endif()
    list(JOIN node "." node)
    list(JOIN v8 "." v8)
    set(text "NODE_MODULE_VERSION ${abi}")
    if (v8)
        set(text "V8 ${v8}, ${text}")
    endif()
    if (node)
        set(text "Node ${node} (${text})")
    endif()
    set(${out} "${text}" PARENT_SCOPE)
endfunction()

# Sets <out> to the header directory of the newest Node that the module can be built with and that has its library,
# or to an empty string. Searches the prefixes of CMake and the installations beside <dir>, such as /opt/nodejs-22
# beside /opt/nodejs, and Homebrew's versioned ones.
function(qore_find_newer_node dir out)
    set(${out} "" PARENT_SCOPE)
    get_filename_component(prefix "${dir}/../.." ABSOLUTE)
    file(GLOB prefixes LIST_DIRECTORIES true "${prefix}*")
    list(APPEND prefixes ${CMAKE_PREFIX_PATH} $ENV{CMAKE_PREFIX_PATH} ${CMAKE_SYSTEM_PREFIX_PATH})
    foreach(p IN LISTS prefixes)
        file(GLOB kegs LIST_DIRECTORIES true "${p}/opt/node*")
        list(APPEND prefixes ${kegs})
    endforeach()
    list(REMOVE_DUPLICATES prefixes)
    set(best 0)
    foreach(p IN LISTS prefixes)
        qore_node_abi("${p}/include/node" abi)
        if (abi AND NOT abi LESS _node_min_abi AND abi GREATER best)
            file(GLOB libs "${p}/lib*/libnode.so.${abi}*" "${p}/lib*/*/libnode.so.${abi}*"
                "${p}/lib*/libnode.${abi}.dylib")
            if (libs)
                set(best "${abi}")
                set(${out} "${p}/include/node" PARENT_SCOPE)
            endif()
        endif()
    endforeach()
endfunction()

if (DEFINED ENV{NODE_INCLUDE_DIR})
    set(_node_include_dir "$ENV{NODE_INCLUDE_DIR}")
elseif (DEFINED ENV{NODE_LIB_DIR} AND EXISTS "$ENV{NODE_LIB_DIR}/../include/node/node_version.h")
    get_filename_component(_node_include_dir "$ENV{NODE_LIB_DIR}/../include/node" REALPATH)
else()
    find_path(_node_include_dir node_version.h PATH_SUFFIXES node NO_CACHE)
    string(REGEX REPLACE "/$" "" _node_include_dir "${_node_include_dir}")
endif()
if (NOT EXISTS "${_node_include_dir}/node_version.h")
    message(FATAL_ERROR "Cannot find node_version.h. Set NODE_INCLUDE_DIR to the Node header directory.")
endif()
qore_node_abi("${_node_include_dir}" _node_abi)
if (NOT _node_abi)
    message(FATAL_ERROR "Cannot determine NODE_MODULE_VERSION from ${_node_include_dir}/node_version.h")
endif()
if (_node_abi LESS _node_min_abi)
    qore_node_name("${_node_include_dir}" "${_node_abi}" _node_name)
    qore_find_newer_node("${_node_include_dir}" _node_newer)
    # An installation that was selected explicitly is never replaced by another one.
    if (_node_newer AND NOT DEFINED ENV{NODE_INCLUDE_DIR} AND NOT DEFINED ENV{NODE_LIB_DIR} AND NOT _node_override)
        message(STATUS "Skipping ${_node_name} in ${_node_include_dir}: the module needs ${_node_min_name} or newer")
        set(_node_include_dir "${_node_newer}")
        qore_node_abi("${_node_include_dir}" _node_abi)
    else()
        set(_node_hint "Install a newer version, or set NODE_INCLUDE_DIR and NODE_LIB_DIR to one.")
        if (_node_newer)
            get_filename_component(_node_newer_prefix "${_node_newer}/../.." ABSOLUTE)
            set(_node_hint "A newer version is in ${_node_newer_prefix}: set NODE_INCLUDE_DIR=${_node_newer} and "
                "NODE_LIB_DIR to the directory of its library.")
            list(JOIN _node_hint "" _node_hint)
        endif()
        message(FATAL_ERROR "${_node_name} in ${_node_include_dir} is too old: the module needs ${_node_min_name} "
            "or newer. ${_node_hint}")
    endif()
endif()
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
