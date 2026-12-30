# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-print-feature-analysis) and add a failing test in which a plate with horizontal holes is compared in two orientations.
- [x] 1.2 Transform each candidate into print coordinates and compare successive layer footprints. Classify bridges by supported endpoints and islands by missing preceding contact.
- [x] 1.3 Rank by explicit weights and show raw contact, bridge spans, unsupported area and affected mating faces. Keep optional hole changes and detachable support bodies separate.
- [x] 1.4 Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## 2. Verification

- [x] 2.1 Test orientation and supports. When a plate with horizontal holes is compared in two orientations, verify that each orientation reports contact and unsupported spans and the source geometry stays unchanged.
- [x] 2.2 Test invalid or unresolved inputs. When a requested support would block a protected fit surface, verify that the operation can flag the conflict before adding geometry.

- [x] 2.3 Verify that when a bridge has two supported ends while an island has none, the report distinguishes the bridge span from the unsupported island.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for orientation and supports. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in the optional manufacturing library and viewer diagnostics and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
