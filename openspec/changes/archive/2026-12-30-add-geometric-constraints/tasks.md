# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-persistent-selection and add-parameter-buckets) and add a failing test in which a constrained shaft changes diameter inside a concentric sleeve.
- [x] 1.2 Represent named constraints as residuals in consistent units. Solve connected groups independently with deterministic seeds and explicit linear and angular tolerances.
- [x] 1.3 Use rank and residual checks to distinguish free degrees of freedom from incompatible constraints. Commit only converged solutions.
- [x] 1.4 Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## 2. Verification

- [x] 2.1 Test geometric constraints. When a constrained shaft changes diameter inside a concentric sleeve, verify that the center and prescribed gap remain within tolerance and tangent contacts persist.
- [x] 2.2 Test invalid or unresolved inputs. When two dimensions force incompatible lengths, verify that the operation can report the conflicting constraints and keep the last valid solution.

- [x] 2.3 Verify that when a constrained planar point is free along one line, one remaining degree of freedom is reported.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for geometric constraints. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/core public and computed geometry APIs and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
