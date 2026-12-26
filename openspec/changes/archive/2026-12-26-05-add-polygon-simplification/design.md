# Design

## Context

`APolygon` is a closed `Vector2[]` ring; `AContour` holds `Shape`s (outer + holes). `src/core/math.ts` provides distance helpers (`distanceSquared`, `dot`). `APolygon.reversed` mutates the source array and must not be used.

## Goals / Non-Goals

**Goals:**
- Closed-ring Douglas–Peucker with a bounded error guarantee.
- Deterministic output and minimum 3 vertices.
- Structure-preserving contour simplification.

**Non-Goals:**
- No vertex welding/merging, no curve fitting, no hole repair.
- No UI control.

## Decisions

- **Closed-ring DP**: pick a deterministic anchor (e.g. the first vertex) and the vertex farthest from it; split the ring into two chains between them; run iterative Douglas–Peucker on each chain with `tolerance`; concatenate. This avoids collapsing the ring to a line and keeps the seam stable. Ensure at least 3 vertices remain; if DP reduces below 3, fall back to the original vertices.
- **Iterative implementation**: use an explicit stack to avoid recursion-depth issues on dense contours.
- **Tolerance semantics**: perpendicular distance to the segment between retained endpoints; `tolerance = 0` returns a copy (no simplification); tolerance must be finite and ≥ 0; negative/NaN/Infinity throw.
- **No mutation**: produce new `Vector2` arrays / new `Polygon`/`Contour`.
- **Contour-level**: map outer polygons and holes independently; winding and order preserved.
- **Computed registration**: `markComputedMethod` on `APolygon.prototype` and `AContour.prototype` for `simplify`.

## Risks / Trade-offs

- Large tolerances can erase features or change topology (e.g. collapse a narrow notch). Mitigation: document tolerance as a max deviation bound; tests assert the deviation bound.
- Hole containment can be violated if tolerance exceeds wall thickness. Mitigation: document; tests use a tolerance below wall thickness.
- DP is not optimal (not the minimum-vertex solution) but is O(n log n) typical and standard.
