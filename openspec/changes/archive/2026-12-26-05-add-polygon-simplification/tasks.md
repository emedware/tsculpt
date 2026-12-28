# Tasks

## 1. Polygon simplification

- [x] 1.1 Implement closed-ring Douglas–Peucker with deterministic anchor, iterative stack and minimum 3 vertices; verify unit tests cover mid-edge removal, circle error bound, zero tolerance and invalid tolerances throwing.
- [x] 1.2 Verify the source polygon is not mutated and repeated calls produce identical output.

## 2. Contour simplification

- [x] 2.1 Implement `AContour.simplify(tolerance)` over outer polygons and holes; verify tests cover annulus simplification, hole containment and triangulation validity.

## 3. Computed facade and integration

- [x] 3.1 Register `simplify` with `markComputedMethod` and verify computed facade tests resolve simplified geometry.
- [x] 3.2 Update `openspec/missing.md` (mark polygon simplification as done) and run `npm test` and `npm run check:type`.
