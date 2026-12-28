---
translationPending: true
title: 网格细分
---

# 网格细分

在保留连通性与边界环的同时细化三角形网格。

## 使用说明

### Triangle mesh subdivision

Subdivision refines supported triangle meshes while retaining connectivity and boundary loops.

When a closed triangular manifold is subdivided once, each triangle yields four faces and the refined result remains closed.

## 动手试试

Refine a mesh for smoother shading or as a pre-step before decimation: each triangle becomes four, connectivity and boundary loops are retained. Repository example: `example/features/mesh-resolution.sculpt.ts` (`refined` export).

```ts
import { box, subdivideMesh } from 'tsculpt'

export default async function refinedBox() {
  const closed = await box({ radius: 2 }).compute()
  return subdivideMesh(closed, 1) // 12 -> 48 triangles for a cube
}
```

