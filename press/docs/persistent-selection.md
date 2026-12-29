---
title: persistent-selection
translationPending: true
---

# Persistent face, edge and vertex selection

Name faces, edges and vertices in sculpt code and keep those references
across parameter edits, placement, triangulation and mesh edits. A handle
carries its source name, operation lineage and a snapshot of the selected
elements. Resolving it returns the matching elements on the new mesh, or an
explicit `lost` or `ambiguous` result instead of silently picking something
else.

## Naming and resolving

`mesh.select(name, criteria, options?)` names a selection on a concrete or
computed mesh and returns a `SelectionHandle`. `resolveSelection(mesh,
handle, options?)` (or `mesh.resolveSelection(handle, options?)`) resolves it
against another mesh. The synchronous base forms are `nameSelectionBase` and
`resolveSelectionBase`; named helpers `selectFace`, `selectEdge` and
`selectVertex` accept a shorthand index/edge or a full criteria object.

```ts
import { box, cylinder, resolveSelection, v3 } from 'tsculpt'

const coarse = cylinder({ radius: 10, height: 6, segments: 8 })
const rim = coarse.select('top rim', {
  kind: 'edge',
  at: v3(9.24, 3.83, 3), // any point on the upper rim edge
  tolerance: 1,
  loop: true, // expand the seed edge to its boundary loop
})

const fine = cylinder({ radius: 10, height: 6, segments: 16 })
const result = await resolveSelection(fine, rim).compute()
// result.status === 'resolved'
// result.edges.length === 16 — the fine mesh's actual rim edges
```

- **Faces** use `{ kind: 'face', index }`, `indices`, a centroid `at`,
  `normal`, or a `predicate` receiving `{ index, indices, points, normal,
  centroid, area }`.
- **Edges** use `{ kind: 'edge', edges: [[a, b], …] }`, a point `at` near an
  edge, or a `predicate` receiving `{ index, a, b, points, midpoint, length,
  faces }`. With `loop: true`, the seed edge expands to a closed or open
  boundary loop of a connected smooth face region (a 30° normal cone) or a
  mesh boundary. If several loops contain the seed, the unique loop with the
  most edges is chosen; pass `normal` to choose a facet/region orientation
  when the loops tie, otherwise naming throws as ambiguous.
- **Vertices** use `{ kind: 'vertex', index }`, `indices`, a point `at`, or a
  `predicate` receiving `{ index, point }`.
- `tolerance` defaults to `1e-6` model units. It is the distance allowed when
  naming by `at`, when matching a moved element, and when disambiguating
  candidates by position.

## Resolution, lineage and diagnostics

`resolveSelection` returns a `SelectionResult`:

- `status: 'resolved'` — `edges`, `faces`, `vertices` and `points` describe
  the single resolved selection. For an edge loop, `loop: true` and `closed`
  are set and the vertices/edges are ordered around the loop.
- `status: 'ambiguous'` — `candidates` lists every indistinguishable match
  (for example, a face split into two descendants, or two identical loops
  that position cannot separate within `tolerance`). Nothing is chosen.
- `status: 'lost'` — no candidate matches; `candidates` is empty. A lost
  reference is never redirected to a nearby element.

Resolution uses topology and lineage first. A source loop is matched by
closedness, orientation and shape (perimeter/area); a face is matched by
normal, plane and full-descendant area coverage; a vertex/edge is matched by
position within tolerance. When multiple candidates remain tied, position is
used only to pick one that lies within the stated `tolerance`; if zero or
more than one candidate lies within tolerance the result is `ambiguous`.

Selection metadata propagates through placement (`frame.place`), transforms
(`translate`, `scale`, `rotate`, `transform`), `mirror`, `map`, `subdivide`,
`decimate`, `cutByPlane`, `chamfer`, `fillet` and `shell`, appending a
`SelectionLineageStep` such as `{ operation: 'place', … }` to the handle and
result lineage. Operations on meshes that did not carry selection metadata
still resolve by geometry and topology.

## Failure behavior

Naming throws before mutating anything when the name is empty, `tolerance`
is not a finite non-negative number, an explicit index/edge is out of range,
criteria are missing, a point `at` matches no element or several
indistinguishable elements, or loop expansion finds no loop / cannot break a
tie. Resolution does not throw for an unresolved reference: it reports
`lost` or `ambiguous` with candidates and a diagnostic `message`. Invalid
resolution tolerances still throw.

## Try it

<<< @/demos/selection.sculpt.ts

<Demo name="selection" />

Runnable example: `example/features/selection.sculpt.ts`. Its default export
names an 8-segment cylinder's top rim, resolves it on a body controlled by
`Rim segments`, and attaches a flange sized from the resolved rim. The
`trimmed` export trims away a named top vertex and reports the lost reference.

```sh
node bin/tsculpt.cjs compile example/features/selection.sculpt.ts \
  --params '{"Rim segments":16,"Flange thickness":1}' -o selection.stl
node bin/tsculpt.cjs compile example/features/selection.sculpt.ts \
  --export trimmed --params '{"Trim depth":4}' -o selection-trimmed.stl
```

## See also

- [Benchmarks](./benchmarks.md) — parity protocol and the `persistent-selection-direct` / `persistent-selection-public` fixtures.
- [Surface sewing](./surface-sewing.md) — stable boundary and seam references for open panels.
- [Local coordinate frames](./local-coordinate-frames.md) — placement that carries selection metadata.
