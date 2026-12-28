# Tasks

## 1. Integration

- [ ] 1.1 Confirm prerequisites (add-parameter-files) and add a failing test in which a material preset changes a locked clearance and an unlocked density.
- [ ] 1.2 Represent profiles as named partial parameter documents with ordered parent references. Expand parents first, detect cycles by active path and retain per-key provenance. A lock blocks preset writes and lists skipped fields.
- [ ] 1.3 Compare resolved snapshots by stable identifier and unit. Scope optional last-used state to file and schema version. Reset removes the selected override layer to reveal defaults.
- [ ] 1.4 Expand finite named axes in declaration order. Preflight every combination, export and output name before evaluation. Isolate evaluation snapshots and report each failed variant by name.

## 2. Verification

- [ ] 2.1 Test preset composition. When a material preset changes a locked clearance and an unlocked density, verify that clearance stays fixed with a visible skip and density updates, while an independent CLI build ignores viewer history.
- [ ] 2.2 Test batch generation. When two sizes and three materials are requested for two exports, verify that twelve outputs map to twelve manifest entries in repeatable order.
- [ ] 2.3 Test preflight. When two variant names expand to one path, verify that the error identifies both combinations and no file is overwritten.

## 3. Delivery

- [ ] 3.1 Document defaults, failure behavior and a runnable example for reusable presets and batch variants. Update openspec/missing.md.
- [ ] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in viewer parameter workspace and CLI compile orchestration and record results.

## 4. Demo

- [ ] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../demos.md). Remove its entry once the demo and checks pass.
