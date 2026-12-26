# Writes OUTPUT, a header that defines the macro NAME as the text of INPUT (a JavaScript source) in a raw string
# literal (qoretechnologies/qore#6845); the text of EMBED, a file with a path relative to EMBED_ROOT, takes the place of
# the mark /*%EMBED <path>%*/ in INPUT
file(READ "${INPUT}" _js)
set(_mark "/*%EMBED ${EMBED}%*/")
string(FIND "${_js}" "${_mark}" _found)
if (_found EQUAL -1)
    message(FATAL_ERROR "${INPUT} does not contain ${_mark}")
endif()
file(READ "${EMBED_ROOT}/${EMBED}" _embed)
string(REPLACE "${_mark}" "${_embed}" _js "${_js}")
string(FIND "${_js}" ")QOREJS\"" _found)
if (NOT _found EQUAL -1)
    message(FATAL_ERROR "${INPUT} contains the raw string delimiter )QOREJS\"")
endif()
file(WRITE "${OUTPUT}" "// generated from ${INPUT}; do not edit\n#define ${NAME} R\"QOREJS(${_js})QOREJS\"\n")
