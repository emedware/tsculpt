# Tasks

## 1. Integration

- [ ] 1.1 Confirm prerequisites (add-manufacturing-profiles) and add a failing test in which a closed fixture includes a 0.6 mm wall and a 1 mm limit.
- [ ] 1.2 Use opposing surface distances and sampled cross sections to measure walls, pins, slots, raised and recessed marks in build coordinates.
- [ ] 1.3 Compare measurements to per-feature profile minima. Attach location, measured value, threshold and sampling uncertainty to every finding.
- [ ] 1.4 Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## 2. Verification

- [ ] 2.1 Test wall and feature analysis. When a closed fixture includes a 0.6 mm wall and a 1 mm limit, verify that the report highlights the wall and its deficit independently of mesh validity.
- [ ] 2.2 Test invalid or unresolved inputs. When the resolution cannot distinguish a narrow slot, verify that the operation can return an unresolved measurement with the required refinement.

- [ ] 2.3 Verify that when engraving and a narrow slot lie below different process limits, separate findings identify both features and their applicable thresholds.

## 3. Delivery

- [ ] 3.1 Document defaults, failure behavior and a runnable example for wall and feature analysis. Update openspec/missing.md.
- [ ] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in the optional manufacturing library and viewer diagnostics and record results.

## 4. Demo

- [ ] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../demos.md). Remove its entry once the demo and checks pass.
