# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-mating-fits) and add a failing test in which a sliding pin clears at both endpoints but intersects a rib halfway.
- [x] 1.2 Traverse part bounding hierarchies at sampled poses and both tolerance extremes. Refine near contact and compute signed separation and witness points.
- [x] 1.3 Distinguish intentional press zones from collisions. Report pose spacing, uncertainty and unresolved travel intervals.
- [x] 1.4 Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## 2. Verification

- [x] 2.1 Test assembly checks. When a sliding pin clears at both endpoints but intersects a rib halfway, verify that the report identifies the intermediate pose, rib and minimum measured gap.
- [x] 2.2 Test invalid or unresolved inputs. When the sampling budget runs out near contact, verify that the operation can mark that interval unresolved rather than declaring the path clear.

- [x] 2.3 Verify that when a press-fit region and an unrelated obstruction both overlap at a tolerance extreme, the report separates intentional interference from the obstruction.

- [x] 2.4 Verify pair-local interference depth and witnesses, resolved positive near-contact gaps, and per-obstacle uncertainty alongside collisions in the same or different intervals.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for assembly checks. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in the optional manufacturing library and viewer diagnostics and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
