# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-assembly-checks and add-print-joints) and add a failing test in which a captive hinge opens through 90 degrees.
- [x] 1.2 Keep independent body IDs and specify rotational or linear travel limits. Sweep the clearance envelope over the full interval.
- [x] 1.3 Evaluate the build plane with first-layer expansion and test removal corridors for sacrificial material.
- [x] 1.4 Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## 2. Verification

- [x] 2.1 Test print-in-place mechanisms. When a captive hinge opens through 90 degrees, verify that the pin remains captive, the leaves remain separate and gap results cover the full arc.
- [x] 2.2 Test invalid or unresolved inputs. When a support cannot leave the joint, verify that the operation can flag its location and the blocked removal path.

- [x] 2.3 Verify that when a sliding joint loses its first-layer gap after compensation, the affected build layers and potential fusion are flagged.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for print-in-place mechanisms. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in the optional manufacturing library and viewer diagnostics and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
