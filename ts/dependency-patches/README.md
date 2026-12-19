# Catalogue dependency security patches

Copyright 2026 Qore Technologies, s.r.o. — MIT

Yarn applies these patches during installation in development, CI and Debian
builds. Both original and patched archives are pinned in the offline vendor
manifest. Package version strings remain unchanged; version-only advisory
scanners therefore still report the patched dependencies.

* `elliptic` 6.6.1: preserve the original DRBG output bit width when truncating
  a generated nonce for a curve whose order is not byte-aligned. A leading
  zero byte must not change that width. This addresses the nonce truncation
  described by [CVE-2025-14505](https://github.com/advisories/GHSA-848j-6mx2-7j84).
  Explicit caller-provided `k` retains its integer semantics. The regression
  checks a P-521/SHA-512 signature against an independent RFC 6979 calculation
  and verifies it with Node/OpenSSL. Remove the patch when upstream ships the
  equivalent correction or the Webflow dependency no longer includes elliptic.

* `braces` 3.0.3: bound parser nesting and each recursive AST walker to 128
  levels, including direct AST inputs, for
  [CVE-2026-93687](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm).
  Ordinary expansion and escaped/literal syntax retain their existing behavior.
  It was found in the fresh npm audit with no upstream patched release listed;
  replace this patch when one is available.

`scripts/verify-dependency-security.js` exercises the patched libraries through
SDK resolution paths, UUID output-buffer checks after upgrading to 11.1.1,
and the CommonJS APIs used by the consumers. It runs in Jest and against the
isolated production dependency tree. Both patch regressions fail against the
original archives.

The `stream-json` 1.9.1 backport of
[CVE-2026-71429](https://github.com/advisories/GHSA-528h-pc64-c93x) was retired
with Google Ads 26.1.0, which uses stream-json 3.9.0: its upstream filters bound
nesting at 1024 levels, and its assembler keeps `__proto__` keys as own
properties ([GHSA-mjw6-4jj6-33hc](https://github.com/advisories/GHSA-mjw6-4jj6-33hc)).
The script checks both through the SDK's own copy.
The `http-cache-semantics` 4.2.0 patch
([CVE-2026-93748](https://github.com/advisories/GHSA-ch52-4w7c-c8xp)) was
retired with node-gyp 13.2.0, which no longer depends on make-fetch-happen:
nothing in the catalogue's dependency tree uses http-cache-semantics.

Future updates must refresh `yarn.lock`, the offline archive and the vendor,
notice and copyright manifests together. Re-run dependency advisories and
compatibility tests, review changed licenses, and rebuild the Debian/Ubuntu
packages. Bundled JavaScript is maintained by this package; system library
updates do not replace it. Do not resolve new versions or fetch packages during
the Debian build.
