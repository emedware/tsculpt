# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-persistent-selection) and add a failing test in which a wall is drafted 5 degrees over 20 mm.
- [x] 1.2 Intersect selected walls with a neutral plane and displace sections by signed axial distance times tangent of draft angle.
- [x] 1.3 Retrim incident neighbors along shared lines and verify positive oriented volume and clearance.
- [x] 1.4 Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## 2. Verification

- [x] 2.1 Test draft and taper. When a wall is drafted 5 degrees over 20 mm, verify that the neutral edge is fixed and its opposite edge moves by 20 times tan(5 degrees) mm.
- [x] 2.2 Test invalid or unresolved inputs. When the displacement collapses a wall, verify that the operation can identify the face and return no modified mesh.

- [x] 2.3 Verify that when the pull axis reverses, the wall slope reverses while neutral-plane dimensions stay fixed.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for draft and taper. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/core public and computed geometry APIs and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
