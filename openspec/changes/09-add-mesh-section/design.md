# Design

## Context

`geometry-utils.ts` has `newellNormal`, `signedArea2`, `segmentsIntersect` and loop-related helpers; `mesh.ts` exposes `faces`/`vectors` and `bbox`; `contour.ts` has `Contour`/`Shape`/`Polygon` with `Vector2`. There is no plane/mesh intersection code and no 2D containment helper outside DI (`inPolygon` is async through DI).

## Goals / Non-Goals

**Goals:**
- Robust mesh–plane intersection returning closed loops.
- Deterministic 2D frame and winding (outer CCW, holes CW).
- Graceful handling of coplanar faces, open meshes and degenerate normals.

**Non-Goals:**
- No 3D section contour (output is 2D in the plane frame).
- No cap filling or slicing into multiple slabs.
- No diagnostic report object; open chains are omitted.
- No UI control.

## Decisions

- **Frame**: normalize `normal`; choose a reference axis least parallel to it (smallest |dot| with x/y/z), `u = normalize(ref − (ref·n)n)`, `v = n × u`; 2D coordinates are `((p − origin)·u, (p − origin)·v)`. Deterministic and right-handed with the plane normal.
- **Triangle classification**: signed distances of the three vertices to the plane; classify with a scale-relative epsilon. Triangles entirely on one side or entirely coplanar emit no segments. Otherwise intersect the crossing edges (vertex-on-plane handled by snapping the signed distance to 0) and emit the segment between the two crossing points.
- **Welding and chaining**: weld segment endpoints on a tolerance grid (consistent with existing epsilon usage), then build adjacency; each point with degree 2 continues the chain; follow segment direction from triangle winding so loops are consistently oriented; drop chains whose endpoints have degree 1 (open).
- **Nesting and winding**: compute each loop's signed area in the 2D frame; orient outer loops CCW and holes CW; determine containment with a local point-in-polygon test; build `Shape(outer, holes)` per outer loop.
- **Output**: `Contour` of `Shape`s with `Polygon` rings of `Vector2`; empty `Contour` when there are no closed loops.
- **Validation**: zero/non-finite normal throws; no NaN output.
- **Computed registration**: `markComputedMethod(AMesh.prototype, 'section')` (default `registry` returns computed contour).

## Risks / Trade-offs

- Near-coplanar triangles and vertices exactly on the plane are numerically delicate. Mitigation: scale-relative epsilon, snapping on-plane distances to 0, and tests for face-coincident planes.
- Open chains are dropped silently; users on non-watertight meshes may get partial sections. Mitigation: documented; `analyze()` already reports watertightness.
- Self-intersecting meshes can produce crossing loops; containment may pick one orientation. Mitigation: documented limitation; tests use clean solids.
