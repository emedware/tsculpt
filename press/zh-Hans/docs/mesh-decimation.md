---
title: 网格抽减
---

# 网格抽减

抽减可以在保留边界环和流形拓扑的同时，把三角形数量降向目标值，适用于受支持的输入。

## 工作原理

### 保持拓扑的三角形削减

抽减在保留边界环和流形拓扑的同时，把三角形数量降向目标值，适用于受支持的输入。

当对闭合流形网格抽减时，结果仍然闭合，并报告在达到目标之前是否有进一步的塌缩会破坏拓扑。

## 动手试试

在保留边界环和流形拓扑的同时，把三角形数量降向一个目标；详细结果会报告停在何处。下面的片段对应仓库雕刻 `example/features/mesh-resolution.sculpt.ts` 的 `simplified` 导出：它记录源三角形数与达到的三角形数（细分后为 12 → 48，然后降向目标 24），其默认导出是抽减后的*网格*，因此可像其他雕刻一样预览和编译。

```ts
import { decimateMeshDetailed, subdivideMesh } from 'tsculpt'
import { box, v3 } from 'tsculpt'

export default async function simplified() {
  const refined = subdivideMesh(await box({ radius: v3(10, 6, 4) }).compute(), 1)
  const result = decimateMeshDetailed(refined, 24)
  console.warn(
    `decimate: ${result.sourceTriangles} -> ${result.achievedTriangles} triangles` +
      ` (target ${result.targetTriangles}, stopped: ${result.stoppedReason}, collapses: ${result.collapses})`,
  )
  return result.mesh
}
```

在 `npx tsculpt dev` 中预览 `simplified.sculpt.ts`，或用 `npx tsculpt compile simplified.sculpt.ts -o simplified.stl` 编译它：控制台会报告达到的三角形数，导出的网格是削减后的实体（所链接示例的 `openBox` 导出以相同方式保留边缘边界环）。

## 另见

- [快速开始](./quickstart.md)
