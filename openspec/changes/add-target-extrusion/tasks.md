# Tasks

## 1. Integration

- [ ] 1.1 Confirm prerequisites (add-persistent-selection) and add a failing test in which a profile ends 2 mm short of an inclined plate that moves.
- [ ] 1.2 Intersect directed profile samples with a selected face or the nearest positive hit using a spatial index. Refine at target triangle boundaries.
- [ ] 1.3 Apply signed distance along the extrusion direction and clip the cap to target facets. Validate full footprint coverage.
- [ ] 1.4 Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## 2. Verification

- [ ] 2.1 Test extrude to face / until intersection. When a profile ends 2 mm short of an inclined plate that moves, verify that all cap samples retain the 2 mm axial setback after recomputation.
- [ ] 2.2 Test invalid or unresolved inputs. When a ray misses or multiple distinct surfaces tie, verify that the operation can report the affected region and competing targets.

- [ ] 2.3 Verify that when two plates intersect the extrusion path, nearest-hit mode stops at the nearer plate while explicit targeting can select the farther one.

## 3. Delivery

- [ ] 3.1 Document defaults, failure behavior and a runnable example for extrude to face / until intersection. Update openspec/missing.md.
- [ ] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/core public and computed geometry APIs and record results.

## 4. Demo

- [ ] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../demos.md). Remove its entry once the demo and checks pass.
