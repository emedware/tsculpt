# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-local-coordinate-frames) and add a failing test in which a named rim is resampled at twice the resolution.
- [x] 1.2 Attach source names and operation lineage to selection handles. Propagate correspondence through placement, triangulation and edits.
- [x] 1.3 Resolve candidates by lineage and topology, with position used only to disambiguate within a stated tolerance.
- [x] 1.4 Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## 2. Verification

- [x] 2.1 Test persistent face, edge and vertex selection. When a named rim is resampled at twice the resolution, verify that the selector returns the same geometric loop with its new edges.
- [x] 2.2 Test invalid or unresolved inputs. When a face splits into two indistinguishable descendants, verify that the operation can report ambiguity and both candidates instead of silently choosing one.

- [x] 2.3 Verify that when a named vertex disappears after trimming, the selector reports a lost reference without redirecting it.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for persistent face, edge and vertex selection. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/core public and computed geometry APIs and record results. `src/core/persistent-selection.test.ts` covers concrete/eager and computed facades (`mesh.select`/`mesh.resolveSelection`, `selectNamed`, `resolveSelection`), named rim resampling, face-split ambiguity, trimmed lost vertex, placement/subdivide lineage, tolerance-only disambiguation and invalid inputs; paired benchmark fixtures `persistent-selection-direct`/`persistent-selection-public` cross-compare the parameter edit against direct equal-sampling construction; `src/integration/feature-demos.integration.test.ts` compiles `example/features/selection.sculpt.ts` at defaults and boundary values; press check:demos/check:docs pass. CHECKS: `npm run check:type` exit 0; targeted vitest 8 files / 232 tests exit 0; `npm run test:smoke` exit 0 (unit 1279, integration 146, e2e 2, rust 94); persistent-selection benchmark fixtures exit 0; feature-demos selection exit 0; press check:demos selection exit 0; press check:docs exit 0; biome check changed files exit 0.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
