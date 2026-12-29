---
title: guided-sweep
---

# Guided sweeps

`guidedSweep(options)` sweeps a closed 2D profile along a 3D path. Frames are transported by minimal rotation so the section stays stable through inflections, optional twist rolls the section around the tangent, guide rails keep a designated profile anchor aligned with a rail, and closed loops share one seam with no duplicated end station.

<<< @/demos/sweep.sculpt.ts

<Demo name="sweep" />

## Open tapered sweep

The default export sweeps a rectangular profile along an S-shaped path whose curvature changes sign through the middle. A guide rail runs beside the path; the profile anchor is the right-side point `[3, 0]`, so the designated `+X` side stays oriented toward the rail as the sweep crosses the inflection. Profile keyframes narrow the width toward the end, and the twist control rotates the section around the tangent.

```ts
import { guidedSweep, rect, v2, v3 } from 'tsculpt'

const path = Array.from({ length: 25 }, (_, i) => {
  const t = i / 24
  return v3(Math.sin(2 * Math.PI * t), 0, 12 * t)
})
const guide = path.map((point) => v3(point[0] + 3, point[1], point[2]))

const mesh = await guidedSweep({
  path,
  profile: rect({ size: v2(4, 2), center: v2(1, 0) }),
  guide,
  anchor: [3, 0],
  segments: 16,
  profileStations: [
    { at: 0, scale: [1, 1] },
    { at: 1, scale: [0.75, 1.2] },
  ],
  twist: 0,
}).compute()
```

### Options

| Option | Meaning |
| --- | --- |
| `path` | Ordered 3D polyline stations, resampled uniformly along arc length. |
| `profile` | Base closed 2D profile with one outer polygon; holes are rejected. |
| `closed` | Close the path into a loop with one shared seam and no duplicated end station. |
| `segments` | Number of sweep segments; defaults to the current `generation.grain` estimate. |
| `profileStations` | Keyframes `{ at, scale?, contour? }` interpolated along normalized arc length `[0, 1]`. |
| `twist` | Total radians from `0` to `1`, or keyframes `{ at, angle }` interpolated along the sweep. |
| `guide` | Guide rail polyline followed by the designated profile anchor. |
| `guideClosed` | Close the guide rail; defaults to the same value as `closed`. |
| `anchor` | Base-profile vertex index or local 2D point aligned to the guide; vertex `0` by default. |
| `replacementDirection` | Direction used when the guide crosses the path and the projected offset vanishes. |
| `caps` | Cap the ends of an open sweep; defaults to `true`. Closed loops never get caps. |
| `xHint` | Initial X direction hint projected onto the first normal plane. |

### Profile interpolation

A profile station scales the base profile with a number or `[x, y]` pair, or supplies a replacement `contour` with the same vertex count and ordering. Stations without an explicit `at` position are spread evenly across `[0, 1]`; explicit positions must increase strictly. Scale values must be positive and finite. Interpolation runs linearly across profile vertices and anchor points.

### Guide alignment and twist

At each path station the nearest guide point defines an offset. Its projection onto the normal plane gives a direction; the frame then rotates around the path tangent so the designated profile anchor points along that direction. Parallel transport keeps the frame stable through curvature inflections, and the guide alignment keeps the designated side from flipping. Twist is applied after guide alignment as a controlled roll relative to that guided frame.

When the guide passes through the path at a constrained station, the projected offset is zero and the anchor direction is undefined. The operation identifies the singular station index and arc fraction and asks for a replacement direction through `replacementDirection`.

### Closed loops and seams

On a closed path the transport step returns to the first tangent with a residual rotation. That residual is distributed across the stations so a zero-twist loop closes on the initial frame. A full turn of twist (a whole multiple of `2π`) also returns every station to the initial orientation; other twist totals are rejected because the seam would disagree. Profile stations on a closed loop must match at `t = 0` and `t = 1`.

The final station is not duplicated: the closing strip joins the last station directly to the shared station-0 ring. The `loop` export of [`example/features/sweep.sculpt.ts`](https://github.com/emedware/tsculpt/blob/main/example/features/sweep.sculpt.ts) sweeps a rectangular profile around a circle with `twist: 2 * Math.PI`; its mesh has 24 × 4 vertices and 24 × 8 triangles with a watertight seam.

```ts
const loop = await guidedSweep({
  path: circlePath,
  profile: rect({ size: v2(2.4, 1.6) }),
  closed: true,
  segments: 24,
  twist: 2 * Math.PI,
}).compute()
```

### Validation

Inputs are checked before mesh construction: path and guide stations must be finite and distinct, profile contours must be non-degenerate single outer polygons, profile and twist keyframes must increase in order, anchors must point away from the profile origin, closed twist must be a whole number of turns, and side strips that cross each other are reported as intersecting strips. Errors name the offending option or station.

## Computed facade

The public `guidedSweep` facade returns a computed mesh. The whole options object, path and guide stations, profile, profile and twist keyframes, anchor, controls and `xHint` accept computed values and resolve with the same semantics as `guidedSweepBase`. Concrete `guidedSweepBase` accepts the same options object and returns a promise for the mesh.

## See also

- [Solid loft](./solid-loft.md)
- [Local frames](./local-coordinate-frames.md)
- [Feature demos](./feature-demos.md)
