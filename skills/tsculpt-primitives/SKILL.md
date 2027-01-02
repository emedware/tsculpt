---
name: tsculpt-primitives
description: "Choose tsculpt primitives, correct half-size or axis errors, and place or repeat geometry with vectors and transforms. Use for mirror, linear/grid/circular arrays, local frames (frame/place), and tessellation controls (grain, tolerance, angleTolerance, min/maxEdgeLength)."
---

# Size and position tsculpt solids

Look up signatures, option types, and methods in the local [tsculpt API reference](../tsculpt-modeling/api-reference.md).

## Primitive API

Import the constructors and `v3(x, y, z)` from `tsculpt`. The options below are optional. `center` defaults to `v3(0, 0, 0)` and `segments` defaults to automatic tessellation where supported. Dimensions use the model's units.

| Call | Dimensions and orientation |
| --- | --- |
| `box({ radius, center })` | `radius` is the half-size on each axis. A number makes a cube, and `v3(width / 2, depth / 2, height / 2)` makes a rectangular box. Default radius 1. |
| `box([a, b])` | Two opposite corners, each a `v3`. Useful when the design specifies bounds. |
| `sphere({ radius, center })` | A numeric radius makes a sphere. A `v3` supplies the three semiaxes of an ellipsoid. Default radius 1. |
| `cylinder({ radius, height, center, segments })` | Circular radius and full height along Z. Defaults to radius 1 and height 2. |
| `cone({ radius, height, center, segments })` | Base radius and full height along Z, with the tip at the upper end. Defaults to radius 1 and height 2. |
| `torus({ radius, thickness, center, segments, ringSegments })` | Ring in the XY plane. `radius` measures to the center of the tube and `thickness` is the tube radius. Defaults to 2 and 0.5. |

For a feature spanning `[a, b]` along one axis, use center `(a + b) / 2` and full extent `b - a`. A cylinder of height 10 resting on Z=0 uses `center: v3(0, 0, 5)`. Convert diameter inputs to radius at the input boundary.

Primitive option fields, `box` tuple corners, and transform/pattern/boolean operands may be concrete or deferred (`Computed`) values in the same expression. Return the resulting chain directly — viewer and CLI resolve it without author-side `.compute()` calls, mesh casts or execution caches. The `mesh`/`contour`/`vector` expression tags likewise return computed results (`Computed<AMesh>`/`Computed<AContour>`/`Computed<Vector>`) for concrete, promised, and computed interpolations, evaluate lazily, and reject computation on syntax/operand/result-type errors; resolve them explicitly with `.compute()` or `resolveComputable` in TypeScript. The concrete `v2`/`v3` template tags stay synchronous and dimension-checked.

## Placement

Keep the mesh returned by each transform. Use `.translate(v3(x, y, z))` for an offset. Use `.rotateX(angle)`, `.rotateY(angle)`, or `.rotateZ(angle)` with radians, or `.rotate(v3(x, y, z), angle)` for a custom axis. With the angle omitted, the vector's magnitude sets the angle and its direction sets the axis. Rotate about the local origin before translating to the desired position.

To repeat a feature N times at pitch p about zero, place index i at (i-(N-1)/2)*p by hand, or use the mesh patterns (copies include the original at offset 0): `linearArray(count, step)`, `gridArray(counts, spacing)`, and `circularArray(count, {axis, center, angle, mode})`. A full turn (default `angle = 2π`) spaces copies by `angle/count` with no duplicate at the end; a partial angle spaces 0..angle inclusive. All take `mode: 'union'` (default boolean union) or `'merge'` (concatenate without booleans, only for non-overlapping copies). `count` must be a positive integer; a count of 1 returns the mesh unchanged. Contours have the same patterns — `linearArray(count, step)`, `gridArray(counts, spacing)`, `circularArray(count, {center, angle})` on a 2D contour (default center origin, full-turn default `2π`) — but copies are always combined with the 2D contour boolean backend (union), with no `'merge'` mode.

Mirror with `mirror(normal, origin?)` across the plane through `origin` (default origin), or `mirrorX()/mirrorY()/mirrorZ()` for the coordinate planes through the origin — not through an offset plane: reflect a part spanning x=1..5 across x=1 with `mirror(v3(1,0,0), v3(1,0,0))`. Winding is restored so closed solids stay outward-facing and positive-volume; mirroring twice is the identity. A zero or non-finite normal throws, as does a non-finite origin (a zero/default origin is valid). Contours mirror over a 2D line with `mirror(axis, origin?)` — see [profiles](../tsculpt-profiles/SKILL.md).

For inclined or repeated placement use a local frame: `frame({origin, z, xHint})` builds an orthonormal frame (z normalized, xHint projected perpendicular to z; without xHint the least-aligned world axis is used, XYZ tie order; a hint parallel to z throws). Then `frame.place(mesh)`, `frame.point(p)`, `frame.direction(d)` (no translation), `frame.inverse()`, `frame.compose(other)` (applies `other` first), and `frame.mirror(...)` (negates a local `'x'|'y'|'z'` axis or reflects across a parent plane). `place` swaps winding once for a mirrored frame so volume stays positive. Compose/inverse to recover a placement instead of redoing trig by hand.

Set sampling before constructing geometry (later booleans inherit it): explicit per-shape `segments` always wins; otherwise generation controls apply — `grain` (baseline, default 0.5), `tolerance` (chordal deviation), `angleTolerance` (radians between samples), `minEdgeLength` (caps sample count), and `maxEdgeLength` (bounds sampled chords and adaptive-extrusion path samples; wins over `minEdgeLength`). The last four default to 0 = disabled, as are negative/non-finite values. Viewer generation controls apply to preview/dev evaluation only — CLI `compile` does not apply viewer settings, so a compiled export uses the sculpt's own defaults plus anything scoped in code. Scope overrides in code with the public `withGlobals(async () => { ... }, {grain, maxEdgeLength, ...})` (also exported from `'tsculpt'`): previous values are restored when the scope ends (nested `withGlobals` calls merge over the enclosing scope and restore on exit; under the Node CLI, concurrent top-level and nested scopes serialize correctly. Browser hosts lack async-local context: a standalone root supports ordinary public overrides entered synchronously or after an await directly at the generation entry, and same-parent siblings serialize; for deeper asynchronous overrides after a suspension use the immediate callback handle's `parent.withGlobals(...)` form, and independent hosts entering during a scope should use `withDiagnostics` or an unbound root wrapper), and return geometry or lazy `Computed` chains from `fn`; TSculpt hosts resolve returned geometry within the owning scope automatically so sampling uses those values without author-managed `.compute()` calls. Scoped work started during sculpt module initialization is tracked and awaited automatically by CLI, worker and Press hosts—including suspended scopes—so module-scope overrides need no top-level `await`. If a control seems ignored, look for an explicit `segments` first.

Here the foot spans Z=0..4 and the offset boss spans Z=3..12, giving one unit of overlap.

## Working example

Save as `src/part.sculpt.ts` in the project and run `npx tsculpt compile src/part.sculpt.ts -f stl -o part.stl`. Use a fresh filename when needed.

```ts
import { box, cylinder, union, v3 } from 'tsculpt'

export default function stand() {
  const foot = box({ radius: v3(16, 10, 2) }).translate(v3(0, 0, 2))
  const boss = cylinder({ radius: 5, height: 9, center: v3(8, 0, 7.5) })
  return union(foot, boss)
}
```
