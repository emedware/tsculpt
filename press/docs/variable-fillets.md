---
title: variable-fillets
---

# Variable-radius fillets

`mesh.fillet(stations, options?)` and `filletMesh(mesh, stations, options?)`
interpolate non-negative radius stations along selected feature-edge chains,
joining them with the same tangent arc strips and junction closures as uniform
solid fillets. Use it to blend a thin rib into a larger boss without building a
separate loft or sweep.

<<< @/demos/variable-fillet.sculpt.ts

<Demo name="variable-fillet" />

## API

For named stations, use object keys as shown below. For anonymous stations, pass an array such as `[{ at: 0, radius: 1 }]`. Generated arrays can also include an `id` on each entry.

```ts
import { box, v3 } from 'tsculpt'

const rib = box({ radius: v3(4, 8, 10), center: v3(0, 0, 10) })
const mesh = rib.fillet(
  {
    radiusStations: {
      base: { at: 0, radius: 1 },
      mid: { at: 10, radius: 2 },
      tip: { at: 20, radius: 3 },
    },
    segments: 4,
    predicate: (edge) => edge.midpoint[0] > 3.99 && edge.midpoint[1] > 7.99,
  }
)
```

Named stations use object keys as their IDs and `{ at, radius }` values. Anonymous arrays also accept `{ id?, at, radius }` entries.

- `at` is a finite non-negative distance measured by arc length along the
  selected chain from its start. For an open chain, the start is the
  lexicographically lowest-coordinate endpoint; for a closed loop it is the
  lowest-coordinate vertex and distances wrap around the loop. On branched
  selections, a vertex's distance is its shortest arc distance from that root,
  so every selected edge incident to a junction shares one radius there.
- `radius` must be finite and non-negative. Radius is interpolated linearly
  between stations and held constant beyond the first and last station on an
  open chain.
- `id` is optional and defaults to `station[<index>]`. IDs are used in
  conflict and failure messages.

Stations may also be passed through `options.radiusStations` (or the `stations`
alias), and a first-argument options object with `radiusStations` is accepted.
When both a uniform radius and stations are passed, the stations define the
profile. Selecting all edges with an empty station list falls back to the
uniform radius.

`segments` controls the arc sampling as in uniform fillets; when omitted it is
derived from `generation.grain` and the largest station radius. Stations that
fall inside a selected edge subdivide that edge adaptively so the tangent rails
follow the piecewise-linear profile. The computed `Mesh` facade exposes the
same call and resolves option fields such as `radiusStations` and `edges`.

### Keyed station records

Both `options.radiusStations` and its `stations` alias (including a first-argument options object) accept a record keyed by station id alongside the positional station array. Record values are `{ at, radius }` payloads without `id`: each own enumerable key supplies the id, so declaration order is irrelevant and reversed distances sort the same way as the array form. Empty keys, non-object payloads and inline `id` fields (even equal to the key) are rejected with collection and key context; an empty record behaves like an empty array and falls back to the uniform radius; inherited properties never contribute. Conflict and collision diagnostics name the record keys.

The option type is `NamedOrAnonymousCollection<RadiusStationPayload>`, where `RadiusStationPayload` has `at` and `radius`; positional `{ id?, at, radius }[]` arrays still satisfy the union. When reading an un-narrowed station option, narrow with `Array.isArray(stations)` before calling array methods.

```ts
const stations = {
  base: { at: 0, radius: 1 },
  tip: { at: 10, radius: 3 },
}
const rounded = box({ radius: 5 }).fillet(1, {
  radiusStations: stations, // or stations: stations
  segments: 4,
})
```

## Geometry and failure behavior

At each cross-section the strip solves the existing tangent-arc construction
with the interpolated radius, so a straight chain from radius 1 to 3 has
midpoint radius 2 within sampling tolerance and ends that meet the specified
radii. At a three-edge junction the shared vertex distance gives every
incident selected edge the same vertex radius before the junction trim is
closed, so strips meet without holes or inverted triangles. Unselected edges
stay sharp, face winding is preserved, and the reported solid remains closed,
manifold, oriented and printable.

The operation validates conflict, finite/non-negative values and colliding
trim envelopes before replacing selected faces:

- Two stations at the same distance with different radii throw
  `conflicting radius stations "<id1>" and "<id2>" at distance <d> (...)`,
  naming both station IDs. On a closed loop, stations that wrap to the same
  position conflict the same way. Duplicate stations with equal radii are
  deduplicated.
- Negative or non-finite distances/radii throw a message naming the station ID.
- A requested profile whose trims collide throws a message naming the
  offending edge, facet and the station IDs, leaving the input mesh unchanged.
  Unlike uniform fillets, an infeasible station profile is rejected rather
  than silently clamped.
- Unknown selection edges and non-solid inputs throw the same errors as
  uniform `fillet`, and an all-zero profile returns an unchanged copy.

## Example

The default export of `example/features/variable-fillet.sculpt.ts` rounds one
vertical corner of an 8 × 16 × 20 rib from radius 1 at the base to radius 3 at
the tip with a midpoint station. The `junction` export selects all cube edges
with a station at the distance-10 three-edge junctions to inspect the shared
corner trims.

```sh
node bin/tsculpt.cjs compile example/features/variable-fillet.sculpt.ts \
  --params '{"Base radius":1,"Tip radius":3,"Arc segments":4}' -o rib.stl
node bin/tsculpt.cjs compile example/features/variable-fillet.sculpt.ts \
  --export junction --params '{"Corner radius":1.5,"Arc segments":4}' -o junction.stl
```

## See also

- [Solid edge treatments](./solid-fillet-chamfer.md) — uniform fillets, chamfers, selection and junction rules.
- [Persistent selection](./persistent-selection.md) — named edge selections that survive edits.
