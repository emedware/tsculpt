# Tasks

## 1. Source metadata

- [ ] 1.1 Extend the sculpt metadata transform to extract leading file descriptions and resolve JSDoc for displayed exports. Run targeted transform tests for import boundaries, multiple blocks, import-free models, default and named declarations, aliases, constants, Markdown formatting, and parameterless files.
- [ ] 1.2 Pass documentation through workspace metadata and select it in the viewer. Update the browser fixture and model-notes browser tests to verify entry switches, a documented failure, deduplication, and comment-only hot reload. Verify documentation survives the Press demo transform.

## 2. Migration and runtime cleanup

- [ ] 2.1 Convert existing runtime notes in examples and Press demos to JSDoc, including the warning and failure examples. Verify warning triggers remain documented for the corresponding export. Rebuild Press demos and run `npm --prefix press run check:demos`, accounting for the diagnostics demo's intentional hard-maximum failure.
- [ ] 2.2 Remove the runtime tag, note-only capture and replay in computations, and note fields on render success and failure. Update superseded tests and run targeted diagnostics, computation-cache, and preview tests.
- [ ] 2.3 Update the mapped Press model-notes documentation, including its zh-Hans counterpart or translation-pending marker, and affected authoring skills. Verify the documented examples match the JSDoc rules and run `npm --prefix press run check:docs` against the rebuilt demo manifest.

## 3. Integration verification

- [ ] 3.1 Run `npm run test:smoke` during implementation and review fixes, alongside targeted tests for affected areas.
