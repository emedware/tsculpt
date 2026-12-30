---
title: local-mesh-edits
---

# Local mesh edits

`localMeshEdit(options)` (computed), `localMeshEditBase(options)` (concrete,
async) and `mesh.localEdit(options)` rebuild only the region affected by a
feature edit. Dependencies seed the dirty face set; the region expands through
face adjacency until the replacement patch preserves every locked boundary
edge, then the patch is stitched into the original mesh. Untouched faces,
vertices and persistent selections survive, so editing one pocket does not
rebuild unrelated repeated features.

```ts
import { localMeshEdit } from 'tsculpt'

const edited = host.select('edited pocket', {
  kind: 'face',
  predicate: (face) => face.centroid[0] < 0, // one repeated pocket region
})

const { mesh, report } = await localMeshEdit({
  host,
  dependencies: edited,
  edit: (context) => {
    // context.patch contains only the dirty region (reindexed locally);
    // return replacement geometry that preserves every context.boundaryEdges
    // endpoint/edge and keeps the locked boundary samples in place.
    return buildEditedPatch(context)
  },
}).compute()
```

`mesh.localEdit({ dependencies, edit, ... })` is available on the computed
`Mesh` facade; option fields (`dependencies`, `tolerance`, `maxExpansion`,
`edit`, `rebuild`, `validate`) may be computed values.

## Options and defaults

- `host` is a mesh with `vectors` and `faces`. `dependencies` names the
  feature's face dependencies: an array of face indices and/or persistent face
  selection handles, one selection handle, or an object with `faces`,
  `selection` (handle or handles) and/or `predicate(face)`. All supplied
  sources are unioned; duplicate faces are deduplicated.
- `edit(context)` receives the local dirty-region `patch`, original `faces`,
  `localFaces`, `localToHostVertex`, locked `boundary` samples, `boundaryEdges`,
  `dependencyFaces`, `expansions`, `scope` (`local`, `expanded` or `full-mesh`)
  and `tolerance`. It returns either a replacement patch mesh directly or
  `{ mesh }` (sync or async).
- `tolerance` defaults to `max(1e-6, bounding diagonal × 1e-7)` and controls
  locked boundary matching and output stitching. Non-positive or non-finite
  values throw.
- `maxExpansion` limits adjacency-ring expansion when an edit crosses the
  original dirty boundary. It defaults to unlimited expansion up to the whole
  mesh; negative or non-integer values throw.
- `rebuild(context)` is an optional explicit validated full rebuild. It
  receives `{ host, dependencies, reason, tolerance }` and returns a full mesh.
- `validate` defaults to `true`; the merged result must keep the host's
  watertightness, manifoldness, orientation consistency, finite vertices,
  valid indices, positive volume and non-degenerate faces. Inputs are never
  mutated.

## Report and failure behavior

`report` carries `ok`, `status` (`applied`, `rebuilt`, `invalid` or
`unresolved`), `scope` (`local`, `expanded` or `full-mesh`), `fallback`
(`{ scope: 'full-mesh' | 'validated-rebuild', reason }` or `null`),
`dirtyFaces`, `dirtyFaceCount`, `replacedFaces`, `preservedFaces`,
`preservedVertices`, `boundaryVertices`, `preservedSelections`, `expanded`,
`expansions`, `tolerance` and `message`. Successful results also return
`mesh`; invalid or unresolved results return no partial `mesh`.

- A local result keeps the dirty region tight and reports `scope: 'local'`
  with `expansions: 0`. Persistent selection metadata is copied forward so
  handles on untouched geometry resolve; handles on replaced faces report an
  explicit `lost`/`ambiguous` diagnostic instead of redirecting.
- When the returned patch does not preserve the locked boundary edges (for
  example the feature grows across its original dirty boundary), the dirty
  region expands through edge-adjacent faces one ring at a time and `edit` is
  called again with the larger locked patch. A successful retry reports
  `scope: 'expanded'` and the expansion count.
- If the boundary still cannot be preserved after expansion reaches the whole
  mesh or `maxExpansion` is exhausted, the operation explicitly falls back to
  a full validated rebuild using `rebuild` when supplied (`fallback.scope:
  'validated-rebuild'`) or the `edit` callback on the whole mesh
  (`fallback.scope: 'full-mesh'`). The fallback reason is recorded; an invalid
  fallback returns `ok: false`, `status: 'invalid'` and no mesh.
- When dependencies cannot prove locality (lost or ambiguous selection,
  non-face selection, empty/out-of-range dependency set, predicate failure),
  `report.fallback` reports the full-mesh or validated-rebuild scope and
  reason. Missing/invalid options throw, while edit callback throws return
  `ok: false`, `status: 'unresolved'` without partial geometry.

## Example

The runnable demo is `example/features/local-edits.sculpt.ts`. It builds a
tiled plate with repeated pockets, selects one pocket and rebuilds only that
tile's top/bottom annuli and pocket wall when the diameter changes. The
default export reports rebuilt faces, preserved remote pocket resolution and
volume; the `fullRebuild` export builds the whole plate from the same
dimensions for comparison.

```sh
node bin/tsculpt.cjs compile example/features/local-edits.sculpt.ts \
  --params '{"Pocket diameter":8,"Remote pockets":2}' -o local-edits.stl
node bin/tsculpt.cjs compile example/features/local-edits.sculpt.ts \
  --export fullRebuild --params '{"Pocket diameter":8,"Remote pockets":2}' \
  -o full-rebuild.stl
```

See also: [Persistent selection](./persistent-selection.md),
[Surface sewing](./surface-sewing.md), and
[Benchmarks](./benchmarks.md).
