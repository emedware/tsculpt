---
title: surface-patches
---

# Surface patches

`surfacePatch(options)` builds ruled surfaces and smooth transfinite surface
patches between 3D contour chains. Two paired curves produce a ruled strip;
four boundary curves produce a Coons-style boundary network. Boundary input
samples stay locked on the patch edges, and an optional tangent constraint
continues the tangent plane of an adjacent surface or an explicit direction.

<<< @/demos/patches.sculpt.ts

<Demo name="patches" />

## API

```ts
import { boundaryPatch, ruledSurface, surfacePatch, surfacePatchBase } from 'tsculpt'

const { mesh, report } = await surfacePatch({
  boundaries: { bottom, right, top, left },
  tangents: { bottom: { surface: neighbor } },
  tolerance: 1e-6,
  angleTolerance: Math.PI / 180,
}).compute()
// report.ok, report.boundaryError, report.tangentError, report.cornerGaps

const ruled = await ruledSurface(first, second, { segments: { u: 8 } }).compute()
const patch = await boundaryPatch({ boundaries: { bottom, right, top, left } }).compute()
const eager = surfacePatchBase({ boundaries: [first, second] })
```

- `boundaries` accepts two curves for a ruled patch or four curves for a
  boundary network. An array uses loop order `[bottom, right, top, left]` for
  four curves; a named object `{ bottom, right, top, left }` or top-level named
  fields use `bottom`/`top` along increasing `u` and `left`/`right` along
  increasing `v`. `curves` is accepted as an alias.
- `tangents` maps a side (`bottom`, `right`, `top`, `left`, or `first`/`second`
  for a ruled patch) to `{ surface }` (an adjacent mesh whose tangent plane is
  continued) or `{ direction }` (an inward derivative vector, or one per curve
  sample). Each constraint can override `angleTolerance`.
- `segments` sets a minimum grid refinement, either a number or `{ u, v }`.
  Refinement adds samples between the original boundary stations without
  moving or replacing the input samples.
- `tolerance` (default `1e-6`, model units) is the allowed boundary and corner
  deviation. `angleTolerance` (default `Math.PI / 180`, one degree) is the
  allowed tangent-plane error. `flip: true` reverses face winding; default
  winding follows `du × dv`.
- `ruledSurface(first, second, options?)` and `boundaryPatch(options)` are
  computed convenience wrappers around `surfacePatch`. `surfacePatchBase`,
  `ruledSurfaceBase` and `boundaryPatchBase` are the synchronous concrete
  forms.

## Geometry and report behavior

A ruled patch interpolates linearly between paired chains at the union of
their sample stations, so unequal sample counts keep every original vertex on
both boundaries without cracks. A four-boundary patch uses transfinite (Coons)
interpolation with shared corner vertices and boundary-following grid rows.
First interior samples on constrained sides are positioned from the adjacent
surface normal or requested direction.

`report` contains `ok`, `kind` (`ruled` or `boundary-network`), `sides`,
`tolerance`, `angleTolerance`, `boundaryError`, `tangentError`, per-side
`boundaries` entries (`side`, `samples`, `constrained`, `maxPositionError`,
`maxTangentError`, effective `angleTolerance`), `cornerGaps`, `vertices` and
`triangles`. `report.ok` is `true` when no corner gap exceeds tolerance and
sampled boundary and tangent errors stay within their tolerances.

Adjacent boundary curves that disagree at a shared corner by more than
`tolerance` are reported in `report.cornerGaps` with the corner index, side
pair, both endpoint positions and the gap. Both boundaries remain at their
exact input positions (no stretching), the mesh still bridges the corner cell,
and `report.ok` is `false`. Corners within tolerance snap to their average and
count toward `boundaryError` within the requested tolerance. Malformed
boundaries, non-finite values, invalid controls or tangent constraints without
exactly one of `surface`/`direction` throw an error naming the option.

## Example

The default export of `example/features/patches.sculpt.ts` joins four
non-coplanar curves with a smooth planar neighbor on the bottom edge, while its
`ruled` export compares a ruled strip between chains sampled 5 and 3 times.
Change **Lift** and **Sag** to reshape the boundaries.

```sh
node bin/tsculpt.cjs compile example/features/patches.sculpt.ts \
  --params '{"lift":4,"sag":1}' -o patch.stl
node bin/tsculpt.cjs compile example/features/patches.sculpt.ts \
  --export ruled --params '{"lift":4,"sag":1}' -o ruled.stl
```

## See also

- [Planar faces with holes](./planar-face-with-holes.md) — build oriented flat patches to supply as neighbors.
- [Surface sewing](./surface-sewing.md) — join open patches into a watertight solid.
- [Benchmarks](./benchmarks.md) — parity protocol and the direct/public surface patch fixtures.
