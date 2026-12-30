---
title: nurbs-surfaces
---

# NURBS surfaces

`nurbsCurve(controls, options?)` samples a rational Bezier/B-spline curve into
a 2D contour, and `nurbsSurface(options)` samples a rational tensor-product
NURBS surface into a triangle mesh. Homogeneous de Boor spans are evaluated
from finite control points, degrees, non-decreasing knots and positive weights,
then divided by the rational weight at each sample. The analytic surface is
not retained: curves and patches are returned as sampled contours and meshes.

<<< @/demos/nurbs.sculpt.ts

<Demo name="nurbs" />

## API

```ts
import { nurbsCurve, nurbsCurveBase, nurbsSurface, nurbsSurfaceBase } from 'tsculpt'

const contour = await nurbsCurve(
  [v2(1, 0), v2(1, 1), v2(0, 1)],
  {
    degree: 2,
    knots: [0, 0, 0, 1, 1, 1],
    weights: [1, Math.sqrt(0.5), 1],
    segments: 24,
  }
).compute()

const { mesh, report } = await nurbsSurface({
  controls: [
    [v3(1, 0, 0), v3(1, 0, 10)],
    [v3(1, 1, 0), v3(1, 1, 10)],
    [v3(0, 1, 0), v3(0, 1, 10)],
  ],
  degreeU: 2,
  degreeV: 1,
  knotsU: [0, 0, 0, 1, 1, 1],
  knotsV: [0, 0, 1, 1],
  weights: [
    [1, 1],
    [Math.sqrt(0.5), Math.sqrt(0.5)],
    [1, 1],
  ],
  segments: { u: 12, v: 4 },
}).compute()
// report.degrees, report.knots, report.spans, report.segments, report.vertices, report.triangles

const eager = nurbsSurfaceBase({ controls, degreeU: 2, degreeV: 1 })
const eagerContour = nurbsCurveBase([v2(1, 0), v2(1, 1), v2(0, 1)], { degree: 2 })
```

- `controls` is a rectangular 2D control net indexed `[u][v]` of finite
  `Vector3`, `{ x, y, z }` or `[x, y, z]` points. `nurbsCurve` controls are
  2D points (`Vector2`, `{ x, y }` or `[x, y]`). Both require at least two
  control points per axis.
- `degree`, `degreeU` and `degreeV` default to `min(3, controls - 1)`. A
  shared `degree` may be a number, `{ u, v }` or `[u, v]`.
- `knots`, `knotsU` and `knotsV` default to clamped uniform vectors of length
  `controls + degree + 1`. A shared `knots` may be `{ u, v }` or `[u, v]`.
- `weights` default to all 1. They must be positive and finite; the curve
  vector has one weight per control point and the surface matrix is indexed
  `[u][v]`. Multiplying all weights by a positive constant leaves sample
  positions unchanged.
- `segments` (or `{ u, v }`, `segmentsU`, `segmentsV`) is an explicit total
  interval count distributed across knot spans; it must be at least the
  nonzero knot-span count. Without explicit segments, sampling starts from
  the control-polygon length at `generation.grain` and refines per knot span
  to `generation.tolerance`, `angleTolerance`, `maxEdgeLength` and
  `minEdgeLength`. Tolerance and edge checks inspect every emitted triangle
  edge (including cell diagonals), cell centers and surface cross-sections so
  localized features between coarse stations are refined.
- `nurbsCurve` and `nurbsSurface` are computed facades whose controls and
  option fields may be computed. `nurbsCurveBase` and `nurbsSurfaceBase` are
  synchronous concrete forms.

## Geometry and report behavior

Every nonzero knot span keeps its boundary stations explicit, so neighboring
spans share identical boundary samples instead of duplicating a seam. The
rational quadratic quarter circle with controls `(1, 0)`, `(1, 1)`, `(0, 1)`
and middle weight `sqrt(0.5)` produces unit-radius samples. A NURBS surface
uses the same u/v station grid for both directions and emits two triangles per
cell with winding following `du x dv`.

`nurbsSurface` returns `{ mesh, report }`. `report` contains `ok`, `degrees`,
`knots`, `controls` counts, nonzero `spans` counts, effective `segments`,
`vertices` and `triangles`.

Malformed inputs throw an error naming the option or offending item: a degree
above the control count, a knot vector with a decreasing entry (naming the
axis and knot index), a weight or control matrix with a mismatched dimension
(naming the axis and weight index), non-positive or non-finite weights,
non-finite controls, or an explicit segment count below the span count.

## Example

The default export of `example/features/nurbs.sculpt.ts` sweeps a rational
quarter circle across a four-row v control net with an interior knot; the
`arc` export sweeps the same arc as a short degree-1 ribbon. Change
**Middle weight** to reshape the arc and **Height** to change the sweep
extent. The default middle weight is `sqrt(0.5)`, giving unit-radius samples,
and the console or CLI stderr reports the arc/surface radius and shared
boundary sample count.

```sh
node bin/tsculpt.cjs compile example/features/nurbs.sculpt.ts \
  --params '{"Middle weight":0.7071067811865476,"Height":10}' -o nurbs.stl
node bin/tsculpt.cjs compile example/features/nurbs.sculpt.ts \
  --export arc --params '{"Middle weight":0.7071067811865476,"Height":10}' -o arc.stl
```

## See also

- [Surface patches](./surface-patches.md) — join sampled contour chains and boundary networks.
- [Parametric curves](./parametric-curves.md) — existing Bézier and B-spline 2D contours.
- [Benchmarks](./benchmarks.md) — parity protocol and the paired `nurbs-surface-direct`/`nurbs-surface-public` fixtures.
