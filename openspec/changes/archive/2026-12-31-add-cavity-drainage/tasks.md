# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-shell-hollow and add-hole-features) and add a failing test in which a hollow body contains two isolated chambers.
- [x] 1.2 Classify connected voids and trace paths to the exterior in build orientation. Locate low drain and high vent candidates for each pocket.
- [x] 1.3 Check forbidden surfaces and remaining material around cuts, then recompute connected paths and residual pockets.
- [x] 1.4 Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## 2. Verification

- [x] 2.1 Test hollow-part drainage. When a hollow body contains two isolated chambers, verify that each chamber gets its own verified drain and vent path or a localized warning.
- [x] 2.2 Test invalid or unresolved inputs. When all candidate sites violate wall limits, verify that the operation can retain the source and report the trapped chamber.

- [x] 2.3 Verify that when the build orientation reverses, drain and vent accessibility is recomputed for the new low and high points.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for hollow-part drainage. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in the optional manufacturing library and viewer diagnostics and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
