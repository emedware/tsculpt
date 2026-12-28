---
title: mirror
---

# mirror

Reflect 2D contours and 3D meshes across a plane or line while keeping the result valid for downstream boolean, extrusion and analysis operations.

## How it works

### Mesh mirroring

`AMesh.mirror(normal, origin?)` reflects every vertex across the plane through `origin` (default origin) with the given `normal`, preserve distances and vertex/face counts, and restore face winding so mirrored closed solids stay outward-facing.

When a cube centered at the origin is mirrored with normal `(1, 0, 0)` and no origin, vertex x coordinates are negated, surface area and volume magnitude are unchanged, signed volume is positive and `analyze()` reports `printable`.

When a cube is mirrored across the plane through `(1, 0, 0)` with normal `(1, 0, 0)`, every vertex is reflected around `x = 1` and the result stays printable.

When the same mirror is applied twice, every vertex matches the original within numerical tolerance.

When a closed solid is mirrored, face winding is reversed relative to the reflection and `analyze()` reports consistent orientation and positive signed volume.

When a triangle whose vertices lie on the epsilon grid is mirrored across an oblique plane that maps two reflected vertices into the same epsilon cell, the mirrored mesh still has three vertices and its single face.

### Axis-aligned mesh mirrors

`AMesh.mirrorX()`, `mirrorY()` and `mirrorZ()` mirrors across the coordinate planes `x = 0`, `y = 0` and `z = 0` respectively.

When the same mesh is mirrored with `mirrorX()` and with `mirror(v3(1, 0, 0))`, both results have identical vertices and faces.

### Invalid mesh mirror input

A zero-length or non-finite plane normal is rejected with a descriptive error and does not produce NaN or infinite coordinates.

When `mirror(v3(0, 0, 0))` is called, an error naming the mirror normal is thrown.

When `mirror(v3(Number.NaN, 0, 0))` is called, an error is thrown and no geometry is returned.

### Contour mirroring

`AContour.mirror(axis, origin?)` reflects every contour vertex across the line through `origin` (default origin) in direction `axis`, preserving shape and hole structure and restoring winding (outer polygon CCW, holes CW).

When a square contour is mirrored across the Y axis, x coordinates are negated, the outer polygon keeps CCW winding and triangulation succeeds.

When a contour with a hole is mirrored, the hole stays inside the outer polygon and triangulation produces the same triangle count as the source.

When `mirror(v2(0, 0))` is called on a contour, an error naming the mirror axis is thrown.

### Computed mirror access

The computed `Mesh` and `Contour` facades expose `mirror` (and `mirrorX()`, `mirrorY()`, `mirrorZ()` for meshes) with the same behavior as the base classes.

When `box({}).mirrorX()` is called on a public mesh constructor result, the result is computed geometry that resolves to a mirrored mesh.

When `square({ size: 2 }).mirror(v2(0, 1))` is called, the result is computed geometry that resolves to the mirrored contour.

## Try it

Mirror a part across a plane to make the matching left/right half. `mirror(normal, origin?)` reflects across the plane through `origin`; `mirrorX/Y/Z` are the coordinate-plane shortcuts. Mirroring twice is the identity, and winding is restored so the result stays printable.

```ts
import { box, union, v3 } from 'tsculpt'

export default function mirroredPair() {
  const rightHalf = box({ radius: v3(2, 1, 1), center: v3(3, 0, 0) }) // x from 1 to 5
  // Reflecting the right half across the plane x = 1 lands its copy at
  // x from -3 to 1, touching the original along x = 1. (mirrorX() alone
  // would reflect across x = 0 instead, giving x from -5 to -1.)
  const leftHalf = rightHalf.mirror(v3(1, 0, 0), v3(1, 0, 0))
  return union(rightHalf, leftHalf)
}
```

The pair is symmetric about the plane x = 1: together the halves span x from -3 to 5, they touch along x = 1, and the union's volume is the sum of the two halves.

## See also

- [Getting started](./quickstart.md)
