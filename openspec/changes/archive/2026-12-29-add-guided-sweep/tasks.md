# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-local-coordinate-frames) and add a failing test in which a tapered rectangular sweep crosses an inflection and follows a guide.
- [x] 1.2 Transport an orthogonal frame by minimal rotation along sampled arc length. Interpolate profile stations and twist, then correct closed-loop residual rotation.
- [x] 1.3 Project guide offsets onto normal planes and align the designated profile anchor. Validate stations and self-intersections.
- [x] 1.4 Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## 2. Verification

- [x] 2.1 Test advanced sweep. When a tapered rectangular sweep crosses an inflection and follows a guide, verify that the designated side follows the rail without flipping and closed loops share a seam.
- [x] 2.2 Test invalid or unresolved inputs. When the guide crosses the path at a constrained station, verify that the operation can identify the singular station and request a replacement direction.

- [x] 2.3 Verify that when a closed rail uses a full turn of twist, the final frame matches the initial frame without a duplicated seam.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for advanced sweep. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/core public and computed geometry APIs and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
