---
title: mesh-subdivision
---

# mesh-subdivision

Subdivision can refine supported triangle meshes while retaining connectivity and boundary loops.

## How it works

### Triangle mesh subdivision

Subdivision refines supported triangle meshes while retaining connectivity and boundary loops.

When a closed triangular manifold is subdivided once, each triangle yields four faces and the refined result remains closed.

## Try it

Refine a mesh for smoother shading or as a pre-step before decimation: each triangle becomes four, connectivity and boundary loops are retained. Repository example: `example/features/mesh-resolution.sculpt.ts` (`refined` export).

```ts
import { box, subdivideMesh } from 'tsculpt'

export default async function refinedBox() {
  const closed = await box({ radius: 2 }).compute()
  return subdivideMesh(closed, 1) // 12 -> 48 triangles for a cube
}
```

## See also

- [Getting started](./quickstart.md)
