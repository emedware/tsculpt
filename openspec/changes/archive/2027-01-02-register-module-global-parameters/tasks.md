# Tasks

## 1. Registration and metadata

- [x] 1.1 Add typed module-global registration and readonly readers with immutable default snapshots and typed partial overrides; verify unit/type fixtures cover defaults, zero/false, nested fields and invalid overrides.
- [x] 1.2 Extend bucket reflection in src/vite/paramMetadata.ts and runtime discovery in src/meta.ts for registration calls, aliases, named default types and packaged descriptors; verify metadata tests preserve Decimal/Integer bounds, choices, units and JSDoc without executing geometry.
- [x] 1.3 Build entry-local manifests with canonical-origin deduplication, collision diagnostics and reload replacement; verify source/package, cached-import, side-effect-import and two-entry isolation fixtures.
- [x] 1.4 Document the registration API and package metadata emission in press/docs/parameter-workspace.md, add the module-global-parameters capability mapping and update the zh-Hans counterpart or pending marker; verify documented fixture metadata and run npm --prefix press run check:docs.

## 2. Structured host state and evaluation

- [x] 2.1 Replace flat library keys in core workspace, client preview/controller/components and worker dispatch with structured module/path addresses and separate model/global state; verify workspace and client tests cover identical captions across modules, resets and unchanged model argument reconstruction.
- [x] 2.2 Install global context in viewer/CLI evaluation through deferred mesh resolution and calibration callbacks, preserving nested/independent root ownership; verify native async and forced fallback integration tests cover suspended roots, errors, cleanup and partial values.
- [x] 2.3 Track module global reads in dependency caches and static relevance, including conditional and packaged operations; verify changed-field invalidation, retained unrelated nodes and actionable diagnostics for unresolved dynamic access.
- [x] 2.4 Update press/docs/parameter-workspace.md and press/docs/control-parameters.md for scoped reads and relevance, including translations or pending markers; verify documented examples and run npm --prefix press run check:docs.

## 3. Documents, presets and batches

- [x] 3.1 Implement version-2 model/globals documents and shared leaf validation/layering; remove generation/libraries document buckets and encoded keys; verify file and CLI tests cover round trips, partial overrides, duplicate/unsafe/unknown paths and atomic rejection of version 1 and legacy keys.
- [x] 3.2 Move presets, locks, resets, matrix axes, provenance and batch manifests to structured global addresses; verify unit/CLI batch tests cover locked leaves, same field names in different modules, deterministic variants and preflight before writes.
- [x] 3.3 Update project configuration examples, saved fixtures and e2e parameter file/control workflows; verify targeted browser specs round-trip globals without injecting them into model inputs.
- [x] 3.4 Update press/docs/parameter-files.md and configuration/preset guidance plus translated counterparts or pending markers; verify documented CLI commands and run npm --prefix press run check:docs.

## 4. Generation and manufacturing adoption

- [x] 4.1 Register tsculpt/generation with the existing default values and public generation reader, remove the arbitrary-key GenerationParameters carrier and duplicate handwritten metadata; verify globals/type tests and existing sampling behavior under direct, preview and export evaluation.
- [x] 4.2 Register manufacturing fields with identifier paths and JSDoc captions; adapt printing selection/context and operation consumers, retaining calibration-record ownership and explicit local options; verify manufacturing and shared-printing integration tests including explicit zero allowance and compensation applied once.
- [x] 4.3 Remove libraryParameterDescriptor/createScopedParameterReader plumbing and obsolete public descriptor exports after migrating consumers; verify public/package type checks and source audit find no operational lib-prefixed key branches or descriptor conventions.
- [x] 4.4 Update manufacturing/control documentation and public API guidance, with translated counterparts or pending markers; verify relevant examples and run npm --prefix press run check:docs. Record in the handoff that pending modules/generation-profiles must consume this registration/state contract.

## 5. Finish shipped model migration

- [x] 5.1 Rewrite calibrationBlock to identifier width with JSDoc Part width/default 20/Decimal bounds 10..40 and registered manufacturing reads; verify direct-call, discovered-schema and viewer/CLI geometry tests with model-only arguments.
- [x] 5.2 Migrate remaining examples, Press demos, init templates and saved model values from caption keys to identifiers and shared buckets; verify a repository audit has no legacy authoring declarations or encoded library argument keys except intentional rejection fixtures, then run npm run check:type and relevant example/integration tests.
- [x] 5.3 Update affected Press parameter/manufacturing pages and demos, capability-map associations and zh-Hans pages or pending markers; verify npm --prefix press run check:demos and npm --prefix press run check:docs, including defaults and declared limits for changed demos.
- [x] 5.4 Update affected skills/*/SKILL.md parameter, manufacturing, validation and export guidance and agents/openai.yaml if discovery wording changes; verify examples against the implemented API and run npm run test:skills. Record any unaffected guides with a reason in the implementation handoff.

## 6. Integration verification

- [x] 6.1 Add a packaged third-party provider fixture and verify viewer/CLI schema and resolved-value parity without sculpt re-exports, including a named typed-default declaration and no model-global argument mixing; run relevant packaged CLI tests.
- [x] 6.2 Run targeted tests for each changed area and npm run test:smoke during implementation and after review fixes; record results and resolve failures. Leave the full CI tier to GitHub Actions.
- [x] 6.3 Validate completed specs with openspec validate register-module-global-parameters --strict, run npm --prefix press run check:docs and inspect the final migration audit; verify all four requested corrections and absence of compatibility branches in the delivered change.

## 7. Review fixes

- [x] 7.1 Reflect named defaults types and their field metadata; verify named alias/interface discovery regressions.
- [x] 7.2 Validate plain CLI overrides and layer structured project defaults separately from model inputs; verify resolver and CLI regression tests.
- [x] 7.3 Provide reader-bound typed partial override scopes; verify compile-time rejection fixtures, runtime scopes and updated API guidance.
- [x] 7.4 Run targeted tests, type checks, documentation checks and npm run test:smoke after the review fixes.

Review verification: named/imported type discovery and CLI regressions pass; compile-time negative override cases are checked by `npm run check:type`. `npm run test:smoke` passed all unit, integration, browser and Rust tiers. `npm run test:skills`, Press documentation checks and strict OpenSpec validation passed.
