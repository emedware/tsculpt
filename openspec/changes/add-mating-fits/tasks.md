# Tasks

## 1. Integration

- [ ] 1.1 Confirm prerequisites (add-manufacturing-profiles, add-hole-features and extend-solid-loft-correspondence) and add a failing test in which a fixed 10 mm pin uses +0.15 mm clearance then −0.05 mm.
- [ ] 1.2 Expose matingPair(profile, options) and a single cutter helper through the optional library. Offset corresponding boundaries in a common frame using adjacent edge normals, preserving unaffected surfaces. Define axial play independently at the seated stop.
- [ ] 1.3 For a positive gap g and female share f in [0,1], expand the socket by f*g and contract the male by (1-f)*g. Use f=1 by default. Check offsets for lost loops, self-intersections and collapsed keys. Measure tapered profiles at the declared seating plane.
- [ ] 1.4 Use a direct ring path for round pairs and general offsets for keyed profiles. Compare actual sampled sections to the requested tolerance and report deviation separately from fit.

## 2. Verification

- [ ] 2.1 Test allowance resolution. When a fixed 10 mm pin uses +0.15 mm clearance then −0.05 mm, verify that the bores are 10.30 mm and 9.90 mm respectively before process compensation.
- [ ] 2.2 Test distribution. When a keyed pair splits 0.2 mm evenly with 0.3 mm axial play, verify that each side offsets by 0.1 mm in opposite directions and the stop gap is 0.3 mm.
- [ ] 2.3 Test failure reporting. When a negative offset eliminates a key, verify that the key and failed allowance are identified before returning either member.

## 3. Delivery

- [ ] 3.1 Document defaults, failure behavior and a runnable example for matched interfaces and signed clearance. Update openspec/missing.md.
- [ ] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in tsculpt/manufacturing, contour offsets, hole features and assembly fixtures and record results.

## 4. Demo

- [ ] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../demos.md). Remove its entry once the demo and checks pass.
