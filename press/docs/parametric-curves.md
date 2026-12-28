# Parametric curves

Use a curve to shape the edge of a profile before extruding it. Choose the constructor by how the control points should affect the outline.

| Constructor | Choose it when |
| --- | --- |
| `bezier(points, options?)` | You want one cubic span. The first and last of its four points are the ends, and the two inner points steer the curve. |
| `catmullRom(points, options?)` | The curve should pass through each supplied point in order. |
| `bspline(points, options?)` | You want a smooth curve guided by the control points. An open cubic B-spline passes through its first and last points. |

## Shape a plate with Bézier

Adjust **Curve rise** to raise the curved edge and **Segments** to change how finely it is sampled. The sculpt closes the profile with straight edges and extrudes it into a plate.

<<< @/demos/bezier-plate.sculpt.ts

<Demo name="bezier-plate" />

## Compare closed splines

Save this as `src/parts/curve-comparison.sculpt.ts` and switch between the two exports in the [dev viewer](./quickstart.md). Both use the same six control points and sampling count. The Catmull–Rom outline reaches each point. The B-spline outline rounds the transitions through the corners of the control polygon.

```ts
import { bspline, catmullRom, linearExtrude, v2 } from 'tsculpt'

const points = [v2(0, 0), v2(20, 0), v2(30, 10), v2(20, 20), v2(0, 20), v2(-10, 10)]
const sampling = { closed: true, segments: 36 }

export default function throughPoints() {
  return linearExtrude(catmullRom(points, sampling), { height: 2 })
}

export function roundedOutline() {
  return linearExtrude(bspline(points, sampling), { height: 2 })
}
```

## Choose a sampling count

- Set `segments` to a positive integer when you need a predictable sample count. A Bézier with eight segments has nine vertices. Closed splines wrap back to the start without duplicating the first vertex.
- Catmull–Rom needs at least one segment per span. Use at least one fewer segment than points for an open curve, or at least as many segments as points for a closed loop. A B-spline samples its parameter range uniformly for any positive segment count.
- Use exactly four finite points for Bézier. Open Catmull–Rom needs at least two points and an open cubic B-spline needs at least four. Both closed variants need at least three points.
- With automatic sampling, lowering `generation.grain` increases detail and mesh size. See [Tessellation controls](./control-parameters.md) for the other sampling controls.

The constructors return computed contours. You can pass them to contour expressions or extrusions directly, or call `.compute()` to inspect the sampled vertices. Later operations use those vertices.
