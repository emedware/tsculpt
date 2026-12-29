# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (extend-solid-loft-correspondence and add-surface-patches) and add a failing test in which one inlet branches to two hollow outlets.
- [x] 1.2 Accept explicit split, merge, hole-start and hole-stop events keyed by loop IDs between stations. Build trimmed junction patches with shared seams.
- [x] 1.3 Reverse inner strips and verify closed links around each junction, component connectivity and passage continuity.
- [x] 1.4 Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## 2. Verification

- [x] 2.1 Test loft with topology changes. When one inlet branches to two hollow outlets, verify that both paths remain connected, wall boundaries close and the solid is manifold.
- [x] 2.2 Test invalid or unresolved inputs. When a branch has no assigned parent, verify that the operation can report the event and unmatched loop before meshing.

- [x] 2.3 Verify that when a hole terminates inside a loft then another starts later, each termination is sealed without a spurious connecting tunnel.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for loft with topology changes. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/core public and computed geometry APIs and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
