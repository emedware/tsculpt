# Tasks

## 1. Polygon chamfer

- [x] 1.1 Implement `APolygon.chamfer(distance)` with per-vertex tangent points and half-edge clamping; verify unit tests cover square chamfer vertices/area/winding, clamping, zero distance and invalid distances throwing.
- [x] 1.2 Verify the source polygon is not mutated.

## 2. Polygon fillet

- [x] 2.1 Implement `APolygon.fillet(radius, segments?)` with tangent arc centers, grain/`segments` sampling and collinear/degenerate guards; verify tests cover square fillet vertex counts, containment, area reduction, grain-driven density, clamping and invalid radii.

## 3. Contour-level, computed facade and integration

- [x] 3.1 Implement `AContour.fillet` and `AContour.chamfer` over outer polygons and holes; verify tests cover square contour fillet and annulus chamfer with triangulation validity.
- [x] 3.2 Register `fillet` and `chamfer` with `markComputedMethod` and verify computed facade tests resolve treated geometry.
- [x] 3.3 Update `openspec/missing.md` (mark 2D polygon fillet/chamfer as done; note 3D fillet/chamfer remains) and run `npm test` and `npm run check:type`.
