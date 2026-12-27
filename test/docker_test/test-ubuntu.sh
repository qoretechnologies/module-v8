#!/bin/bash

set -e
set -x

# --check-upstream-schemas: build, then run only the scheduled upstream schema check
check_upstream=
if [ "${1:-}" = --check-upstream-schemas ] && [ $# -eq 1 ]; then
    check_upstream=1
elif [ $# -ne 0 ]; then
    echo "Usage: $0 [--check-upstream-schemas]" >&2
    exit 1
fi

ENV_FILE=/tmp/env.sh

. ${ENV_FILE}

# setup MODULE_SRC_DIR env var
cwd=`pwd`
if [ -z "${MODULE_SRC_DIR}" ]; then
    if [ -e "$cwd/src/QoreV8Program.cpp" ]; then
        MODULE_SRC_DIR=$cwd
    else
        MODULE_SRC_DIR=$WORKDIR/module-v8
    fi
fi
echo "export MODULE_SRC_DIR=${MODULE_SRC_DIR}" >> ${ENV_FILE}

echo "export QORE_UID=999" >> ${ENV_FILE}
echo "export QORE_GID=999" >> ${ENV_FILE}

. ${ENV_FILE}

export MAKE_JOBS=4

# build module and install
echo && echo "-- building module --"
mkdir -p ${MODULE_SRC_DIR}/build
cd ${MODULE_SRC_DIR}/build
export NODE_LIB_DIR=/opt/nodejs/lib
cmake .. -DCMAKE_BUILD_TYPE=debug -DCMAKE_INSTALL_PREFIX=${INSTALL_PREFIX}
make -j${MAKE_JOBS}
make install
# the installed i18n catalogs are those of this checkout: all of them, with their content, none left over in the
# catalog root, and no catalog directory beside the installed module sources (qore#8869)
python3 -I "${MODULE_SRC_DIR}/test/test_check_installed_catalogs.py"
python3 -I "${MODULE_SRC_DIR}/test/test_check_dox_inputs.py"
python3 -I "${MODULE_SRC_DIR}/test/test_libnode.py"
# the catalogue's Debian vendored-dependency metadata (vendor manifest, copyright map, notice manifest and
# debian/copyright) must describe exactly what yarn.lock selects; a dependency change regenerates it with
# ts/debian/vendor_metadata.py refresh (see ts/debian/README.source)
python3 -I -B -W error "${MODULE_SRC_DIR}/ts/debian/tests/test_vendor_metadata.py"
python3 -I -B -W error "${MODULE_SRC_DIR}/ts/debian/tests/test_dependency_notices.py"
python3 -I -B "${MODULE_SRC_DIR}/ts/debian/vendor_metadata.py" check
python3 -I "${MODULE_SRC_DIR}/test/check_installed_catalogs.py" "${MODULE_SRC_DIR}" \
    "${MODULE_SRC_DIR}/build/install_manifest.txt"

# build the TypeScript dist from THIS branch so the tests run against the
# matching catalogue.  The build must be self-contained: do not depend on a
# pre-built dist from the base image, which may be out of sync with the qlib in
# this branch.
echo && echo "-- building TypeScript dist --"
cd ${MODULE_SRC_DIR}/ts
corepack enable
yarn install
export NODE_OPTIONS="--max-old-space-size=8192"
yarn build
echo "export QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT=${MODULE_SRC_DIR}/ts/dist/index.js" >> ${ENV_FILE}
. ${ENV_FILE}

# Installed release qualification covers this checkout's master catalogue, never ambient developer/runner fixtures.
unset QORE_TYPESCRIPT_ACTION_SCRIPTS QORE_TYPESCRIPT_ACTION_TEST_SCRIPTS
unset QORE_DATA_PROVIDERS QORE_CONNECTION_PROVIDERS QORE_DATASOURCE_PROVIDERS
unset QORE_PROVIDER_INDEX_DIR

# The catalogue deliberately ships no HubSpot documents. Every upstream schema document that CI qualifies is pinned
# by the SHA-256 of its bytes in schema-inputs.json; CI reads the pinned documents from the project's private mirror
# with the job token, never from the upstream services (a scheduled job compares them with the pins). Keep only the
# checksum/provenance manifests in CI artifacts, never the documents.
qualification_dir=${MODULE_SRC_DIR}/qualification
qualification_index=$(mktemp -d)
schema_inputs=$(mktemp -d)
hubspot_cache=$(mktemp -d)
app_schema_cache=$(mktemp -d)
trap 'rm -rf "$qualification_index" "$schema_inputs" "$hubspot_cache" "$app_schema_cache"' EXIT HUP INT TERM
mkdir -p "$qualification_dir"
if [ -n "$check_upstream" ]; then
    # The scheduled check: compare the upstream documents with the pins and run the user-facing update commands
    # against the upstream services; it reports every change as "upstream changed: SOURCE, PIN → DIGEST".
    upstream_cache=$(mktemp -d)
    trap 'rm -rf "$qualification_index" "$schema_inputs" "$hubspot_cache" "$app_schema_cache" "$upstream_cache"' \
        EXIT HUP INT TERM
    node "${MODULE_SRC_DIR}/test/docker_test/schema-inputs.cjs" check-upstream "$upstream_cache"
    exit 0
fi
node "${MODULE_SRC_DIR}/test/docker_test/schema-inputs.cjs" mirror "$schema_inputs"
hubspot_setup_log="$qualification_dir/hubspot-schema-setup-${CI_JOB_NAME:-local}.log"
if ! node "${MODULE_SRC_DIR}/ts/dist/schema-cache/hubspot-cli.js" \
        --cache-dir "$hubspot_cache" import "$schema_inputs/hubspot" > "$hubspot_setup_log" 2>&1; then
    cat "$hubspot_setup_log"
    exit 1
fi
QORE_HUBSPOT_SCHEMA_SNAPSHOT=$(node "${MODULE_SRC_DIR}/ts/dist/schema-cache/hubspot-cli.js" \
    --cache-dir "$hubspot_cache" status)
export QORE_HUBSPOT_SCHEMA_SNAPSHOT
cp "$QORE_HUBSPOT_SCHEMA_SNAPSHOT/manifest.json" \
    "$qualification_dir/hubspot-schema-manifest-${CI_JOB_NAME:-local}.json"

# Run the offline jest suites, including the missing-cache and cache-integrity regressions, without service
# access. Every suite that jest finds is gating or excluded with a reason in jest-suites.json; the check fails
# for a suite in neither list, so that no suite stops running unnoticed.
cd "${MODULE_SRC_DIR}/ts"
node "${MODULE_SRC_DIR}/test/docker_test/jest-suites.cjs" check
jest_suites=$(node "${MODULE_SRC_DIR}/test/docker_test/jest-suites.cjs" gating)
# shellcheck disable=SC2086 # one suite path per word
node --experimental-vm-modules node_modules/jest/bin/jest.js --ci --maxWorkers=2 \
    --config src/jest.config.ts --runTestsByPath $jest_suites
# Repository and checksum-pinned private documents are qualification inputs; Debian exports omit them.
QORE_APP_SCHEMA_SNAPSHOTS=$("${MODULE_SRC_DIR}/test/docker_test/setup-app-schemas.sh" "$app_schema_cache" \
    "$schema_inputs")
export QORE_APP_SCHEMA_SNAPSHOTS
node -e 'const fs=require("fs"); const out=process.argv[1]; const result={};
for (const [id,dir] of Object.entries(JSON.parse(process.env.QORE_APP_SCHEMA_SNAPSHOTS))) {
    result[id]=JSON.parse(fs.readFileSync(dir+"/manifest.json"));
} fs.writeFileSync(out,JSON.stringify(result,null,2)+"\n");' \
    "$qualification_dir/app-schema-manifests-${CI_JOB_NAME:-local}.json"

# Ensure that every provider presentation string exported by the TypeScript
# catalogue has a current source-owned native i18n entry, and that no catalog
# survives for an app that has been removed from the catalogue. Run this only
# after rebuilding dist/index.js so the base image cannot hide source drift.
python3 "$MODULE_SRC_DIR/test/test_connection_option_labels.py"
# debian/tests/runtime requires the installed catalogue to register exactly the identities of
# ts/debian/expected-inventory.json; check the record against the catalogue built from this checkout, in the
# runtime test's environment
python3 -I -B -W error "$MODULE_SRC_DIR/ts/debian/tests/test_catalogue_inventory.py"
env -u NODE_PATH -u NODE_OPTIONS -u QORE_MODULE_DIR_ONLY -u QORE_INCLUDE_DIR -u QORE_TYPESCRIPT_ACTION_SCRIPTS \
    -u QORE_TYPESCRIPT_ACTION_TEST_SCRIPTS -u QORE_HUBSPOT_SCHEMA_SNAPSHOT -u QORE_APP_SCHEMA_SNAPSHOTS \
    -u QORE_DATA_PROVIDERS -u QORE_CONNECTION_PROVIDERS -u QORE_DATASOURCE_PROVIDERS -u QORE_PROVIDER_INDEX_DIR \
    QORE_MODULE_DIR="$MODULE_SRC_DIR/qlib:$MODULE_SRC_DIR/build${QORE_MODULE_DIR:+:$QORE_MODULE_DIR}" \
    QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT="$MODULE_SRC_DIR/ts/dist/index.js" \
    qore --enable-debug "$MODULE_SRC_DIR/ts/debian/tests/catalogue-inventory.qr" check \
    "$MODULE_SRC_DIR/ts/debian/expected-inventory.json"
# CI tree reuse: the develop skip decision and its GitHub status
python3 "${MODULE_SRC_DIR}/test/docker_test/test_tree_tested.py"
node --test \
    "${MODULE_SRC_DIR}/test/tenant-scan-dependencies.test.cjs" \
    "${MODULE_SRC_DIR}/test/docker_test/schema-inputs.test.cjs" \
    "${MODULE_SRC_DIR}/test/docker_test/jest-suites.test.cjs" \
    "${MODULE_SRC_DIR}/test/docker_test/load-test-variables.test.cjs" \
    "${MODULE_SRC_DIR}/test/docker_test/sync-i18n-translations.test.mjs" \
    "${MODULE_SRC_DIR}/test/docker_test/qualification-environment.test.mjs" \
    "${MODULE_SRC_DIR}/test/docker_test/check-i18n.test.mjs"
# The job log shows the first lines of the check's report and a count for each catalog file; the complete report is
# kept with the qualification artifacts.
"${MODULE_SRC_DIR}/test/docker_test/check-i18n.sh" \
    "${MODULE_SRC_DIR}/qlib/TypeScriptActionInterface/i18n" \
    "$qualification_dir/i18n-check-${CI_JOB_NAME:-local}.txt.gz"

# Build the complete provider index through Qore's qualified publication path
# using installed modules.  Keep the structured report even when qualification
# fails so CI never has to infer completeness from logs.
env -u QORE_TYPESCRIPT_ACTION_SCRIPTS -u QORE_TYPESCRIPT_ACTION_TEST_SCRIPTS \
    -u QORE_DATA_PROVIDERS -u QORE_CONNECTION_PROVIDERS -u QORE_DATASOURCE_PROVIDERS \
    -u QORE_PROVIDER_INDEX_DIR \
    qore "${MODULE_SRC_DIR}/test/docker_test/qualify-provider-discovery.q" \
    "$qualification_index" \
    "$qualification_dir/provider-discovery-${CI_JOB_NAME:-local}.json"

# add Qore user and group
groupadd -o -g ${QORE_GID} qore
useradd -o -m -d /home/qore -u ${QORE_UID} -g ${QORE_GID} qore

# own everything by the qore user
chown -R qore:qore ${MODULE_SRC_DIR}
chown -R qore:qore "$hubspot_cache" "$app_schema_cache"

# run the tests
export QORE_MODULE_DIR=${MODULE_SRC_DIR}/qlib:${MODULE_SRC_DIR}/build:${QORE_MODULE_DIR}
cd ${MODULE_SRC_DIR}
# the tests must load the modules that this job built, not the copies that the image already has
${MODULE_SRC_DIR}/test/docker_test/check-loaded-modules.sh ${MODULE_SRC_DIR}/build gosu qore:qore
failed_tests=()
for test in test/*.qtest; do
    if [ "$test" = test/hubspot-oauth.qtest ] || [ "$test" = test/shopify-oauth.qtest ] \
        || [ "$test" = test/log-values.qtest ] || [ "$test" = test/app-connection-options.qtest ] \
        || [ "$test" = test/ts-app-initialization.qtest ] \
        || [ "$test" = test/request-options.qtest ] \
        || [ "$test" = test/ts-post-auth-options.qtest ] \
        || [ "$test" = test/ts-schema-type-build.qtest ] || [ "$test" = test/ts-schema-sandbox-first.qtest ]; then
        # These fixtures register their own local apps; do not preload the live catalog.
        gosu qore:qore env -u QORE_TYPESCRIPT_MASTER_ACTION_SCRIPT -u QORE_TYPESCRIPT_ACTION_SCRIPTS \
            -u QORE_TYPESCRIPT_ACTION_TEST_SCRIPTS qore --enable-debug "$test" -vv || failed_tests+=("$test")
    else
        gosu qore:qore qore --enable-debug "$test" -vv || failed_tests+=("$test")
    fi
done

# ... and they still do once the tests have run
${MODULE_SRC_DIR}/test/docker_test/check-loaded-modules.sh ${MODULE_SRC_DIR}/build gosu qore:qore

if [ "${#failed_tests[@]}" -gt 0 ]; then
    echo "Failed tests:"
    for t in "${failed_tests[@]}"; do
        echo "  $t"
    done
    exit 1
fi
