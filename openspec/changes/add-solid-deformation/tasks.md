# Tasks

## 1. Integration

- [ ] 1.1 Confirm prerequisites (add-local-coordinate-frames) and add a failing test in which a closed bar is twisted 90 degrees over its height.
- [ ] 1.2 Map shared vertices once in a chosen frame over a bounded axial interval. Support bend radius, twist angle and a user point map.
- [ ] 1.3 Refine long edges before bending and carry endpoint frames outside the active interval. Check orientation and collisions.
- [ ] 1.4 Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## 2. Verification

- [ ] 2.1 Test bend, twist and deformation. When a closed bar is twisted 90 degrees over its height, verify that the base stays fixed, the end rotates 90 degrees and the surface stays closed.
- [ ] 2.2 Test invalid or unresolved inputs. When a mapping collapses distinct faces into zero area, verify that the operation can report the affected faces and preserve the original.

- [ ] 2.3 Verify that when a bend followed by a custom deformation is evaluated twice, shared seams stay closed and inputs remain unchanged.

## 3. Delivery

- [ ] 3.1 Document defaults, failure behavior and a runnable example for bend, twist and deformation. Update openspec/missing.md.
- [ ] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/core public and computed geometry APIs and record results.

## 4. Demo

- [ ] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../demos.md). Remove its entry once the demo and checks pass.
