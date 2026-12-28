---
title: mesh-projection
---

# mesh-projection

Projection can return the union of mesh triangles projected into the requested plane frame as a contour.

## From footprint to plate: projection, then thickening

Projection answers "what footprint does this solid cast?" — `project(normal)` returns the union of its triangles projected into the plane frame perpendicular to `normal`, as a contour, with no duplicate regions. Thickening answers the follow-up "give that flat shape a wall": `thicken(thickness)` turns a supported planar open patch into a closed solid whose two sides are separated along the normal, with rim walls preserving holes. The example below combines both steps: it projects an L-bracket onto an inclined plane, lays the footprint flat, and thickens it into a 2-unit plate. It is adapted from the repository sculpt [`example/features/projection.sculpt.ts`](https://github.com/emedware/tsculpt/blob/main/example/features/projection.sculpt.ts); the interactive demo on this page is the press-owned copy of the same workflow.

```ts
import { ContourBase, MeshBase, linearExtrude, v2, v3 } from 'tsculpt'

export async function plate({ tilt = 30, thickness = 2 } = {}) {
  const bracket = linearExtrude(
    ContourBase.from([v2(0, 0), v2(30, 0), v2(30, 8), v2(8, 8), v2(8, 24), v2(0, 24)]),
    { height: 6 },
  )
  const angle = (tilt * Math.PI) / 180
  const normal = v3(0, -Math.sin(angle), Math.cos(angle))
  // Step 1 (projection): the inclined footprint as a 2D contour.
  const footprint = await bracket.project(normal).compute()
  // Step 2 (thickening): lay the triangulated footprint flat and thicken it.
  const triangles = await footprint.triangulate()
  const flat = new MeshBase(
    triangles.map(([a, b, c]) => [v3(a.x, a.y, 0), v3(b.x, b.y, 0), v3(c.x, c.y, 0)]),
  )
  return flat.thicken(thickness)
}
```

Save the snippet as `src/parts/footprint.sculpt.ts` and select the `plate` export in the dev viewer, or compile it:

```bash
npx tsculpt compile src/parts/footprint.sculpt.ts --export plate -o footprint.stl
```

In this workflow, step 1 yields the L-shaped footprint in the inclined plane frame (use it to measure or lay out a mating part); step 2 yields a flat plate of the requested thickness with the L outline.

<<< @/demos/projection-plate.sculpt.ts

<Demo name="projection-plate" />

## How it works

### Orthographic mesh projection

Projection returns the union of mesh triangles projected into the requested plane frame as a contour.

When a box is projected onto a plane parallel to a face, the contour is that face’s footprint without duplicate regions.

## See also

- [Getting started](./quickstart.md)
