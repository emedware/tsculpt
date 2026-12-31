# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-print-joints and add-build-orientation) and add a failing test in which a 300 mm beam is split for a 200 mm bed.
- [x] 1.2 Search candidate cut planes in build coordinates and reserve space for registration keys, fit offsets, glue channels and bed margins.
- [x] 1.3 Cap each cut, pair opposing keys and store inverse assembly transforms and individual print transforms.
- [x] 1.4 Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## 2. Verification

- [x] 2.1 Test build-volume splitting. When a 300 mm beam is split for a 200 mm bed, verify that every keyed piece fits after orientation and reconstructs the original assembly within clearance.
- [x] 2.2 Test invalid or unresolved inputs. When no allowed split clears protected regions, verify that the operation can report the obstructing constraints without emitting partial pieces.

- [x] 2.3 Verify that when registration keys push a candidate piece outside the envelope, the split is revised or rejected before export.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for build-volume splitting. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in the optional manufacturing library and viewer diagnostics and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
