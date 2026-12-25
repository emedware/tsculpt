# Design

## Context

`APolygon` is a closed ring of `Vector2`; `AContour` holds `Shape`s (outer + holes). `shapes.ts` already has `roundedRectangle`, which arcs corners at shape-construction time, but there is no post-processing corner treatment for arbitrary polygons. `generation.grain` drives arc sampling in `shapes.ts`. `APolygon.reversed` mutates the source and must not be used.

## Goals / Non-Goals

**Goals:**
- Uniform-radius fillet and uniform-distance chamfer for closed polygons.
- Correct clamping on short edges, winding preservation, grain-controlled arc tessellation.
- Contour-level application and computed-facade exposure.

**Non-Goals:**
- No per-vertex radius/distance arrays.
- No 3D mesh fillet/chamfer.
- No variable-radius or elliptical fillets.
- No UI control.

## Decisions

- **Per-vertex construction**: for vertex `V` with previous `P` and next `N`, compute unit vectors `uIn = normalize(V − P)` and `uOut = normalize(N − V)`; clamp `r = min(radius, |V−P|/2, |N−V|/2)`; tangent points `T1 = V − uIn·r`, `T2 = V + uOut·r`. Chamfer emits `T1, T2`; fillet computes the arc center on the angle bisector at distance `r / sin(θ/2)` and samples the arc from `T1` to `T2` using `segments` (per corner) or `max(1, ceil(arcLength / grain))`.
- **Collinear/degenerate corners**: when the cross product of adjacent edge directions is ~0 (straight vertex) or an adjacent edge has zero length, keep the vertex unchanged rather than dividing by zero.
- **Winding and order**: emit replacement points in original traversal order, preserving winding (outer CCW, holes CW).
- **Validation**: radius/distance must be finite and ≥ 0; 0 returns a copy; negative/NaN/Infinity throw. `segments`, when supplied, must be a positive integer.
- **Contour-level**: map outer polygons and holes with the same operation.
- **Computed registration**: `markComputedMethod` on `APolygon.prototype` and `AContour.prototype` for `fillet` and `chamfer`.

## Risks / Trade-offs

- Clamping each corner to half its shorter adjacent edge prevents adjacent arcs from overlapping on a single edge; polygons with very short edges still produce tiny or zero arcs. Mitigation: collinear/degenerate guards and tests.
- Fillet arcs shrink the shape (like `roundedRectangle`); area reduction is expected.
- Hole containment after fillet/chamfer is preserved for typical shapes but thin walls can break it. Mitigation: document; test annulus.
