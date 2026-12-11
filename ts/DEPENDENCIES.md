# Catalogue dependencies

<!-- Copyright 2026 Qore Technologies, s.r.o. SPDX-License-Identifier: MIT -->

The catalogue uses the exact Yarn version and checksum in `packageManager` and
the package versions and integrity checksums in `yarn.lock`. Use `yarn install
--immutable` to reproduce the dependency graph. Updating `package.json` alone
does not update the installed versions.

Run `yarn npm audit --all --recursive --environment production` when preparing
a package. Assess advisory applicability as well as severity; a successful
build is not a security review. Keep the advisory report with the qualification
artifacts, since registry results change over time.

Two scoped resolutions keep older consumers on fixed dependencies:

- `@cypress/request/qs`: 6.16.0 fixes query-string denial-of-service issues.
  The request client's exact pin otherwise retains an affected version. The
  replacement stays on the same major version.
- `react-use/js-cookie`: 3.0.7 fixes cookie-attribute prototype injection.
  `react-use` uses string `get`, `set` and `remove`, which are retained in v3;
  it does not use the removed JSON convenience API. The security test resolves
  the dependency from the hook itself and covers that API and the injection.

Reassess each resolution when its consumer adopts a fixed version. Relevant
upstream advisories:

- [Query-string serialization](https://github.com/ljharb/qs/security/advisories/GHSA-q8mj-m7cp-5q26)
- [Query-string buffer detection](https://github.com/ljharb/qs/security/advisories/GHSA-4mjr-xmp4-gh2g)
- [Cookie-attribute injection](https://github.com/js-cookie/js-cookie/security/advisories/GHSA-qjx8-664m-686j)

Three upgrades address the following advisories:

- `handlebars` 4.7.10, through the global resolution. Its only consumer is
  ts-jest, so it is not in the production tree. A template can no longer reach
  the `Function` constructor through an own `constructor` property
  ([GHSA-p8wg-vrv2-v86f](https://github.com/advisories/GHSA-p8wg-vrv2-v86f)),
  a supplied AST can no longer inject code into the compiled template
  ([GHSA-8r5x-fm3f-whwj](https://github.com/advisories/GHSA-8r5x-fm3f-whwj)),
  and precompiled source escapes `</script`
  ([GHSA-xw65-4hp5-5hc7](https://github.com/advisories/GHSA-xw65-4hp5-5hc7)).
- `follow-redirects` 1.16.3, which axios's `^1.16.0` range allows, so it needs
  no resolution. A cross-origin redirect drops credentials passed as array-form
  headers ([GHSA-q3jh-wrc6-jgq8](https://github.com/advisories/GHSA-q3jh-wrc6-jgq8)),
  `sensitiveHeaders` names with regular-expression metacharacters
  ([GHSA-8r9p-f939-6h3c](https://github.com/advisories/GHSA-8r9p-f939-6h3c))
  and a `sensitiveHeaders` array from another realm
  ([GHSA-mrwp-f3q8-3g9p](https://github.com/advisories/GHSA-mrwp-f3q8-3g9p)).
- `cross-spawn` 7.1.2, which the `^7.0.x` ranges of all its consumers allow,
  so it needs no resolution. On Windows, the arguments of a batch file that
  `cmd.exe` runs can no longer break out of their quotes, and line breaks are
  refused ([GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)).
  Other platforms never run a command through `cmd.exe`. 7.1.2 also runs a
  batch file by its resolved path, which 7.1.1 broke for Gradle.

`scripts/verify-dependency-security.js` checks each of these through the
consumer's own resolution. Each check fails against the previously locked
handlebars 4.7.9, follow-redirects 1.16.0 and cross-spawn 7.0.6.

The catalogue registration and dependency regression tests run without service
credentials or network access. Live integration tests require their respective
service accounts and are separate qualification work.

The Webflow SDK minimum is 3.3.4. That official npm release includes its MIT
license and copyright notice; the previously locked 3.2.1 archive omitted them.
The corresponding [upstream source revision and license](https://github.com/webflow/js-webflow-api/blob/a870bfe3a5b547e338e89490197757eff50b16bb/LICENSE)
provide a matching provenance record. Preserve the bundled `LICENSE` when
redistributing the dependency. This SDK license does not establish permission
to redistribute other services' OpenAPI schemas.
