# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-surface-sewing) and add a failing test in which four noncoplanar curves bound a transition with one smooth neighbor.
- [x] 1.2 Use ruled interpolation for paired chains and transfinite interpolation for boundary networks. Constrain the first interior samples using neighboring tangent data.
- [x] 1.3 Lock shared samples during refinement and check boundary position and tangent angle against caller tolerances.
- [x] 1.4 Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## 2. Verification

- [x] 2.1 Test generic surface patches. When four noncoplanar curves bound a transition with one smooth neighbor, verify that all four boundaries match and sampled tangent error is within the requested angle.
- [x] 2.2 Test invalid or unresolved inputs. When two curves disagree at a common corner beyond tolerance, verify that the operation can report the corner and gap without stretching either boundary.

- [x] 2.3 Verify that when two opposing curves have unequal sample counts, the ruled patch preserves both boundaries without cracks.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for generic surface patches. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/core public and computed geometry APIs and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
