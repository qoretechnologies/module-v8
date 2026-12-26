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

Two production dependencies changed after the 2026-10-05 qualification:

- `nodemailer` 10.6.1 builds the MIME message of Outlook's send action
  (`src/apps/outlook/helpers/build-alternative-message.ts`). Only its
  `MailComposer` is used, never an SMTP transport, with `disableFileAccess` and
  `disableUrlAccess` set; attachments are passed as bytes and recipients with
  line breaks are refused. As of 2026-12-18, every published nodemailer
  advisory is fixed in 10.1.4 or earlier. It is licensed under MIT No
  Attribution (MIT-0); its bundled punycode copy keeps its own MIT grant.
  `@types/nodemailer` is a development-only type package.
- `@qoretechnologies/ts-toolkit` 0.5.86 is released to npm by the toolkit's
  CI from a reviewed merge (pull request 125, commit `27a6ee4d`). Our own
  packages are exempt from Yarn's minimum-age gate (`npmPreapprovedPackages`
  in `.yarnrc.yml`), so each toolkit update must be traced to its release run
  before its archive is vendored; npm's registry signature covers the tarball,
  and Yarn's checksum covers the cache archive made from it.

The 2026-12-18 update ([module-v8 issue 389](https://github.com/qoretechnologies/module-v8/issues/389))
clears the advisories that `yarn npm audit --environment production` reported:

- `google-ads-api` 26.1.0 (Google Ads API v26) replaces 24.1.0. It brings
  `stream-json` 3.9.0, whose filters bound nesting
  ([GHSA-528h-pc64-c93x](https://github.com/advisories/GHSA-528h-pc64-c93x)) and
  whose assembler keeps `__proto__` keys as own properties
  ([GHSA-mjw6-4jj6-33hc](https://github.com/advisories/GHSA-mjw6-4jj6-33hc)), so
  the 1.9.1 backport patch is retired. The SDK is an ES module and needs Node
  22.12 or later, which loads it with `require()` from the catalogue's CommonJS
  code. Jest can do the same only on Node 24.9 and later, so the Jest
  configuration compiles it, `stream-json` and `stream-chain` to CommonJS where
  Jest cannot load them as ES modules: the package tests also pass on Node 22.
  `GOOGLE_ADS_API_VERSION` moves to `v26` with it.
  Since [module-v8 issue 415](https://github.com/qoretechnologies/module-v8/issues/415)
  the Google Ads app sends its requests itself and no code of the catalogue uses
  the SDK; the package and its vendored archives are still to be removed.
- Yarn injects `node-gyp` for packages that build native code; 13.2.0 brings
  `tar` 8.1.9 (18 advisories against 7.5.22) and drops `make-fetch-happen`, so
  `http-cache-semantics` and its patch are gone. Package builds run Yarn with
  scripts disabled, and the Debian build prunes node-gyp from the runtime.
- In-range updates: `ws` 8.23.3, `pbkdf2` 3.1.7, `ip-address`, `semver` 7.8.6,
  `fast-copy` 3.1.0.
- Resolutions: `@cypress/request/qs` 6.17.2
  ([GHSA-6pq8-jhm2-2vcw](https://github.com/advisories/GHSA-6pq8-jhm2-2vcw)),
  `katex` ^0.18.2 for Notion's Markdown conversion
  ([GHSA-238p-pmpm-9mq7](https://github.com/advisories/GHSA-238p-pmpm-9mq7)),
  `rimraf` ^6.1.5 for `gaxios` and `google-gax` (glob 13 and minimatch 11 in
  place of the vulnerable glob 10 and minimatch 9), and `rewire` ^9.0.1 for
  `@getbrevo/brevo`, which lists it as a runtime dependency and brought ESLint 8
  (and glob 7) with it.
- `node-html-parser`, which nothing imports, is removed with `css-select` 5 and
  `css-what` 6.

The only remaining production match is `elliptic` 6.6.1
([GHSA-848j-6mx2-7j84](https://github.com/advisories/GHSA-848j-6mx2-7j84)),
which has no fixed release and keeps its reviewed patch.
`scripts/verify-dependency-security.js` checks qs, stream-json and KaTeX through
their consumers' resolutions; the qs and KaTeX checks fail against the
previously locked 6.16.0 and 0.16.27.

The catalogue registration and dependency regression tests run without service
credentials or network access. Live integration tests require their respective
service accounts and are separate qualification work.

The Webflow SDK minimum is 3.3.4. That official npm release includes its MIT
license and copyright notice; the previously locked 3.2.1 archive omitted them.
The corresponding [upstream source revision and license](https://github.com/webflow/js-webflow-api/blob/a870bfe3a5b547e338e89490197757eff50b16bb/LICENSE)
provide a matching provenance record. Preserve the bundled `LICENSE` when
redistributing the dependency. This SDK license does not establish permission
to redistribute other services' OpenAPI schemas.
