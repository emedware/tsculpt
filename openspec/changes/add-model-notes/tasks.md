# Tasks

## 1. Public API and evaluation

- [ ] 1.1 Export the `note` tag and collect normalized Markdown during module initialization and model evaluation. Run targeted unit tests for interpolation, indentation, ownership, deferred execution, and calls outside a collection scope.
- [ ] 1.2 Preserve and replay notes for reused computations, with invalidation tied to the cached result. Run targeted computation tests for partial cache hits, shared dependencies, parameter edits, and failure.
- [ ] 1.3 Document the tag and helper usage in the affected modeling skill. Review manufacturing and validation guidance for applicable updates, and verify any changed examples and discovery wording against the public API.

## 2. Viewer integration

- [ ] 2.1 Preserve global notes in module workspace metadata and carry model notes through successful and failed worker responses. Run targeted preview tests for cached results, source reload, and stale responses.
- [ ] 2.2 Render a single Notes accordion with safe Markdown in the sidebar. Add a browser test for global and model notes, deduplication, entry switching, and a failed example whose Status still reports the error.
- [ ] 2.3 Add expected-behavior notes to representative examples and verify a deliberately failing example and a successful example in the viewer.
- [ ] 2.4 Map `model-notes` in `press/spec-map.json`, document authoring and expected behavior in Press, and update the zh-Hans counterpart or mark translation pending. Verify with `npm --prefix press run check:docs`. If a runnable Press demo changes, verify it with `npm --prefix press run check:demos`.

## 3. Integration verification

- [ ] 3.1 Run `npm run test:smoke` during implementation and review fixes, alongside targeted tests for affected areas.
