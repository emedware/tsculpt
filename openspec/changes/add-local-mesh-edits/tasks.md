# Tasks

## 1. Integration

- [ ] 1.1 Confirm prerequisites (add-persistent-selection and add-surface-sewing) and add a failing test in which one pocket changes on a plate with remote repeated features.
- [ ] 1.2 Track dirty face sets from feature dependencies and expand through affected adjacency until the boundary is unchanged.
- [ ] 1.3 Replace patches against locked boundary samples. Report fallback scope when dependencies cannot prove locality.
- [ ] 1.4 Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## 2. Verification

- [ ] 2.1 Test local mesh modification. When one pocket changes on a plate with remote repeated features, verify that untouched vertices and handles survive and the local result matches full regeneration.
- [ ] 2.2 Test invalid or unresolved inputs. When an edit crosses the original dirty boundary, verify that the operation can expand the region or explicitly fall back to a validated rebuild.

- [ ] 2.3 Verify that when the number of remote faces doubles, a local edit touches the same dirty region and preserves remote selections.

## 3. Delivery

- [ ] 3.1 Document defaults, failure behavior and a runnable example for local mesh modification. Update openspec/missing.md.
- [ ] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/core public and computed geometry APIs and record results.

## 4. Demo

- [ ] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../demos.md). Remove its entry once the demo and checks pass.
