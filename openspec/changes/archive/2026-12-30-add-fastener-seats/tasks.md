# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-assembly-checks and add-hole-features) and add a failing test in which an insert depth changes in a boss.
- [x] 1.2 Define editable axial hardware envelopes, pocket depths, pilot dimensions and insertion directions. Build recesses through the hole and pattern APIs where applicable.
- [x] 1.3 Subtract tool and hardware envelopes virtually for clearance checks and sample remaining wall around seats.
- [x] 1.4 Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## 2. Verification

- [x] 2.1 Test fasteners. When an insert depth changes in a boss, verify that the seat and pilot update and measured floor thickness is reported.
- [x] 2.2 Test invalid or unresolved inputs. When the driver intersects a neighboring wall, verify that the operation can identify the blocked tool path and seat.

- [x] 2.3 Verify that when a captive nut has a lateral entry slot, the tool path and residual pocket walls are checked in the chosen orientation.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for fasteners. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in the optional manufacturing library and viewer diagnostics and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
