---
title: polygon-simplification
---

# polygon-simplification

Reduce redundant vertices in polygons and contours with Douglas–Peucker simplification while keeping valid closed rings for downstream modeling.

## How it works

### Douglas–Peucker simplification

`APolygon.simplify(tolerance)` removes vertices whose perpendicular distance to the retained boundary is within `tolerance`, returning a new polygon with at least 3 vertices in which every removed vertex lies within `tolerance` of the simplified boundary.

When a square with mid-edge vertices is simplified with a small positive tolerance, the result has 4 vertices.

When a 64-segment circle is simplified with `tolerance: 0.1`, every original vertex lies within 0.1 of the simplified boundary and the vertex count decreases.

When `tolerance` is 0, the result has the same vertices as the source.

When `tolerance` is negative, NaN or infinite, a descriptive error is thrown.

### Closed ring stability

Simplification treats the polygon as a closed ring, keeping a deterministic anchor so the result remains a simple closed polygon with at least 3 vertices even for large tolerances.

When a square is simplified with a tolerance larger than its diagonal, the result has at least 3 vertices and no duplicate consecutive vertices.

When the same polygon is simplified twice, both results have identical vertices in the same order.

### Contour simplification

`AContour.simplify(tolerance)` simplifies every shape's outer polygon and holes, preserving shape count, hole count and winding so triangulation and boolean operations remain valid. If simplification would move a hole outside its simplified outer polygon (for example, it removed a shallow protrusion holding the hole), that shape keeps copies of its source rings.

When an annulus contour is simplified with a tolerance below the wall thickness, outer and hole rings are simplified, the hole remains inside and triangulation succeeds.

When a shallow protrusion holding a hole is simplified away, the shape keeps copies of its source rings, the hole stays inside the outer polygon and triangulation succeeds.

### Computed simplification access

`simplify` is exposed on computed polygon and contour facades with the same behavior as the base classes.

When a computed 64-segment circle contour is simplified with a positive tolerance, the result is computed geometry resolving to fewer vertices.

## Try it

Drop near-collinear vertices from a dense profile: `simplify(tolerance)` removes vertices within `tolerance` of the retained boundary, leaving at least 3 vertices per ring and preserving winding and holes.

```ts
import { linearExtrude, square } from 'tsculpt'

export default function cleanedPad() {
  return linearExtrude(square({ size: 10 }).simplify(0.5), { height: 2 })
}
```

Use a tolerance well below your smallest feature; larger values straighten intended shallow detail.

## See also

- [Getting started](./quickstart.md)
