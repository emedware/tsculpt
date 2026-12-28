---
title: mesh-normals
---

# mesh-normals

Expose per-face and per-vertex unit normals derived from mesh geometry so consumers can shade, export, smooth and analyze meshes.

## How it works

### Face normals

`AMesh.faceNormals()` returns one unit normal per face aligned with the face order and oriented by the face winding, with zero vectors for degenerate faces and no NaN or non-finite values.

When a unit cube is analyzed with `faceNormals()`, the result has one entry per face, every non-zero normal has length 1 and the normals match the six axis directions of the cube.

When a single face's vertex order is reversed, that face's normal is negated relative to the original.

When the mesh contains a zero-area face or a face with an out-of-range index, that face's normal is the zero vector and the method does not throw or return NaN.

### Vertex normals

`AMesh.vertexNormals()` returns one unit normal per vertex equal to the normalized area-weighted sum of incident face normals, with zero vectors for vertices with no incident faces or zero net normal.

When a cube's `vertexNormals()` are computed, each corner normal is unit length and points outward along the corner diagonal.

When two triangles form a flat plane, all vertex normals equal the plane normal.

When a vertex is not referenced by any face, its normal is the zero vector.

### Computed normal access

`faceNormals()` and `vertexNormals()` are exposed on computed mesh facades and return the same values as the base mesh.

When `box({}).faceNormals()` is called, the result is a computed value resolving to one unit normal per face.

## Try it

Ask a mesh for the normals consumers shade and analyze with: one unit normal per face (winding determines the sign; degenerate faces get zero vectors) and area-weighted unit normals per vertex. The public `box(...)` is a computed facade whose `faceNormals()`/`vertexNormals()` return computed values, so resolve the mesh first and print the concrete arrays.

```ts
import { box } from 'tsculpt'

const cube = await box({ radius: 1 }).compute()
const faceNormals = cube.faceNormals() // one per face, axis-aligned for a cube
const vertexNormals = cube.vertexNormals() // corner vertices point along diagonals
console.log(
  'face normals:', faceNormals.length, faceNormals[0],
  'vertex normals:', vertexNormals.length, vertexNormals[0],
)
```

Run it as a script (for example `npx tsx normals.ts`): a cube has 12 face normals and 8 vertex normals, each of unit length.

## See also

- [Getting started](./quickstart.md)
