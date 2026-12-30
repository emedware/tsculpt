---
name: tsculpt-profiles
description: "Build tsculpt shapes from 2D contours: linear/rotational extrusion, twists, tapers, sweeps, guidedSweep(), contour loft(), solid loftSolid(), planarFace() with holes, Bézier/Catmull-Rom/B-spline curves, contour smooth/simplify/fillet/chamfer, mirror, and textContour()."
---

# Extrude and revolve tsculpt profiles

Look up signatures, option types, and methods in the local [tsculpt API reference](../tsculpt-modeling/api-reference.md).

Use `v2` for XY contours. Pass an options object to `linearExtrude`. Set `center: true` for symmetric Z placement. Add `scale: 0.7` for a smaller end or `twist: Math.PI / 2` for a quarter turn. Inspect intermediate sections for self-intersection.

For a turned part use profile X as radius and Y as axial position. Keep the profile on one side of the axis. Omit angle for a full turn or pass `{ angle: Math.PI }` for half. Compile the ring below with `-e ring`.

Curves shape a profile edge before extrusion: `bezier(points, options?)` is one cubic span (exactly 4 finite points; inner two steer); `catmullRom(points, options?)` passes through every point (open: ≥2 points and ≥1 segment per span; closed: ≥3 points); `bspline(points, options?)` is a smooth cubic guided by control points, passing through its first/last points when open (open: ≥4 points; closed: ≥3). Options are `{segments, closed}` — `segments` is a positive integer sample count (a Bézier with 8 has 9 vertices; closed loops wrap without duplicating the first vertex). They return computed contours usable directly in extrusions.

Clean or soften a sampled contour before extruding (all preserve winding — outer CCW, holes CW — and shape/hole counts, return new geometry, and keep source rings if a hole would escape its outer ring): `smooth(iterations)` Chaikin corner-cutting (vertex count ×2 per iteration; 0 = unchanged; non-integer/negative throws); `simplify(tolerance)` Douglas–Peucker (removes vertices within tolerance, ≥3 per ring, 0 = unchanged; negative/non-finite throws — keep tolerance well below the smallest feature); `chamfer(distance)` straight corner cuts and `fillet(radius, segments?)` tangent arcs, both clamped to half the shorter adjacent edge (0 = unchanged; negative/non-finite size or bad segments throws; fillet arcs sample by `segments` or `generation.grain`). Mirror a contour across a line with `mirror(axis, origin?)` (zero/non-finite axis throws). Repeat a contour with `linearArray(count, step)`, `gridArray(counts, spacing)` or `circularArray(count, {center, angle})` (2D step/center; full-turn default `2π` spaces by `angle/count`, partial angle inclusive; count 1 unchanged) — copies are combined by the 2D contour boolean backend, unlike mesh patterns there is no `'merge'` mode; see [primitives](../tsculpt-primitives/SKILL.md).

For lettering, `textContour(text, {font, size, align})` turns one line of caller-supplied TTF/OTF bytes (`ArrayBuffer`/`Uint8Array`, required) into a contour: baseline y=0, first pen at x=0, em scaled to `size` (default 1), `align: 'left'|'center'|'right'` shifts the line advance, glyph counters become holes. Empty/whitespace text returns an empty contour; newlines, missing glyphs, unparseable fonts, and non-positive size throw with no geometry. Supply real licensed font bytes (bundled/base64 or read in Node) — there is no default font. Then extrude it like any profile.

Distinguish three similarly named tools:

- `loft(polygon1, polygon2)` only builds a *contour function* between two 2D contours, for feeding `extrude({path, contour, caps:true})`. Align vertex order/count; it makes no solid by itself.
- `loftSolid(sections, options?)` directly returns a closed, capped mesh through ordered placed sections `{contour, origin, xAxis, yAxis, holes?, holeIds?}` (each section is `origin + u·xAxis + v·yAxis`; ≥2 sections, consistent winding, non-coincident consecutive sections). Equal vertex counts pair by index; unequal counts match automatically (`correspondence: 'auto'`, the default for unequal counts) unless `correspondence: 'index'` forces strict index pairing and rejects unequal counts. Pin seam placement with `anchors: [{a, b, pair?}]` (vertex index in each section of a pair). Through-holes match across sections by stable hole `id` (same set of ids per section), not list order; explicit `holes` accept either an identified array `[{ id, polygon }]` or a record keyed by id such as `{ inlet: { polygon: ... }, outlet: { polygon: ... } }`, where each record key supplies the id, values omit `id`, empty keys/non-object values/inline ids throw with section/key context, an empty record equals an empty array, and `LoftSection['holes']` is a union (`readonly LoftHoleInput[] | NamedCollection<LoftHolePayload>`) that narrows with `Array.isArray` before array methods. `caps: false` leaves an open strip.
- `planarFace({outer, holes?, normal?})` returns one oriented *open* patch from coplanar 3D loops (disjoint interior holes; every point in one plane — non-planar/touching/nested loops throw). Without `normal`, outer winding orients it. Use it to plate or stitch against neighbouring walls along shared boundary segments, not as a solid.
- `surfacePatch({boundaries, tangents?, segments?, tolerance?, angleTolerance?})` (or `surfacePatchBase`) joins two paired 3D chains as a ruled strip or four curves as a transfinite Coons boundary network; locked boundary samples survive refinement, `tangents` can project first interior samples onto an adjacent mesh's tangent plane (`surface`) or explicit inward `direction`, and `report.boundaryError`, `report.tangentError` and `report.cornerGaps` check tolerances without stretching misplaced corners. Use `ruledSurface`/`boundaryPatch` for the computed convenience forms.
- `nurbsCurve(controls, {degree?, knots?, weights?, segments?})` samples a rational 2D curve into a contour; `nurbsSurface({controls, degreeU?, degreeV?, knotsU?, knotsV?, weights?, segments?})` samples a rational `[u][v]` tensor-product control net into `{mesh, report}` with knot-span boundary samples shared and refined to generation tolerances. Knots must be non-decreasing and weights positive, finite and dimensionally matched; errors name the offending axis, knot index or weight index. Use the `*Base` forms for synchronous calls.

For a curved path, `sweep(t => v3(...))` produces a path frame function. For a ready solid with parallel-transport orientation, interpolated profile/twist stations and optional guide rails, use `guidedSweep({path, profile, profileStations?, twist?, guide?, anchor?, closed?, segments?})` (or `guidedSweepBase`); a guide crossing the path at a station throws naming the singular station and accepts `replacementDirection`, and closed loops take whole-turn twist only and share their seam ring. For changing sections without guide/transport control, feed `loft(...)` contours to `extrude({ path, contour, caps: true })` inside an async export, or use `loftSolid` above for a ready solid. Use resolved PolygonBase inputs for loft, align vertex order and counts, and check the seam and cap normals. Inspect the installed declarations before mixing computed contours with base types.

Contours and paths are sampled to vertices when constructed, and extrusions consume those vertices. Choose sampling density (`grain` or `segments`) before booleans or lofts; to refine a curved profile, lower `grain` (or pass `segments`) and recompile rather than expecting a later operation to resample it.

## Working example

Save as `src/part.sculpt.ts` in the project and run `npx tsculpt compile src/part.sculpt.ts -f stl -o part.stl`. Use a fresh filename when needed.

```ts
import { circle, linearExtrude, rotateExtrude, square, v2 } from 'tsculpt'

export default function bar() {
  return linearExtrude(square({ size: v2(12, 6) }), { height: 20, center: true })
}

export function ring() {
  return rotateExtrude(circle({ radius: 2, center: v2(8, 0) }), {})
}
```
