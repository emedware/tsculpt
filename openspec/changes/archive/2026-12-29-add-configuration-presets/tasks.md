# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-parameter-files) and add a failing test in which a material preset changes a locked clearance and an unlocked density.
- [x] 1.2 Represent profiles as named partial parameter documents with ordered parent references. Expand parents first, detect cycles by active path and retain per-key provenance. A lock blocks preset writes and lists skipped fields.
- [x] 1.3 Compare resolved snapshots by stable identifier and unit. Scope optional last-used state to file and schema version. Reset removes the selected override layer to reveal defaults.
- [x] 1.4 Expand finite named axes in declaration order. Preflight every combination, export and output name before evaluation. Isolate evaluation snapshots and report each failed variant by name. (Round-2 hardening: batch resolves opaque/unresolved/imported library descriptors from evaluated module metadata before phase 1 — failing closed for library buckets if metadata import fails — validates star exports statically or via that metadata import, excludes type-only exports, honours label aliases in single-compile and viewer preset preflight, and rejects outputs resolving to the output directory itself.)

## 2. Verification

- [x] 2.1 Test preset composition. When a material preset changes a locked clearance and an unlocked density, verify that clearance stays fixed with a visible skip and density updates, while an independent CLI build ignores viewer history.
- [x] 2.2 Test batch generation. When two sizes and three materials are requested for two exports, verify that twelve outputs map to twelve manifest entries in repeatable order.
- [x] 2.3 Test preflight. When two variant names expand to one path, verify that the error identifies both combinations and no file is overwritten.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for reusable presets and batch variants. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in viewer parameter workspace and CLI compile orchestration and record results.
- [x] 3.3 Press and skill delivery: add the `configuration-presets` entry to `press/spec-map.json`, wire the `configuration-presets` demo (`press/demos/configuration-presets.sculpt.ts`, shown with `<<< @/demos/…` and `<Demo>` on the mapped page, passing `check:demos`), update `skills/tsculpt-parametric/SKILL.md` (and `agents/openai.yaml`) for the presets/batch workflow, and verify with `npm --prefix press run check:docs` (plus `npm run check:type` and targeted tests; `npm run test:ci` remains GitHub-only).

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
