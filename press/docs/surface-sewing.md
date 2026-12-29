---
title: surface-sewing
---

# Surface sewing

Build open surface patches separately, then join their coincident boundary
segments into one watertight solid without Boolean cuts. `sewSurfaces` indexes
open half-edges spatially, matches opposite boundary chains within an explicit
tolerance, splits longer edges at samples from the opposing side, and reuses one
ordered seam. It also validates edge incidence and winding without invoking CSG.

## API

```ts
import { sewSurfaces, sewSurfacesBase } from 'tsculpt'

const result = await sewSurfaces(panels, {
  tolerance: 1e-6,
  pairs: [[0, 1]],
  separate: [[2, 3]],
}).compute()
// result.mesh  - sewn MeshBase (inputs are never mutated)
// result.report - seams, gaps, overlaps, ambiguous, separated, boundaryEdges,
//                 unmatchedEdges, sewnEdges, ok, tolerance
```

- `tolerance` (default `1e-6`, model units) is the maximum distance between
  coincident boundary edges. A negative, non-numeric or non-finite value throws;
  only `undefined` (omitted) uses the default. Boundary edges further apart than
  this are preserved and reported as gaps.
- `pairs` (default `[]`) names explicit surface-index pairs `[a, b]` to resolve
  ambiguous seams where three or more surfaces claim the same seam. Entries must
  name two distinct known surface indices. Unresolved claims return every
  competing edge ID.
- `separate` (default `[]`) names surface-index pairs whose facing seams must
  stay unsewn even when they lie within tolerance. The requested gap and
  independent components survive and are listed in `report.separated`.
- Inputs are a non-empty array of triangle meshes. Each surface is validated for
  finite vertices, non-degenerate triangles, manifold interior edge incidence
  (at most two faces per edge) and consistent interior winding before sewing.
- `mesh.sew(others, options?)` is the method form (this mesh first), and
  `sewSurfacesBase` is the synchronous concrete form. Computed surface elements
  and computed option fields resolve through the computed `sewSurfaces` facade.

## Report and failure behavior

`report.seams` lists each ordered seam once per surface pair with its ordered
canonical vertices, length, `closed` flag, surfaces and input edge IDs. Boundary
edge IDs use the form `<surfaceIndex>:e<edgeIndex>`, numbered deterministically
from faces and local face edges (`0->1`, `1->2`, `2->0`) among edges that occur
once. `report.boundaryEdges` lists every input boundary edge with its ID and
endpoints.

- Unmatched boundary edges that cannot be paired within tolerance (including
  edges shorter than `tolerance`) appear in `report.gaps` and count toward
  `report.unmatchedEdges`.
- Coincident boundary edges with the same facing direction are reported in
  `report.overlaps` instead of being sewn.
- Seams claimed by three or more surfaces without a resolving `pairs` entry
  appear in `report.ambiguous` with all competing edge IDs.
- If any overlap or ambiguity remains, `report.ok` is `false` and the result
  mesh returns the input panels concatenated and untouched (no welding or
  partial sewing).
- With only gaps or marked-separate seams, `report.ok` is `true`: matched seams
  are sewn and unmatched edges stay open. Output vertex positions are canonical
  seam averages; inputs are never mutated.

## Try it

Sew six independently built panels whose lid edge is subdivided into unequal
samples into a watertight box:

```ts
import { planarFace, sewSurfaces, v3 } from 'tsculpt'

const s = 20
const p = (x: number, y: number, z: number) => v3(x, y, z)
const lid = [
  p(0, 0, s),
  p(s / 3, 0, s),
  p((2 * s) / 3, 0, s),
  p(s, 0, s),
  p(s, s, s),
  p(0, s, s),
]
const panels = [
  planarFace({ outer: [p(0, 0, 0), p(0, s, 0), p(s, s, 0), p(s, 0, 0)] }),
  planarFace({ outer: lid }),
  planarFace({ outer: [p(0, 0, 0), p(s, 0, 0), p(s, 0, s), p(0, 0, s)] }),
  planarFace({ outer: [p(0, s, 0), p(0, s, s), p(s, s, s), p(s, s, 0)] }),
  planarFace({ outer: [p(s, 0, 0), p(s, s, 0), p(s, s, s), p(s, 0, s)] }),
  planarFace({ outer: [p(0, 0, 0), p(0, 0, s), p(0, s, s), p(0, s, 0)] }),
]
const { mesh, report } = await sewSurfaces(panels, { tolerance: 1e-6 }).compute()
// mesh is printable, volume 8000, report.unmatchedEdges === 0
```

Runnable example: `example/features/stitching.sculpt.ts`, compiled headlessly
with:

```sh
node bin/tsculpt.cjs compile example/features/stitching.sculpt.ts \
  --params '{"Box size":20,"Lid segments":4}' -o stitched.stl
```

The example's `lid` export returns the open subdivided lid panel alone for
comparison with the sewn watertight box.

## See also

- [Planar faces with holes](./planar-face-with-holes.md) — build the oriented patches this sews.
- [Mesh validation](./mesh-validation.md) — inspect boundary, non-manifold and orientation counts.
- [Benchmarks](./benchmarks.md) — parity protocol and the direct/public sewing fixtures.
