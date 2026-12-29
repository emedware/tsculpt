---
title: wall-draft
---

# Wall draft

`draftWalls(mesh, options)` (computed) or `draftMesh(mesh, options)` (concrete)
tilts selected planar walls about a neutral plane along a pull direction. It is
designed for molds, housings and mechanical parts that need draft or taper
while preserving mating dimensions on the neutral plane.

<<< @/demos/draft.sculpt.ts

<Demo name="draft" />

## API

```ts
import { box, draftWalls, v3 } from 'tsculpt'

const body = box({ radius: v3(15, 10, 8), center: v3(0, 0, 8) })
const walls = body.select('enclosure walls', {
  kind: 'face',
  predicate: (face) => Math.abs(face.normal[2]) < 0.1,
})
const { mesh, report } = await draftWalls(body, {
  selection: walls,
  pull: v3(0, 0, 1),
  neutral: v3(0, 0, 0),
  angle: (5 * Math.PI) / 180,
}).compute()
// report.ok, report.volume, report.walls, report.failedFace
```

`mesh.draft(options)` (or `mesh.draft(selection, options)`) is also available on
the computed `Mesh` facade; option fields (selection handles, pull, neutral,
angle, tolerance) may be computed values. The concrete form is `draftMesh`
(also exported as `draftWallsBase`); it accepts a concrete mesh and selection
handle(s) and returns synchronously.

- `selection` (or `walls`) names one or more face selection handles. Faces
  that are coplanar with the same outward normal are grouped as one wall.
  Edge and vertex handles, lost or ambiguous handles, and empty selections
  return `{ report }` with `ok: false` and no `mesh`.
- `pull` is the pull direction as a non-zero vector; default `[0, 0, 1]`.
  `neutral` is either a point on the neutral plane perpendicular to `pull`
  or a signed axial offset along the unit pull direction; default `[0, 0, 0]`.
- `angle` is the signable draft angle in radians; default `0`. At `angle: 0`
  the operation returns an unchanged copy with identical topology and
  selection resolution (no splitting or vertex movement). Positive angles
  tilt sections along `+pull` inward (opposite the wall's outward horizontal
  normal), so a part narrows toward the pull direction.
- `tolerance` defaults to `1e-9` times the mesh bounding-box diagonal and
  controls coplanar grouping, neutral-plane splitting and collapse detection.

## Geometry and report behavior

The neutral plane is the plane `dot(p - neutral, pull) = 0`. Edges crossing
that plane along the selected walls' connected incident-neighbor chain are
split conformingly (unrelated faces keep their topology), so the neutral
section stays fixed while sections at signed axial distance `t` move by
`-t * tan(angle) * normalize(n - (n·u)u)` (`n` = outward wall normal,
`u` = unit pull direction). Vertices shared with incident neighbors move with
the wall and retrim those neighbors along the shared edges. For a wall drafted
5 degrees over 20 mm, the neutral edge is fixed and its opposite edge moves by
`20 * tan(5 degrees)` mm.

Reversing `pull` flips the sign of `t` and therefore reverses the wall slope
while neutral-plane dimensions stay fixed. The assembled result must remain a
closed, manifold, consistently oriented solid with positive volume, no
degenerate faces and zero boundary/non-manifold edges.

When displacement collapses or inverts a wall or neighbor, produces
non-positive volume, or the selection cannot be resolved, `report.ok` is
`false`, `report.status` is `collapsed` or `unresolved`, `report.failedFace`
and `report.failedName` identify the offending face and selection, and no
modified mesh is returned. Malformed options (missing selection, zero pull,
non-finite angle or negative tolerance) throw, as do inputs that are not
closed manifold solids with positive volume. Inputs are never mutated.

`report` also carries `selectedFaces`, per-wall entries (`faces`, outward
`normal`, draft `direction`, `verticesMoved`), `vertices`, `triangles`,
`volume`, `minFaceArea`, `pull`, `neutral`, `angle` and `message`.

## Example

The default export of `example/features/draft.sculpt.ts` selects the four
vertical walls of a 30 × 20 × 16 enclosure and drafts them about the fixed
bottom neutral plane (`z = 0`) along `+z`. The `reversed` export keeps the same
neutral section and reverses the pull direction to show the opposite slope.

```sh
node bin/tsculpt.cjs compile example/features/draft.sculpt.ts \
  --params '{"Draft (degrees)":5}' -o draft.stl
node bin/tsculpt.cjs compile example/features/draft.sculpt.ts \
  --export reversed --params '{"Draft (degrees)":5}' -o reversed.stl
```

## See also

- [Persistent selection](./persistent-selection.md) — name wall faces and resolve them across edits.
- [Shells](./solid-shell.md) — hollow a solid before drafting its walls.
- [Benchmarks](./benchmarks.md) — parity protocol and the direct/public wall draft fixtures.
