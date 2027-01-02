---
title: solid-loft
---

# solid-loft

Build closed solids through an ordered list of placed 2D profiles, connecting corresponding section vertices and capping the ends, so multi-section shapes are expressed as profiles instead of hand-built mesh topology.

## How it works

### Solid loft through ordered sections

`loftSolid(sections, options?)` returns a closed, outward-oriented triangle mesh connecting the given sections in order. Each section places its 2D contour in 3D with `origin + u·xAxis + v·yAxis`, and consecutive sections connect matched boundary samples with side faces.

When two 10×10 squares are lofted 4 apart with parallel axes, the result has positive volume of 400, its bounds span the two sections, and `analyze()` reports `printable`.

When three sections with matching vertex counts have different origins and axes, every consecutive section pair is connected and the result is closed, consistently oriented and printable.

When `caps: false` is passed, the first and last sections have no cap faces and their boundary edges appear once each.

### Section correspondence and validation

loftSolid pairs equal counts by index and unequal counts automatically by default, support forced automatic or strict index matching and paired seam anchors, and preserve through holes matched by stable ID. Each section has one simple outer loop and the same set of hole IDs. Computed inputs resolve with the same semantics as concrete inputs.

When a square transitions to a shifted 96-point circle through a tilted hexagon, the capped result is printable, keeps every source boundary vertex and repeated evaluations choose identical seams.

When two bores swap list order while retaining IDs across three sections, each bore connects to its own ID and caps leave both passages open.

When the caller supplies missing hole IDs, crossed anchors, intersecting strips or unequal counts in strict index mode, the operation identifies the offending input and returns no partial geometry.

When zero or one section is passed, an error stating that lofting needs at least two sections is thrown.

When two sections with the same vertex count traverse their polygons in opposite directions, an error naming the winding inconsistency is thrown.

When a section has a non-finite origin, a zero-length axis, or axes that are not parallel to distinct directions, a descriptive error naming the section and the invalid frame field is thrown.

When two consecutive sections place every vertex of the same profile at the same position, an error naming the coincident section pair is thrown.

### Keyed explicit holes

Name holes with object keys, as in `holes: { inlet: { polygon } }`. Generated arrays such as `[{ id, polygon }]` also work. Each own enumerable string key supplies the hole id, so matching uses keys across sections regardless of declaration order and the matched passages stay open. Duplicate record keys collapse in JavaScript before evaluation; duplicate identified-array ids still throw.

Record values are payloads without `id`: empty keys, non-object payloads and inline `id` fields (even equal to the key) are rejected with section and key context. An empty record behaves like an empty array, and inherited properties never contribute. `LoftSection['holes']` is `readonly LoftHoleInput[] | NamedCollection<LoftHolePayload>` (also exported as `LoftHolesInput`); when reading an un-narrowed option field, narrow with `Array.isArray(holes)` before calling array methods.

Computed `loftSolid` resolves a whole computed holes collection, computed entries and computed loop fields with the same key rules. Both sections use the same keys, so the upper section can list the holes in reverse order.

```ts
import { loftSolid, square, v2, v3 } from 'tsculpt'

const ring = (cx: number) => [
  v2(cx - 1, -1),
  v2(cx + 1, -1),
  v2(cx + 1, 1),
  v2(cx - 1, 1),
]
const lower = {
  contour: square({ size: 20 }),
  origin: v3(0, 0, 0),
  xAxis: v3(1, 0, 0),
  yAxis: v3(0, 1, 0),
  holes: {
    inlet: { polygon: ring(-5) },
    outlet: { polygon: ring(5) },
  },
}
const upper = {
  ...lower,
  origin: v3(0, 0, 4),
  holes: {
    outlet: { polygon: ring(5) },
    inlet: { polygon: ring(-5) },
  },
}
const duct = loftSolid([lower, upper])
```

Both passages connect by key and produce the same volume as two identified arrays.

### Computed loft access

`loftSolid` is exported through the public API as a computed function so section contours and options may themselves be computed values, like other public constructors.

When `loftSolid` is called with computed contours and resolved options, the result is computed geometry that resolves to the lofted mesh.

## Square-to-circle: correspondence and seam placement

When sections have different vertex counts, `loftSolid` matches them automatically, but you can pin the correspondence with `anchors` — pairs of vertex indices, one per section. The worked example below is the `squareToCircle` export of the repository sculpt [`example/features/loft.sculpt.ts`](https://github.com/emedware/tsculpt/blob/main/example/features/loft.sculpt.ts): a 10-unit square flows into a tilted circle. Thirty-two segments put a circle vertex on each corner diagonal; anchoring each square corner to its diagonal circle vertex decides where the seam travels, and the twist control rotates every anchor around the circle without crossing strips. Equal counts pair by index; unequal counts without anchors are matched automatically (repeated evaluations choose identical seams).

```ts
import { type Decimal, circle, loftSolid, square, v3 } from 'tsculpt'

// Excerpt of the named `squareToCircle` export linked above; the linked
// file is the runnable source of record.
export function squareToCircle({
  /** Circle diameter */
  circleDiameter = 8 as Decimal<4, 12>,
  /** Circle tilt (degrees) */
  circleTilt = 12 as Decimal<-15, 15>,
  /** Seam twist (degrees) */
  twist = 0 as Decimal<0, 45>,
} = {}) {
  const segments = 32
  const step = segments / 4
  const base = (5 * segments) / 8
  const offset = Math.round((twist / 360) * segments)
  const anchors = [0, 1, 2, 3].map((corner) => ({
    a: corner,
    b: (base + offset + corner * step) % segments,
  }))
  const angle = (circleTilt * Math.PI) / 180
  return loftSolid(
    [
      { contour: square({ size: 10 }), origin: v3(0, 0, 0), xAxis: v3(1, 0, 0), yAxis: v3(0, 1, 0) },
      {
        contour: circle({ radius: circleDiameter / 2, segments }),
        origin: v3(0, 0, 6),
        xAxis: v3(1, 0, 0),
        yAxis: v3(0, Math.cos(angle), Math.sin(angle)),
      },
    ],
    { anchors },
  )
}
```

In the dev viewer, select the `squareToCircle` export. From a repository checkout with tsculpt available, export that same variant from the root:

```bash
npx tsculpt compile example/features/loft.sculpt.ts --export squareToCircle -o loft.stl
```

Every circle vertex is kept and each square corner joins its anchored circle vertex. Increase the twist to rotate the seam around the circle. The same file's `reducer` export shows hole IDs keeping two bores matched when upper sections list them in swapped order.

## Example

<<< @/demos/loft.sculpt.ts

<Demo name="loft" />

## See also

- [Getting started](./quickstart.md)
- [Branching lofts](./branching-lofts.md) — splits, merges and interior hole terminations.
