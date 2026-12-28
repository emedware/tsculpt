---
title: polygon-smoothing
---

# polygon-smoothing

Round polygon and contour corners with Chaikin corner cutting while keeping closed rings valid for extrusion, triangulation and boolean operations.

## How it works

### Chaikin corner cutting

`APolygon.smooth(iterations)` replaces every edge of a closed polygon with its quarter points (`0.75·p + 0.25·q` and `0.25·p + 0.75·q`) for the given number of iterations, returning a new polygon with `2^iterations × n` vertices and unchanged winding.

When a 4-vertex square is smoothed once, the result has 8 vertices located at the quarter points of the original edges.

When the square is smoothed twice, the result has 16 vertices.

When a convex polygon is smoothed, every smoothed vertex lies inside the original polygon bounds.

When `iterations` is 0, the result has the same vertices as the source.

### Contour smoothing

`AContour.smooth(iterations)` smooth every shape's outer polygon and every hole, preserving shape count, hole count and winding (outer CCW, holes CW) so triangulation remains valid. If a shape's smoothed rings would move a hole outside its smoothed outer polygon, that shape keep copies of its source rings so hole containment is preserved.

When a square contour is smoothed once, the outer polygon has 8 vertices and triangulation succeeds.

When an annulus contour (outer polygon plus hole) is smoothed, both rings are smoothed, the hole remains inside the outer polygon and triangulation succeeds.

When a 10×10 square contour with a hole at its `(0.1, 0.1)` corner is smoothed once (the corner cut would expose the hole), the result has one shape with copies of the source outer and hole rings, the hole stays inside the outer polygon and triangulation succeeds.

### Invalid iteration counts

Non-integer or negative iteration counts throw a descriptive error, and smoothing does not mutate the source polygon or contour.

When `smooth(-1)` is called, a descriptive error is thrown.

When `smooth(1.5)` is called, a descriptive error is thrown.

When a contour is smoothed, the original contour's vertices are unchanged.

### Computed smoothing access

`smooth` is exposed on computed polygon and contour facades with the same behavior as the base classes.

When `square({ size: 2 }).smooth(1)` is called, the result is computed geometry that resolves to an 8-vertex polygon contour.

## Try it

Round a jagged profile by Chaikin corner-cutting: `smooth(iterations)` replaces every edge with its quarter points, doubling the vertex count per iteration (a square smoothed once has 8 vertices, twice 16) and keeping holes inside their outlines.

```ts
import { linearExtrude, square } from 'tsculpt'

export default function roundedPad() {
  return linearExtrude(square({ size: 10 }).smooth(2), { height: 2 })
}
```

Extrude the result and observe a pad whose corners are cut by the smoothing rather than sharp.

## See also

- [Getting started](./quickstart.md)
