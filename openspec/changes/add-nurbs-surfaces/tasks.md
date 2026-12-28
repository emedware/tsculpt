# Tasks

## 1. Integration

- [ ] 1.1 Confirm prerequisites (add-surface-patches) and add a failing test in which a rational quadratic quarter circle with middle weight sqrt(0.5) is swept across a control net.
- [ ] 1.2 Evaluate homogeneous de Boor spans and tensor products from degrees, knots, positive weights and finite controls. Divide by the rational weight at each sample.
- [ ] 1.3 Share knot-span edges and refine to generation tolerances. Return contours or sampled patches without retaining analytic surfaces.
- [ ] 1.4 Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## 2. Verification

- [ ] 2.1 Test nurbs and freeform surfaces. When a rational quadratic quarter circle with middle weight sqrt(0.5) is swept across a control net, verify that sampled radii agree within tolerance and neighboring spans have identical boundary samples.
- [ ] 2.2 Test invalid or unresolved inputs. When knot order decreases or weight dimensions differ, verify that the operation can reject the offending axis or weight index.

- [ ] 2.3 Verify that when a rational patch has all weights multiplied by five, sample positions stay unchanged within numerical tolerance.

## 3. Delivery

- [ ] 3.1 Document defaults, failure behavior and a runnable example for nurbs and freeform surfaces. Update openspec/missing.md.
- [ ] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/core public and computed geometry APIs and record results.

## 4. Demo

- [ ] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../demos.md). Remove its entry once the demo and checks pass.
