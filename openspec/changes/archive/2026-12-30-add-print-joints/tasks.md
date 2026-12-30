# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-assembly-checks) and add a failing test in which a dovetail is lengthened with a fixed stop allowance.
- [x] 1.2 Generate both members from a keyed cross-section and common insertion frame. Parameterize engagement, lead-in, stop and root relief.
- [x] 1.3 Apply calibrated offsets only to the mating surfaces and verify the approach path against surrounding parts.
- [x] 1.4 Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## 2. Verification

- [x] 2.1 Test assembly joints. When a dovetail is lengthened with a fixed stop allowance, verify that both members update together and retain the specified stop gap.
- [x] 2.2 Test invalid or unresolved inputs. When a socket blocks insertion, verify that the operation can locate the obstruction and flag the joint as inaccessible.

- [x] 2.3 Verify that when a snap arm has a specified entry chamfer and root radius, both dimensions survive joint generation and the stop limits travel.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for assembly joints. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in the optional manufacturing library and viewer diagnostics and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
