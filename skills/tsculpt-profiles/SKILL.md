---
name: tsculpt-profiles
description: "Build tsculpt shapes from 2D contours, including linear and rotational extrusion, twists, tapers, sweeps and lofts."
---

# Extrude and revolve tsculpt profiles

Use `v2` for XY contours. Pass an options object to `linearExtrude`. Set `center: true` for symmetric Z placement. Add `scale: 0.7` for a smaller end or `twist: Math.PI / 2` for a quarter turn. Inspect intermediate sections for self-intersection.

For a turned part use profile X as radius and Y as axial position. Keep the profile on one side of the axis. Omit angle for a full turn or pass `{ angle: Math.PI }` for half. Compile the ring below with `-e ring`.

For a curved path, `sweep(t => v3(...))` produces a path frame function. For changing sections, `loft(polygon1, polygon2)` produces a contour function. Feed these to `extrude({ path, contour, caps: true })` inside an async export. Use resolved PolygonBase inputs for loft, align vertex order and counts, and check the seam and cap normals. Inspect the installed declarations before mixing computed contours with base types.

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
