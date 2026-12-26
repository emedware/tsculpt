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

- **Per-vertex construction**: for vertex `V` with previous `P` and next `N`, compute unit vectors `uIn = normalize(V − P)` and `uOut = normalize(N − V)` and the smaller angle `θ` between the vectors toward the neighbours (`−uIn` and `uOut`). Chamfer clamps `t = min(distance, |V−P|/2, |N−V|/2)` and emits tangent points `T1 = V − uIn·t`, `T2 = V + uOut·t`. Fillet clamps the tangent distance `t = min(radius / tan(θ/2), |V−P|/2, |N−V|/2)`, so the effective arc radius is `r = t·tan(θ/2)` (it shrinks when clamping engages); its tangent points are `T1 = V − uIn·t`, `T2 = V + uOut·t`, and the arc center lies on the smaller-angle bisector at distance `r / sin(θ/2)` from `V`. Arcs are sampled from `T1` to `T2` using `segments` (per corner) or `max(1, ceil(arcLength / grain))`.
- **Collinear/degenerate corners**: when the cross product of adjacent edge directions is ~0 (straight vertex) or an adjacent edge has zero length, keep the vertex unchanged rather than dividing by zero.
- **Reflex (concave) corners**: filleted like convex ones. Using the smaller angle between the edge directions, the same tangent-distance/radius formulas apply, but the bisector (toward-prev + toward-next) points into the notch, so the arc centre sits on the exterior side and the minor arc adds material into the notch instead of cutting material away. Winding-independent (convexity is defined by the smaller angle, not turn direction vs. signed area).
- **Winding and order**: emit replacement points in original traversal order, preserving winding (outer CCW, holes CW).
- **Validation**: radius/distance must be finite and ≥ 0; 0 returns a copy; negative/NaN/Infinity throw. `segments`, when supplied, must be a positive integer.
- **Contour-level**: map outer polygons and holes with the same operation.
- **Computed registration**: `markComputedMethod` on `APolygon.prototype` and `AContour.prototype` for `fillet` and `chamfer`.

## Risks / Trade-offs

- Clamping each corner to half its shorter adjacent edge prevents adjacent arcs from overlapping on a single edge; polygons with very short edges still produce tiny or zero arcs. Mitigation: collinear/degenerate guards and tests.
- Fillet arcs shrink convex corners (like `roundedRectangle`) and add material at reflex corners; a net area change either way is expected, but no corner is left sharp.
- Hole containment after fillet/chamfer is preserved for typical shapes but thin walls can break it. Mitigation: document; test annulus.
