# Tasks

## 1. Triangle-plane intersection and loop chaining

- [x] 1.1 Implement signed-distance classification with scale-relative epsilon, edge crossing segments and endpoint welding; verify unit tests cover a cube cross-section, offset planes, missing planes and coplanar-face planes.
- [x] 1.2 Chain segments into oriented loops and drop open chains; verify tests cover a single-triangle open mesh returning an empty contour and zero-normal rejection.

## 2. 2D frame and nesting

- [x] 2.1 Implement the deterministic 2D frame, signed-area orientation and point-in-polygon nesting; verify tests cover hollow-solid section with a hole, two disjoint shapes and triangulation validity.
- [x] 2.2 Verify no NaN vertices and every loop has at least 3 vertices.

## 3. Mesh method, computed facade and integration

- [x] 3.1 Add `AMesh.section(normal, origin?)`, register it with `markComputedMethod` and verify computed facade tests resolve the expected contour.
- [x] 3.2 Update `openspec/missing.md` (mark Section/Slice as done) and run `npm test` and `npm run check:type`.
