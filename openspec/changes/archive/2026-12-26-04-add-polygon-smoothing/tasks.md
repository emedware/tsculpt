# Tasks

## 1. Polygon smoothing

- [x] 1.1 Implement `APolygon.smooth(iterations)` with Chaikin quarter points and iteration validation; verify unit tests cover 4→8→16 vertices, convex-hull bounds, zero iterations and negative/fractional iterations throwing.
- [x] 1.2 Verify smoothing does not mutate the source polygon.

## 2. Contour smoothing

- [x] 2.1 Implement `AContour.smooth(iterations)` over outer polygons and holes; verify tests cover square smoothing, annulus smoothing with hole containment and triangulation validity.

## 3. Computed facade and integration

- [x] 3.1 Register `smooth` on `APolygon` and `AContour` with `markComputedMethod` and verify computed facade tests resolve smoothed geometry.
- [x] 3.2 Update `openspec/missing.md` (mark polygon smoothing as done) and run `npm test` and `npm run check:type`.
