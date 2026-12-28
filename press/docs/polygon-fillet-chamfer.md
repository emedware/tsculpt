---
title: polygon-fillet-chamfer
---

# polygon-fillet-chamfer

Round or bevel polygon and contour corners with tangent arcs or straight cuts while preserving valid closed rings for extrusion and boolean operations.

## How it works

### Polygon chamfer

`APolygon.chamfer(distance)` replaces every vertex with two points at `distance` along its two adjacent edges, clamped to half the shorter adjacent edge, returning a new polygon with winding preserved.

When a 4-vertex square is chamfered with distance 0.2, the result has 8 vertices, its area is smaller than the source and its winding is unchanged.

When the chamfer distance exceeds half the shorter adjacent edge, the distance is clamped so no self-intersection or negative edge length is produced.

When `distance` is 0, the result has the same vertices as the source.

When `distance` is negative, NaN or infinite, a descriptive error is thrown.

### Polygon fillet

`APolygon.fillet(radius, segments?)` replaces every vertex with a tangent circular arc of the given radius clamped to half the shorter adjacent edge, sampled by `segments` or by `generation.grain`, returning a new polygon with winding preserved.

When a square is filleted with radius 0.2 and `segments: 4`, each corner is replaced by a 4-segment arc, the result stays inside the original square and its area is smaller.

When an L-shaped (concave) polygon is filleted, the reflex vertex is also replaced by a tangent circular arc (with its centre on the exterior/notch side of the corner, adding material into the notch), rather than being left sharp — in either winding.

When no `segments` value is supplied and `generation.grain` is reduced, the fillet arcs have more vertices.

When the radius exceeds half the shorter adjacent edge, or is 0, large radii are clamped without self-intersection and radius 0 returns the source vertices.

When `radius` is negative, NaN or infinite, a descriptive error is thrown.

### Contour fillet and chamfer

`AContour.fillet(...)` and `AContour.chamfer(...)` applies to every shape's outer polygon and holes, preserving shape count, hole count and winding so triangulation remains valid. If a shape's treated rings would move a hole outside its treated outer polygon, that shape keep copies of its source rings.

When a square contour is filleted, the resulting contour triangulates successfully.

When an annulus contour is chamfered, outer and hole rings are chamfered, the hole remains inside and triangulation succeeds.

When a 10×10 square contour with a hole at its `(0.1, 0.1)` corner is chamfered with distance 2 or filleted with radius 2, the shape keeps copies of its source rings, the hole stays inside the outer polygon and triangulation succeeds.

### Computed corner treatment access

`fillet` and `chamfer` is exposed on computed polygon and contour facades with the same behavior as the base classes.

When `square({ size: 2 }).fillet(0.2, 4)` is called, the result is computed geometry that resolves to a filleted contour.

## Try it

Soften profile corners before extrusion: `chamfer(distance)` slices each corner with a straight cut, `fillet(radius, segments?)` replaces it with a tangent arc. Both clamp to half the shorter adjacent edge, so an oversized request degrades gracefully instead of self-intersecting. The snippet exports both variants of the same 10×10 pad:

```ts
import { linearExtrude, square } from 'tsculpt'

export default function chamferedPad() {
  return linearExtrude(square({ size: 10 }).chamfer(1), { height: 2 })
}

export function filletedPad() {
  return linearExtrude(square({ size: 10 }).fillet(1, 4), { height: 2 })
}
```

Preview or compile either export: `chamferedPad` is an octagonal plate, `filletedPad` has rounded corners. Both keep the 10×10 outer bounds, but the fillet's arc cuts away less than the chamfer's straight slice, so the filleted pad has the larger volume.

## See also

- [Getting started](./quickstart.md)
