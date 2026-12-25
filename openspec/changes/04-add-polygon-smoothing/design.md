# Design

## Context

`APolygon` holds `Vector2[]` vertices and exposes `mapVertex` and a `reversed` getter (which mutates `this.array` in place). `AContour` is a list of `Shape`s, each with an outer `APolygon` and `holes: APolygon[]`; `Shape` documents outer CCW / holes CW. New methods need `markComputedMethod` to be callable on the computed facades.

## Goals / Non-Goals

**Goals:**
- Exact Chaikin corner cutting with predictable vertex counts.
- Structure-preserving contour smoothing.
- Validation and computed-facade exposure.

**Non-Goals:**
- No smoothing of open polylines (all polygons are closed).
- No curve interpolation, no shape simplification, no 3D smoothing.
- No UI control.

## Decisions

- **Algorithm**: for each edge `(p_i, p_{i+1})` of the closed ring emit `Q_i = 0.75 p_i + 0.25 p_{i+1}` and `R_i = 0.25 p_i + 0.75 p_{i+1}`; the next iteration uses the concatenated `[Q_0, R_0, Q_1, R_1, …]` list. This preserves vertex order and therefore winding.
- **Iterations**: integer ≥ 0; 0 returns a copy. The vertex count doubles per iteration; validation requires integers and callers control the iteration count.
- **No mutation**: build new `Vector2` arrays and new `Polygon`/`Contour` instances; do not use `APolygon.reversed` (it mutates the source array).
- **Contour-level**: `AContour.smooth` maps each shape to `new Shape(shape.polygon.smooth(n), shape.holes.map(h => h.smooth(n)))`; shape and hole counts are preserved.
- **Computed registration**: `markComputedMethod(APolygon.prototype, 'smooth')` and `markComputedMethod(AContour.prototype, 'smooth')` with default `registry` return mode.

## Risks / Trade-offs

- Chaikin shrinks shapes slightly (corners cut inward); acceptable for smoothing and documented; the convex-hull property keeps vertices inside the original polygon.
- `2^iterations` growth: high iteration counts on dense contours explode vertex counts. Mitigation: documented; validation requires integers.
- `Shape` integrity asserts holes are inside the outer polygon; smoothing a hole and its outer polygon keeps containment for typical shapes, but very aggressive smoothing of thin walls can break containment. Mitigation: test annulus; document that iterations must respect wall thickness.
