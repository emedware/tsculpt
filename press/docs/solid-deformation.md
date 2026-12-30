---
title: solid-deformation
---

# Solid deformation

`deformSolid(mesh, options)` (computed) and `deformSolidBase(mesh, options)` /
`deformMesh(mesh, options)` (concrete) parametrically bend, twist and map a
complete solid in a chosen local frame over a bounded axial interval. The
operation works on finished parts, keeping shared vertices single and the
surface closed.

<<< @/demos/deformation.sculpt.ts

<Demo name="deformation" />

## API

```ts
import { box, deform, deformSolid, frame, v3 } from 'tsculpt'

const part = box({ radius: v3(12, 6, 4), center: v3(0, 0, 4) })
const { mesh, report } = await deformSolid(part, {
  frame: frame({ origin: v3(0, 0, 0), z: v3(0, 0, 1) }),
  from: 0,
  to: 8,
  bendRadius: 60,
  twistAngle: Math.PI / 6,
  map: (point, context) => v3(point.x * (1 - 0.25 * context.t), point.y, point.z),
}).compute()
// report.ok, report.volume, report.refinedEdges, report.collapsedFaces, report.failedFaces
```

- `frame` selects the local frame; its `z` axis is the axial direction and the
  default is the identity frame. `from` and `to` bound the active axial
  interval in local `z`; the default is the mesh's local `z` extent and they
  must satisfy `from < to`. `interval: [from, to]` is accepted as an alias.
- `bendRadius` (alias `bend`) is a signed radius in local units; `0` disables
  bending. Positive radii bend the local cross-section toward local `+Y`,
  negative radii toward `-Y`. `twistAngle` (alias `twist`) is the total twist
  in radians across the interval, rotating about local `Z`; `0` disables
  twisting.
- `map` is an optional `(point, context) => point` callback applied after bend
  and twist in the frame's local coordinates. `point` is the frame-local
  point after bend and twist; `context` carries `source`, `local`, `world`,
  `t` (the clamped axial parameter in `[0, 1]`), `axial`, `interval` and the
  frame. Returning a frame-local point maps back to world through the frame.
- `maxEdgeLength` sets the axial refinement span explicitly; `segments` sets
  an explicit axial segment count used to derive it. Without either, bend and
  twist derive the refinement span from the sweep angle and the global
  `generation.tolerance`, `angleTolerance`, `maxEdgeLength` and
  `minEdgeLength` controls. Only axial edges crossing the active interval are
  refined (they split at `from` and `to` first, then at interior midpoints);
  constant-Z cross-section edges and geometry wholly outside the interval are
  left untouched. A map-only deformation keeps the input topology unless an
  explicit refinement option is given.
- `tolerance` defaults to `max(1e-9, bounding-diagonal × 1e-9)` and controls
  collapse and collision checks. `validate` (default `true`) enables the
  non-adjacent triangle-collision check; orientation, watertightness and
  manifoldness are always validated, so `validate: false` cannot return an
  inverted or non-solid mesh.

`mesh.deform(options)` is available on the computed `Mesh` facade. The
computed `deformSolid` facade, `deform` alias and method resolve computed
meshes and computed option fields, including a computed frame, radius, angle,
refinement options or map. Inputs are never mutated.

## Geometry and report behavior

Vertices are mapped once in the selected frame. Long axial edges whose Z range
intersects the active interval are subdivided conformingly before bend or
twist, splitting shared seam edges once across all incident faces (at the
`from`/`to` boundaries first, then at midpoint samples), so the surface samples
the curved deformation and remains closed. Constant-Z cross-section edges and
geometry wholly outside the interval stay untouched. Points below `from` keep
the start frame (identity); points above `to` carry the end frame rigidly.
Bend rotates the cross-section about local `X` on the arc of `bendRadius`;
twist rotates the cross-section about local `Z` by `twistAngle` times the
clamped axial parameter; the custom map then receives the frame-local point
after bend and twist.

The result is validated as a closed, manifold, consistently oriented solid
with positive volume, no degenerate faces and zero boundary or non-manifold
edges. Non-adjacent triangles are checked for collisions. On success
`report` contains `ok`, `status: 'deformed'`, the frame, interval, bend
radius, twist angle, vertex/triangle counts, `originalVertices`,
`originalTriangles`, `refinedVertices`, `refinedFaces`, `refinedEdges`,
`volume`, `minFaceArea`, empty `collapsedFaces` / `failedFaces` /
`collisionPairs` / `selfIntersectingFaces` and a message.

When a mapping collapses faces to zero area, produces non-finite vertices,
inverts orientation or causes non-adjacent faces to collide, `report.ok` is
`false`, `mesh` is omitted, the input is unchanged, and `report.status` is
`collapsed`, `invalid`, `orientation` or `collision`. `collapsedFaces` lists
the zero-area input faces in face order; `failedFaces` lists every affected
input face (including colliding faces); `collisionPairs` lists distinct
offending non-adjacent input face pairs (`a < b`); `selfIntersectingFaces`
lists input faces whose own refined triangles collide, without fabricating
`[i, i]` pairs (both single-face self-intersections and face pairs still set
`status: 'collision'` and appear in `failedFaces`). Those indices always refer
to the original input mesh faces, even when refinement split them into more
triangles (the report also carries `originalTriangles`, refined `triangles`
and `refinedFaces`). Malformed options (non-finite radius or angle,
non-positive `maxEdgeLength`, non-positive-integer `segments`, negative
tolerance, invalid frame or map return shape, `from >= to`) throw, as do
inputs that are not closed manifold solids with positive volume.

## Example

The default export of `example/features/deformation.sculpt.ts` bends, twists
and tapers a 24 × 12 × 8 finished bar about its fixed base. The `bend`,
`twist` and `custom` exports isolate the bend radius, twist angle and custom
point map respectively.

```sh
node bin/tsculpt.cjs compile example/features/deformation.sculpt.ts \
  --params '{"Bend radius":60,"Twist (degrees)":30}' -o deformed.stl
node bin/tsculpt.cjs compile example/features/deformation.sculpt.ts \
  --export twist --params '{"Twist (degrees)":90}' -o twisted.stl
```

## See also

- [Local coordinate frames](./local-coordinate-frames.md) — choose the frame whose `z` axis is the axial direction.
- [Wall draft](./wall-draft.md) — tilt selected planar walls while keeping a neutral section fixed.
- [Benchmarks](./benchmarks.md) — parity protocol and the direct/public solid-deformation fixtures.
