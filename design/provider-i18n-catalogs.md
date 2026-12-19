# Source-owned provider i18n catalogs

`qlib/TypeScriptActionInterface/i18n` holds the source-owned native i18n
catalogs for the presentation strings (`display_name`, `short_desc`, `desc`)
exported by the TypeScript app catalogue. One directory per catalog domain
holds the generated `root.json` and the standard translation locales:

```
qlib/TypeScriptActionInterface/i18n/data-provider.<base64url(app name)>/{root,cs,de,...}.json
```

Catalog extraction follows the complete reachable option-type graph defined by Qore's presentation contract. Nested
fields and their allowed values use stable option/occurrence/type IDs; every shipped locale must have exact ID/source
parity with `root.json`. See [producer-schema-boundary.md](producer-schema-boundary.md) for the complementary rule that
keeps raw payload hashes distinct from allowed-value metadata before extraction.

Nested TypeScript type objects retain a stable technical path containing the
exact app, action, option or response location. Qore includes that path in the
type presentation identity, so two anonymous objects with the same field shape
but different semantics do not share a message ID. Human-readable labels are
not part of the identity; changing prose therefore leaves translation IDs
stable. A remaining same-path/source conflict is a hard generation error.

The catalogs are generated, not hand-written. They are extracted from the
registered app metadata by `qore-data-provider-i18n` (qore repo, `bin/`), which
calls `DataProviderPresentation::buildSourceCatalogs()` for the presentation
contributions of a given owner module.

## Ownership, not app enumeration

`DataProviderActionCatalog` is a **process-wide** registry, and a catalog domain
is keyed on the _app_, not on the module that registered it, so enumerating apps
is not a usable scoping rule: `qore-data-provider-i18n --module
TypeScriptActionInterface` extracts a catalog for every app registered in the
process, including apps and actions this repository does not own. Two concrete
cases:

- qore's `WebSocketClient` module registers the `WebSockets` app, which gets its
  own `data-provider.V2ViU29ja2V0cw` catalog directory;
- Qorus' `QorusSlackServices` module registers a `watch-messages` action against
  the **same** `Slack` app the TypeScript catalogue defines, so its strings land
  inside `data-provider.U2xhY2s/root.json`.

Extraction and validation are therefore scoped to the technical **owner** of
each registration, which `DataProviderActionCatalog` tracks per app and per
action:

- `qore-data-provider-i18n --owner TypeScriptActionInterface` extracts only the
  contributions this module registered. An action-only contributor to a shared
  app emits only its own action messages, so a foreign action against a
  TypeScript app drops out while the app's own catalog stays complete.
- `qore-data-provider-i18n --check-source-tree` infers the owner of each
  committed catalog from its location in the source tree
  (`qlib/<module>/i18n/...`), loads that module, and compares the committed
  roots against a fresh extraction for that owner. Missing, duplicate, and
  orphaned domains are all rejected, so no directory-count heuristic is needed
  and a catalog left behind by an app that was deleted from the catalogue cannot
  survive unnoticed.

Ownership attribution depends on a `DataProvider` fix (3.7): a module loaded
from inside another module's deferred app initialization used to inherit that
module's identity, so anything it registered while its own initializer ran was
attributed to the module whose app was being initialized. The TypeScript apps
are registered pending and initialized on demand, so both cases above were
misattributed to `TypeScriptActionInterface` on any host where those modules are
installed - which is how their strings were committed here. With an older
`DataProvider`, extraction and `--check-source-tree` on a developer box with a
Qore/Qorus installation both still pull in those foreign strings.

## Regenerating

**Always regenerate through `test/docker_test/update-i18n.sh`**, which runs the
extraction inside the CI base image - the same module set CI verifies against.
It requires a current `ts/dist/index.js` (`yarn build` in `ts/`) and docker or
podman. Like CI, it builds this checkout's binary `v8` module (in a temporary
directory in the container) and loads it with the checkout's `qlib`, because the
module installed in the image can predate a binary-module change that `qlib`
already uses. The container runs as the invoking user; with rootless podman,
`--userns=keep-id` maps that user to itself so that it can write the checkout.
For example:

```bash
cd ts
nvm use v24
yarn build
cd ..
test/docker_test/update-i18n.sh
```

Regeneration first writes the current roots into a same-filesystem staging
directory. `sync-i18n-translations.mjs` then copies only translations whose
recorded producer `source` still equals the generated root source. Entries for
removed message IDs or changed source text are deliberately dropped, so normal
root-locale fallback applies until they are translated again. Valid translations
and nonstandard locale files are preserved, empty standard locale files are
created for new domains, and orphaned app domains disappear because they are not
present in the generated staging tree.

The staged tree is checked with the same owner-aware, standard-locale validation
as CI before the old tree is renamed. Replacement uses a backup rename and an
exit trap, so an interrupted or failed second rename restores the previous tree
rather than leaving the checkout without catalogs.

## What CI verifies

`test/docker_test/check-i18n.sh`, run by both docker test scripts after
`dist/index.js` has been rebuilt from the branch (so a pre-built catalogue from
the base image cannot hide source drift), runs
`qore-data-provider-i18n --check-source-tree` against
`qlib/TypeScriptActionInterface/i18n`. It prepends this checkout to
`QORE_MODULE_DIR` so that an installed `TypeScriptActionInterface` cannot hide
source drift, and fails on any catalog that is stale, missing, duplicated, or
not owned by this module. It also removes ambient TypeScript fixture paths and
data-, connection-, and datasource-provider auto-load paths, as well as the
cached provider-index path, before Qore starts. This prevents developer Qorus
settings from changing the observed release catalog. The comparison is
semantic (parsed JSON), so message ordering does not matter.

The checker reports each stale or missing message on a line of its own. When
the message IDs of a large catalog change (NetSuite has about 22,000 messages
in each of its 13 files), that is hundreds of thousands of lines, more than a
CI job log holds. `check-i18n.sh` therefore writes the complete report to a
file, which the docker test scripts keep with the qualification artifacts
(`qualification/i18n-check-<job>.txt.gz`), and shows its first 20 lines
(`QORE_I18N_CHECK_MAX_LINES` changes the number) and, when it has more, the
number of lines of each kind for each catalog file. Its exit status is the
checker's.

Both container jobs also run the synchronization utility's Node unit and
integration tests and the tests of `check-i18n.sh` (with a stand-in checker).
They cover preservation, stale-entry and orphan removal, new domains, extra
locales, malformed catalogs, locale mismatches, missing inputs, the
command-line interface, rejection of an unsanitized qualification
environment, and the bounded check output.
