# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-surface-patches) and add a failing test in which a rational quadratic quarter circle with middle weight sqrt(0.5) is swept across a control net.
- [x] 1.2 Evaluate homogeneous de Boor spans and tensor products from degrees, knots, positive weights and finite controls. Divide by the rational weight at each sample.
- [x] 1.3 Share knot-span edges and refine to generation tolerances. Return contours or sampled patches without retaining analytic surfaces.
- [x] 1.4 Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## 2. Verification

- [x] 2.1 Test nurbs and freeform surfaces. When a rational quadratic quarter circle with middle weight sqrt(0.5) is swept across a control net, verify that sampled radii agree within tolerance and neighboring spans have identical boundary samples.
- [x] 2.2 Test invalid or unresolved inputs. When knot order decreases or weight dimensions differ, verify that the operation can reject the offending axis or weight index.

- [x] 2.3 Verify that when a rational patch has all weights multiplied by five, sample positions stay unchanged within numerical tolerance.

- [x] 2.4 Verify same-span facet angles on twisted patches and minimum-edge precedence over distance and angle refinement, preserving explicit counts and maximum-edge bounds.

- [x] 2.5 Check emitted diagonal bounds with either axis explicit just below `maxEdgeLength`, and avoid runaway refinement at an unattainable equal limit.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for nurbs and freeform surfaces. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/core public and computed geometry APIs and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
