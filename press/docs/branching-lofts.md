---
title: branching-lofts
---

# Branching lofts

`loftSolid` can change topology between sections: one loop may split into
several, several may merge into one, and hole loops may start or stop inside
the solid. Loop ids and explicit topology events connect the stations; no
hand-built triangles are needed.

<<< @/demos/branching-loft.sculpt.ts

<Demo name="branching-loft" />

## API

```ts
import { loftSolid, loftSolidBase, square, v2, v3 } from 'tsculpt'

const inlet = {
  contour: square({ size: 16 }),
  loopId: 'inlet',
  origin: v3(0, 0, 0),
  xAxis: v3(1, 0, 0),
  yAxis: v3(0, 1, 0),
  holes: { 'inlet-bore': { contour: square({ size: 4 }) } },
}
const outlets = {
  loops: {
    left: { contour: square({ size: 8, center: v2(-5, 0) }) },
    'left-bore': { role: 'hole' as const, parent: 'left', contour: square({ size: 2, center: v2(-5, 0) }) },
    right: { contour: square({ size: 8, center: v2(5, 0) }) },
    'right-bore': { role: 'hole' as const, parent: 'right', contour: square({ size: 2, center: v2(5, 0) }) },
  },
  origin: v3(0, 0, 4),
  xAxis: v3(1, 0, 0),
  yAxis: v3(0, 1, 0),
}
const duct = loftSolid([inlet, outlets], {
  events: [
    { kind: 'split', pair: 0, from: 'inlet', to: ['left', 'right'] },
    { kind: 'split', pair: 0, from: 'inlet-bore', to: ['left-bore', 'right-bore'] },
  ],
})
```

- **Single outer loop.** Use `contour` and name the outer loop with `loopId`
  (default `'outer'`). The split event uses this name to refer to the inlet.
  For `holes`, use object keys as IDs and omit `id` from each value.
  [Identified arrays](./solid-loft.md) also work.
- **Multiple outer loops.** Use a `loops` object keyed by loop ID. The keys supply the names used by `parent` and events. Omit `id` inside each value. Generated arrays of entries with inline IDs also work. Each loop has a `role`
  (`'outer'` default, or `'hole'`) and a loop payload (`contour`, `polygon`,
  `points` or `ring`). A hole names its containing outer loop with `parent`
  when a section has several outers; a single outer is the default parent.
- **Events** are keyed by loop ids between sections:
  - `{ kind: 'split', pair, from, to: [childIds] }` — one loop in the lower
    section becomes two or more loops in the upper section.
  - `{ kind: 'merge', pair, from: [parentIds], to }` — two or more loops in the
    lower section become one loop in the upper section.
  - `{ kind: 'hole-start', pair, loop }` — a hole loop appears in the upper
    section and is sealed at that station.
  - `{ kind: 'hole-stop', pair, loop }` — a hole loop ends at the lower section
    and is sealed at that station.
  `pair` is the zero-based section-pair index (`pair` connects sections `pair`
  and `pair + 1`). It may be omitted when the referenced loop ids occur at a
  single transition; otherwise an explicit `pair` is required.
- **Defaults**: `caps` defaults to `true`; the first and last section are capped
  (outer caps leave through-hole passages open). Loops without events continue
  one-to-one by id, with the same automatic/index correspondence and seam
  anchors as ordinary `loftSolid`. Holes that start or end between sections are
  sealed by caps at their termination stations, so a terminated hole and a
  later different hole stay separate without a connecting tunnel.
- **Computed facade**: the public `loftSolid` resolves computed loop payloads,
  computed `loops`, computed event arrays and computed options with the same
  semantics as concrete inputs. `loftSolidBase` is the eager form.
- **Failure behavior**: topology is validated before any mesh data is built.
  A loop that appears without a split or hole-start event, disappears without
  a merge or hole-stop event, an event naming a missing or ambiguous loop, or
  a conflicting event reference throws a `LoftTopologyError` whose message
  names the topology event and the unmatched loop id (`error.pair`,
  `error.event`, `error.unmatchedLoops`). Section-definition errors — such as
  an invalid role, a missing or multi-outer hole parent, combining `loops`
  with `contour`/`holes`, or an event whose section pair cannot be inferred —
  throw a descriptive `Error` without those structured fields. As with
  ordinary lofts, sections must progress along their frame normals, keep
  consistent winding, and produce a manifold, consistently oriented,
  non-self-intersecting mesh.

## Example

The default export of `example/features/branching-loft.sculpt.ts` splits a
hollow square inlet into two hollow outlets; change **Outlet offset** and
**Bore size** to move the branches and resize their bores. Its `sealedPassage`
export starts and stops two separate blind cavities between section stations.

```sh
node bin/tsculpt.cjs compile example/features/branching-loft.sculpt.ts \
  --params '{"Outlet offset":5.5,"Bore size":2}' -o branch.stl
node bin/tsculpt.cjs compile example/features/branching-loft.sculpt.ts \
  --export sealedPassage --params '{"Cavity diameter":4}' -o sealed.stl
```

## See also

- [Lofting solids](./solid-loft.md) — sections, seams, holes and correspondence.
- [Benchmarks](./benchmarks.md) — paired direct/public branching-loft fixtures.
