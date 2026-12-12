# Copyright (C) 2026 Qore Technologies, s.r.o.
# Verify that every Doxygen input path listed in DOX_INPUTS exists and is a regular file.

if (NOT DEFINED DOX_INPUTS OR "${DOX_INPUTS}" STREQUAL "")
    message(FATAL_ERROR "DOX_INPUTS is empty; refusing to build documentation without inputs")
endif()

set(_missing "")
foreach(_input IN LISTS DOX_INPUTS)
    if (NOT EXISTS "${_input}" OR IS_DIRECTORY "${_input}")
        list(APPEND _missing "${_input}")
    endif()
endforeach()

if (_missing)
    string(JOIN "\n  " _missing_str ${_missing})
    message(FATAL_ERROR "Missing Doxygen input file(s):\n  ${_missing_str}")
endif()
