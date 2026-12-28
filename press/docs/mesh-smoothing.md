---
title: mesh-smoothing
---

# mesh-smoothing

Smooth mesh geometry with Laplacian vertex averaging while preserving face topology and optionally pinning open boundaries.

## How it works

### Laplacian smoothing

`AMesh.smooth(options)` moves each vertex toward the average of its edge-connected neighbours by `factor` per iteration and returns a new mesh with unchanged face topology; the input mesh is not mutated.

When a subdivided planar patch with an interior vertex is smoothed with default options, the interior vertex moves toward the average of its neighbours and the boundary vertices stay fixed.

When `factor` is 0, all vertex coordinates are unchanged.

When `iterations` is 0, the result has the same vertices and faces as the source.

When any mesh is smoothed, the face index list is unchanged and the input mesh's vertices are unchanged.

### Boundary handling

By default boundary vertices (incident to edges shared by exactly one face) remain fixed; with `boundary: 'smooth'` they is smoothed using their existing neighbours.

When an open planar patch is smoothed with default options, boundary vertices keep their original coordinates.

When a closed cube is smoothed with default options, every vertex moves inward, the mesh stays watertight and its volume decreases.

When a closed cube is smoothed with `boundary: 'smooth'`, boundary handling does not pin vertices and the mesh still has the same face count.

### Parameter validation

`factor` is a finite number in `[0, 1]` and `iterations` a non-negative integer; invalid values throw descriptive errors.

When `factor` is greater than 1 or negative, a descriptive error is thrown.

When `iterations` is negative or fractional, a descriptive error is thrown.

When `factor` is NaN or infinite, a descriptive error is thrown.

### Computed smoothing access

`smooth` is exposed on the computed mesh facade with the same behavior as the base mesh.

When `box({}).smooth({ iterations: 1 })` is called, the result is computed geometry that resolves to a mesh with the same face count.

## Try it

Smooth a noisy mesh by moving each vertex toward its neighbours' average. Factor 0 or 0 iterations leave the mesh unchanged; boundary vertices of open patches stay fixed unless `boundary: 'smooth'` is passed. The input is never mutated and face topology is unchanged.

```ts
import { box } from 'tsculpt'

export default function softenedBox() {
  return box({ radius: 2 }).smooth({ iterations: 2, factor: 0.5 })
}
```

Expect a closed mesh to shrink slightly and stay watertight; check with `analyze()`.

## See also

- [Getting started](./quickstart.md)
