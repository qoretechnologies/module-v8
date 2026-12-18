#!/bin/bash
#
# Regenerates and atomically replaces the source-owned provider catalogs.
#
# Copyright 2026 Qore Technologies, s.r.o.

set -eo pipefail

src_dir=${1:?source directory argument is required}
i18n_parent="${src_dir}/qlib/TypeScriptActionInterface"
i18n_dir="${i18n_parent}/i18n"
stage_dir=
backup_dir=
schema_inputs=
hubspot_cache=
app_schema_cache=
module_build=

cleanup() {
    rc=$?
    trap - EXIT

    if [[ -n "${backup_dir}" && -d "${backup_dir}" ]]; then
        if [[ ! -e "${i18n_dir}" ]]; then
            mv "${backup_dir}" "${i18n_dir}" || rc=1
        else
            rm -rf "${backup_dir}" || rc=1
        fi
    fi
    if [[ -n "${stage_dir}" && -d "${stage_dir}" ]]; then
        rm -rf "${stage_dir}" || rc=1
    fi
    if [[ -n "${app_schema_cache}" && -d "${app_schema_cache}" ]]; then
        rm -rf "${app_schema_cache}" || rc=1
    fi
    if [[ -n "${hubspot_cache}" && -d "${hubspot_cache}" ]]; then
        rm -rf "${hubspot_cache}" || rc=1
    fi
    if [[ -n "${schema_inputs}" && -d "${schema_inputs}" ]]; then
        rm -rf "${schema_inputs}" || rc=1
    fi
    if [[ -n "${module_build}" && -d "${module_build}" ]]; then
        rm -rf "${module_build}" || rc=1
    fi
    exit "${rc}"
}
trap cleanup EXIT

# The CI base image provides this file.
# shellcheck disable=SC1091
. /tmp/env.sh
set -u

# Like CI, load this checkout's binary module with its qlib: the module installed in the image can predate a change
# to the binary module that the checkout's qlib uses. The build directory is outside the checkout.
module_build=$(mktemp -d)
NODE_LIB_DIR=/opt/nodejs/lib cmake -S "${src_dir}" -B "${module_build}" -DCMAKE_BUILD_TYPE=release >/dev/null
make -C "${module_build}" -j"$(nproc)" >/dev/null
export QORE_MODULE_DIR="${src_dir}/qlib:${module_build}${QORE_MODULE_DIR:+:${QORE_MODULE_DIR}}"
export QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT="${src_dir}/ts/dist/index.js"

# Regeneration explicitly retrieves the pinned schema documents that CI qualifies (schema-inputs.json) from
# their upstream services, so that it generates the catalogs that CI checks; a document that changed upstream fails
# until its pin is reviewed. The application and package build remain offline. Never put downloaded documents in
# the source-owned tree.
schema_inputs=$(mktemp -d)
node "${src_dir}/test/docker_test/schema-inputs.cjs" upstream "$schema_inputs"
hubspot_cache=$(mktemp -d)
node "${src_dir}/ts/dist/schema-cache/hubspot-cli.js" --cache-dir "$hubspot_cache" import "$schema_inputs/hubspot"
QORE_HUBSPOT_SCHEMA_SNAPSHOT=$(node "${src_dir}/ts/dist/schema-cache/hubspot-cli.js" \
    --cache-dir "$hubspot_cache" status)
export QORE_HUBSPOT_SCHEMA_SNAPSHOT
app_schema_cache=$(mktemp -d)
QORE_APP_SCHEMA_SNAPSHOTS=$("${src_dir}/test/docker_test/setup-app-schemas.sh" "$app_schema_cache" "$schema_inputs")
export QORE_APP_SCHEMA_SNAPSHOTS

stage_dir=$(mktemp -d -p "${i18n_parent}" .i18n.stage.XXXXXX)
backup_dir="${stage_dir}.old"

qore-data-provider-i18n --output "${stage_dir}" --owner TypeScriptActionInterface
node "${src_dir}/test/docker_test/sync-i18n-translations.mjs" "${i18n_dir}" "${stage_dir}"
qore-data-provider-i18n --no-color --check-source-tree --require-standard-locales \
    --require-complete-locales --owner TypeScriptActionInterface --output "${stage_dir}"
chmod 755 "${stage_dir}"

mv "${i18n_dir}" "${backup_dir}"
if ! mv "${stage_dir}" "${i18n_dir}"; then
    mv "${backup_dir}" "${i18n_dir}"
    backup_dir=
    exit 1
fi
stage_dir=
rm -rf "${backup_dir}"
backup_dir=
