# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-planar-face-with-holes) and add a failing test in which a six-panel cube has a subdivided lid edge.
- [x] 1.2 Index open half-edges spatially and match opposite chains only within caller tolerance. Split longer edges at matched samples and reuse one ordered seam.
- [x] 1.3 Require explicit pairing for ambiguous seams. Validate orientation and edge incidence without CSG.
- [x] 1.4 Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## 2. Verification

- [x] 2.1 Test generic surface stitching and sewing. When a six-panel cube has a subdivided lid edge, verify that the closed result has volume equal to the cube and zero unmatched edges without Boolean calls.
- [x] 2.2 Test invalid or unresolved inputs. When three panels claim one seam, verify that the operation can return the competing edge IDs and leave the panels intact.

- [x] 2.3 Verify that when two shells lie within sewing tolerance but their facing seams are marked as separate, the requested gap and independent components survive.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for generic surface stitching and sewing. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/core public and computed geometry APIs and record results. `src/core/surface-sewing.test.ts` covers concrete/eager, computed facade with computed tolerance, mesh method, ambiguous/invalid inputs, gaps/overlaps and marked-separate shells; `src/integration/surface-sewing.integration.test.ts` exercises computed `planarFace` + `sewSurfaces` (and `sewSurfacesBase`/`mesh.sew`) against real backends with measured Boolean-call deltas of 0; paired benchmark fixtures `surface-sewing-direct`/`surface-sewing-public` cross-compare the parameter edit against direct equal-sampling construction. `npm run check:type`, `npm run test:smoke`, targeted unit/integration/benchmark/demo tests passed.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
