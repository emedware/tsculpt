---
title: target-extrusion
---

# Target extrusion

`extrudeToTarget(profile, options)` (computed) or `extrudeToTargetBase(profile, options)`
(concrete) extrudes a closed 2D profile along a direction to one reference: a
horizontal plane at a finite world Z height, or the infinite supporting plane
of one selected planar face. A signed axial offset lets the cap stop short of
the reference, meet it, or extend beyond it. `extrudeToFace` and
`extrudeToFaceBase` are aliases.

<<< @/demos/extrude-to-face.sculpt.ts

<Demo name="extrude-to-face" />

## API

```ts
import { box, extrudeToTarget, planarFace, square, v3 } from 'tsculpt'

// Horizontal reference at world Z = 12, stopping 2 mm short.
const upright = await extrudeToTarget(square({ size: 10 }), {
  height: 12,
  offset: -2,
}).compute()

// Selected planar face: its infinite supporting plane is the reference.
const slope = Math.tan((8 * Math.PI) / 180)
const owner = planarFace({
  outer: [
    v3(-2.5, -2.5, 12 - 2.5 * slope),
    v3(2.5, -2.5, 12 + 2.5 * slope),
    v3(2.5, 2.5, 12 + 2.5 * slope),
    v3(-2.5, 2.5, 12 - 2.5 * slope),
  ],
  normal: v3(-slope, 0, 1),
})
const selection = owner.select('inclined reference', {
  kind: 'face',
  predicate: (face) => face.normal[2] > 0.5,
})
const inclined = await extrudeToTarget(square({ size: 10 }), {
  owner,
  selection,
  offset: -2,
}).compute()
// inclined.report.ok, volume, minCapDistance, maxCapDistance
```

The reference forms are mutually exclusive:

- `{ height }` — a finite world Z coordinate; the reference plane is
  `z = height`.
- `{ owner, selection }` — one persistent face selection handle resolved on
  its current owner mesh. All resolved coplanar triangles define one plane;
  opposite normals and different triangulations give the same result. The
  owner supplies selection context only and is never modified.

Profile and extrusion options:

- `direction` is a non-zero vector, default `[0, 0, 1]`. The direction is
  normalized before computing distances and offsets.
- `offset` is signed along that normalized direction, default `0`. Negative
  values stop short of the reference plane, zero reaches it, positive values
  extend beyond it.
- `origin`, `xAxis` and `yAxis` place the profile plane and its local 2D axes;
  defaults are `[0, 0, 0]`, `[1, 0, 0]` and `[0, 1, 0]`.
- `tolerance` is the persistent selection resolution tolerance, default
  `1e-6`. Selected-face planarity uses the scale-relative project convention
  (`1e-9` of the selected face extent) and is independent of this option.

The computed facade accepts computed fields, a computed options object, or a
computed profile. When the owner or selected face moves, the current selection
resolves again and the cap recomputes; output from an earlier reference is not
reused.

## Geometry and failure cases

At every profile vertex `p`, the forward intersection distance is
`t = dot(n, q - p) / dot(n, direction)` for reference plane point `q` and
normal `n`. The cap vertex is `p + (t + offset) * direction`. Because the
plane is infinite, a small selected face still supports a cap larger than its
outline, and an inclined plane produces a planar inclined cap. Cap triangles,
side walls, shared indices and ring winding follow ordinary extrusion for
concave outlines, through-holes and separate components. Either extrusion
direction produces a closed, manifold, consistently oriented solid with
positive volume.

These inputs throw an actionable diagnostic and return no solid:

- a missing reference, both reference forms together, multiple selection
  handles, a non-face selection, an owner without a selection, or a legacy
  unselected target mesh;
- a nonplanar or degenerate selected face;
- a zero or non-finite direction, non-finite height or offset, degenerate
  profile frame, or a direction parallel to the profile or reference plane;
- an intersection that lies behind or crosses the base profile at any vertex,
  or an offset that collapses the cap at any vertex.

A lost or ambiguous persistent selection is reported without throwing:
`report.ok` is `false`, `report.status` is `unresolved`, `report.message`
names the selection and its status, and no `mesh` is returned.

`report` carries `ok`, `status` (`extruded` or `unresolved`), `direction`,
`origin`, `offset`, `tolerance`, optional `height`, `selectedFaces`,
`planePoint`, `planeNormal`, `minDistance`, `maxDistance`, `minCapDistance`,
`maxCapDistance`, `vertices`, `triangles`, `volume` and `message`.

## Example

The default export of `example/features/extrude-to-face.sculpt.ts` builds a
small inclined planar reference, selects its face and extrudes a 10 × 10
square profile to its infinite supporting plane with a signed setback. Change
the reference height, tilt or setback to move the plane; the `horizontal`
export uses the world-Z height form.

```sh
node bin/tsculpt.cjs compile example/features/extrude-to-face.sculpt.ts \
  --params '{"Reference height":12,"Tilt (degrees)":8,"Setback":2}' -o inclined.stl
node bin/tsculpt.cjs compile example/features/extrude-to-face.sculpt.ts \
  --export horizontal --params '{"Reference height":14,"Setback":1}' -o horizontal.stl
```

## See also

- [Persistent selection](./persistent-selection.md) — name and resolve planar faces.
- [Planar faces with holes](./planar-face-with-holes.md) — build the reference owner.
- [Benchmarks](./benchmarks.md) — parity protocol and the paired target extrusion fixtures.
