# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-mating-fits and add-guided-sweep) and add a failing test in which a two-start thread has pitch 1.5 mm.
- [x] 1.2 Construct paired helical sections with lead equal to pitch times start count. Phase starts evenly and reverse angular advance for left-handed threads.
- [x] 1.3 Offset flanks along their normals, trim runouts and lead-ins, and sample paired sections at matching angles.
- [x] 1.4 Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## 2. Verification

- [x] 2.1 Test threads. When a two-start thread has pitch 1.5 mm, verify that one turn advances 3 mm and matching members retain their requested flank gap.
- [x] 2.2 Test invalid or unresolved inputs. When the chosen clearance erases the crest, verify that the operation can report the conflicting profile dimensions and reject the pair.

- [x] 2.3 Verify that when a left-handed pair is generated with a lead-in, rotation advances in the opposite direction and flank clearance is retained past the lead-in.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for threads. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in the optional manufacturing library and viewer diagnostics and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
