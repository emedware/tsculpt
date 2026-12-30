# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-local-coordinate-frames) and add a failing test in which a closed bar is twisted 90 degrees over its height.
- [x] 1.2 Map shared vertices once in a chosen frame over a bounded axial interval. Support bend radius, twist angle and a user point map.
- [x] 1.3 Refine long axial edges crossing the active interval before bending (splitting at the `from`/`to` boundaries first, then midpoint samples; leave cross-section edges and geometry outside the interval untouched) and carry endpoint frames outside the active interval. Check orientation and non-adjacent collisions; report failed faces against original input face indices.
- [x] 1.4 Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## 2. Verification

- [x] 2.1 Test bend, twist and deformation. When a closed bar is twisted 90 degrees over its height, verify that the base stays fixed, the end rotates 90 degrees and the surface stays closed.
- [x] 2.2 Test invalid or unresolved inputs. When a mapping collapses distinct faces into zero area, verify that the operation can report the affected original input faces and preserve the original, including after edge refinement.
- [x] 2.3 Verify that when a bend followed by a custom deformation is evaluated twice, shared seams stay closed and inputs remain unchanged.
- [x] 2.4 Verify the computed `deformSolid` facade and the computed `new Mesh(...).deform(...)` method observe plain option mutations (scalar, array and frame object fields) between evaluations, and that `validate: false` still enforces orientation/watertightness validation while skipping only collision checks.
- [x] 2.5 Verify refined collision reports map to original input face indices: `collisionPairs` contains only distinct `[a, b]` pairs with `a < b`, single-face self-intersections appear in `selfIntersectingFaces`, and both preserve `status: 'collision'` and `failedFaces`.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for bend, twist and deformation. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm --prefix press run typecheck, npm --prefix press run check:docs, npm run test:smoke locally during implementation and review fixes, plus targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/core public and computed geometry APIs and record results.
- [x] 3.3 Update affected repository skills for the shipped public API: `skills/tsculpt-mechanical/SKILL.md` (deformation guidance) and `skills/tsculpt-modeling/SKILL.md` (workflow entry point). Discovery wording did not change, so `agents/openai.yaml` needs no update. Verify the guidance and examples against `deformSolid`/`mesh.deform` and `npm --prefix press run check:docs`, including plain option mutation tracking and refined collision report fields (`collisionPairs` distinct pairs vs `selfIntersectingFaces`).

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md): `example/features/deformation.sculpt.ts` (default, `bend`, `twist`, `custom`), `press/demos/deformation.sculpt.ts`, integration fixture variants compiling every export at defaults and boundary values, and the example/feature-demo registries, README, e2e and Press doc entries. Remove its backlog entry once the demo and checks pass.
