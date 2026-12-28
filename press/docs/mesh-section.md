---
title: mesh-section
---

# mesh-section

Slice a mesh with a plane and return the closed cross-section loops as a 2D contour in a deterministic plane frame.

## How it works

### Planar cross-section

`AMesh.section(normal, origin?)` returns a `Contour` in the plane's 2D frame containing every closed loop formed by the mesh–plane intersection; the frame is deterministic for a given normal.

When a cube of side 2 centered at the origin is sectioned with normal `(0, 0, 1)` through the origin, the result is one shape with a 4-vertex rectangle polygon whose area is 4.

When the same cube is sectioned with an origin offset within the cube, the result is a rectangle of the expected size.

When the plane does not intersect the mesh, the result is an empty contour.

### Nested loops and holes

Closed loops contained within another loop become holes of the enclosing shape with outer CCW and holes CW winding, while disjoint loops become separate shapes.

When a box with an inner box removed is sectioned through both, the result is one shape with one hole and triangulation succeeds.

When two disjoint boxes are sectioned by the same plane, the result has two shapes.

### Degenerate and open input

A zero-length or non-finite plane normal throws; coplanar faces do not emit degenerate segments; open chains from non-watertight meshes are omitted without throwing; the result contains no NaN vertices and every loop has at least 3 vertices. Sectioning terminates for any finite plane origin, including origins far from the mesh.

When a single triangle is sectioned by a plane crossing it, the result is an empty contour.

When `section(v3(0, 0, 0))` is called, a descriptive error is thrown.

When a triangle crossing the section plane is sectioned with a finite origin far from the mesh (for example `x = 1e20`), the call terminates and every returned vertex is finite.

When the section plane lies exactly on a cube face, no NaN vertices or zero-length loops are produced.

### Computed section access

`section` is exposed on the computed mesh facade and resolve to the same contour as the base method.

When `box({}).section(v3(0, 0, 1))` is called, the result is computed geometry that resolves to a rectangle contour.

## Try it

Slice a solid with a plane to inspect a cross-section: `section(normal, origin?)` returns the closed loops as a 2D contour in a deterministic plane frame. A contour alone is not renderable or exportable, so the snippet resolves the section and prints its triangulated area — a centered 2×2×2 cube sectioned by `(0,0,1)` gives one rectangle of area 4; nested loops become holes. A plane that misses the mesh returns an empty contour; a zero normal throws.

```ts
import { box, v3 } from 'tsculpt'

const solid = await box({ radius: v3(1, 1, 1) }).compute()
const outline = solid.section(v3(0, 0, 1)) // plain Contour on a resolved mesh
const triangles = await outline.triangulate()
const area = triangles.reduce((sum, [a, b, c]) => {
  const ab = [b.x - a.x, b.y - a.y]
  const ac = [c.x - a.x, c.y - a.y]
  return sum + Math.abs(ab[0] * ac[1] - ab[1] * ac[0]) / 2
}, 0)
console.log('section triangles:', triangles.length, 'area:', area)
```

Run it as a script (for example `npx tsx section.ts`) and observe `area: 4`. To export the result instead, extrude the resolved contour, for example `linearExtrude(outline, { height: 1 })` in a default-exported sculpt function.

## See also

- [Getting started](./quickstart.md)
