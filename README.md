# module-v8
JavaScript / v8 module for Qore

HubSpot connection deployment and read-only CMS examples:
[Optional CMS authorization](docs/hubspot-cms-oauth.md).

The native library includes LGPL-2.1-or-later sources (see `COPYING.LGPL` and
`COPYING.GPL`); supporting headers and Qore modules retain their MIT notices.
TypeScript execution uses Node's built-in compiler where available, or the
`typescript` package (`node-typescript` on Debian/Ubuntu). The separately built
`ts/` app catalogue is optional; see `debian/README.source` for package scope.

## Local builds and tests

Node 22.20 or a newer 22.x, or Node 24.3 or newer, is required; CMake stops
with an error for other versions. Use matching Node headers and libnode. For a
separate Node 24 installation,
set `NODE_INCLUDE_DIR` to its `include/node` directory and `NODE_LIB_DIR`
to its `lib` directory before configuring. CMake looks for the library with
the headers' `NODE_MODULE_VERSION` first. With `NODE_LIB_DIR` set it searches
only that directory. Otherwise you can select a versioned library explicitly
with `-DLIBNODE=/path/to/libnode.so.137`. A development symlink must resolve
to a library whose name carries the matching ABI number. Configuration fails
if the real file is unversioned (for example, a regular file named `libnode.so`),
even with `-DLIBNODE`. Install a versioned libnode matching the headers so
CMake can verify the ABI.
On macOS, point `NODE_LIB_DIR` at the directory containing the matching
versioned dylib (for example, `/opt/nodejs/lib/libnode.137.dylib` for ABI 137).

The module needs Node 22 (V8 12.4, ABI 127) or newer. If the first Node that
CMake finds is older, it takes a newer one from its search prefixes or from
beside it (for example, `/opt/nodejs-22` beside `/opt/nodejs`). An older one that
is set with `NODE_INCLUDE_DIR`, `NODE_LIB_DIR` or `-DLIBNODE` is refused.

Where the Node.js library that the module embeds is built without Amaro, its
TypeScript type stripper (as Debian's and Ubuntu's are: there
`module.stripTypeScriptTypes()` exists but throws `ERR_NO_TYPESCRIPT`), the
module loads the `typescript` package instead, and a local build must be able
to find it, or the TypeScript programs and tests fail with
`QORE_TYPESCRIPT_UNAVAILABLE`. A local CMake build loads the package by the name
`typescript` (the CMake option `QORE_TYPESCRIPT_MODULE`), which the embedded
Node.js does not resolve to a system package by itself. Either configure the
build with the absolute path of the compiler, as the Debian package does:

```bash
cmake -DQORE_TYPESCRIPT_MODULE=/usr/share/nodejs/typescript/lib/typescript.js ..
```

or give the directory of the package in `NODE_PATH` when running the module and
its tests, for example where TypeScript comes from Debian's `node-typescript`:

```bash
NODE_PATH=/usr/share/nodejs qore --enable-debug test/sandbox-uncontrolled-api.qtest -v
```

## The tests in CI

The CI jobs run the files `test/*.qtest` with `test/docker_test/run-tests.py`,
several at a time: one for each two CPUs of the job, at most four, and only as many
as fit into its memory. A file passes only if it ends with the exit status 0
and prints QUnit's summary (`Ran 3 test cases, ...`) without failed test cases or
errors. A test must not share a port or a file with another one:
listen on port 0, and write below `TMPDIR`, which is a new directory for each file.
A file that checks how long something takes, or that needs more than half of a job's
memory, runs alone and says so on a line of its own:

```
# test-parallel: exclusive - <why>
```

Another file whose processes need more than 3 GiB of memory together says how much:

```
# test-memory: <MiB> - <why>
```

These files start first, then the longest ones, by
`test/docker_test/test-durations.tsv`. A job writes the same list with its own times
to `qualification/test-durations-<job>.tsv`; copy it from a green job after adding
long tests. A file that runs longer than 30 minutes fails with the call stacks of its
threads, and processes that a file leaves running are named and ended. The whole run
ends ten minutes before the time limit of the job; the files that did not run by then
are named, and the job fails.

To run all of them in the same way in a prepared environment:

```bash
python3 test/docker_test/run-tests.py
```

## CI verification after merges

For pushes to `develop`, the `tree-already-tested` preflight checks whether the
current commit or an immediate parent with the identical Git tree (for example
the branch of a merged pull request) already has a successful module pipeline.
It requires successful `test-ubuntu` and `test-alpine` jobs that ran their suites
(with their qualification artifacts, which expire after 7 days), so a pipeline
that itself reused earlier evidence never becomes evidence. When that evidence
is available, the platform jobs report success to GitHub with a link to the
earlier pipeline and finish before building or testing; the qualification
artifacts are those of the earlier pipeline. GitLab still creates the preflight
and lightweight platform jobs.

Feature branches, tags, scheduled pipelines (including the upstream schema
check) and pipelines started manually run in full. Set `QORE_CI_FORCE_FULL=1` to
require full verification on a `develop` push, for example after updating the
test images or dependencies without changing this repository's tree.

The preflight first uses `CI_JOB_TOKEN`. If the server refuses pipeline reads,
configure the masked CI variable `QORE_CI_READ_API_TOKEN` with a token that has
`read_api` access to `mirror/module-v8`. Missing credentials, API errors,
invalid responses and incomplete platform results retain the full pipeline, and
a failed preflight is allowed to fail without blocking the platform jobs.
This follows Qore's successful-tree reuse mechanism introduced in commit
`22a9b5c721`, as adapted in module-ncurses.

The deterministic preflight and status-reporting tests run on both CI platforms.
To run them locally:

```bash
python3 test/docker_test/test_tree_tested.py
```

Develop CI
----------

After a squash merge into develop, CI checks the merged pull request head
as well as the merge commit and its parents. It reuses an earlier result
only when the Git trees match and the existing pipeline checks pass.
A missing PR, changed tree, or unavailable evidence runs the full suite.
