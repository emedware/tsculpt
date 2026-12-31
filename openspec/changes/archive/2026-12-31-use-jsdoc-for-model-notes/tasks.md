# Tasks

## 1. Source metadata

- [x] 1.1 Extend the sculpt metadata transform to extract leading file descriptions and resolve JSDoc for displayed exports. Run targeted transform tests for import boundaries, multiple blocks, import-free models, default and named declarations, aliases, constants, Markdown formatting, and parameterless files.
- [x] 1.2 Pass documentation through workspace metadata and select it in the viewer. Update the browser fixture and model-notes browser tests to verify entry switches, a documented failure, deduplication, and comment-only hot reload. Verify documentation survives the Press demo transform.

## 2. Migration and runtime cleanup

- [x] 2.1 Convert existing runtime notes in examples and Press demos to JSDoc, including the warning and failure examples. Verify warning triggers remain documented for the corresponding export. Rebuild Press demos and run `npm --prefix press run check:demos`, accounting for the diagnostics demo's intentional hard-maximum failure.
- [x] 2.2 Remove the runtime tag, note-only capture and replay in computations, and note fields on render success and failure. Update superseded tests and run targeted diagnostics, computation-cache, and preview tests.
- [x] 2.3 Update the mapped Press model-notes documentation, including its zh-Hans counterpart or translation-pending marker, and affected authoring skills. Verify the documented examples match the JSDoc rules and run `npm --prefix press run check:docs` against the rebuilt demo manifest.

## 3. Dynamic diagnostics and export

- [x] 3.1 Implement the direct `info`, `warn`, and `error` tags and conditional `assert(condition)` methods. Migrate examples, Press demos, fixtures, and remaining callers. Run targeted tests for interpolation, severity, truthiness, async evaluation, and automatic diagnostics.
- [x] 3.2 Gate viewer export on error findings from the actual output evaluation. Verify browser export for warnings, recoverable preview errors, reused geometry, and failures introduced by preset or final-grain rendering.
- [x] 3.3 Add and validate CLI verbosity for geometry-producing commands. Verify the default and explicit thresholds, error exit and output preservation, and omission of JSDoc notes at every level. Update the CLI tests that currently expect informational stderr to request info verbosity.
- [x] 3.4 Update mapped model-diagnostics and CLI guidance in Press, including zh-Hans or its translation marker, and affected authoring and export skills. Verify the documented API and CLI examples and rerun `npm --prefix press run check:docs` against the migrated demos.

## 4. Integration verification

- [x] 4.1 Run `npm run test:smoke` during implementation and review fixes, alongside targeted tests for affected areas.
