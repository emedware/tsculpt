---
title: 网格细分
---

# 网格细分

细分可在保留连通性与边界环的同时细化受支持的三角形网格。

## 使用说明

### 三角形网格细分

细分在保留连通性与边界环的同时细化受支持的三角形网格。

把封闭三角流形细分一次后，每个三角形产生四个面，细化后的结果仍保持封闭。

## 动手试试

为了更平滑的着色或作为抽稀的前置步骤细化网格：每个三角形变成四个，连通性和边界环得到保留。仓库示例：`example/features/mesh-resolution.sculpt.ts`（`refined` 导出）。

```ts
import { box, subdivideMesh } from 'tsculpt'

export default async function refinedBox() {
  const closed = await box({ radius: 2 }).compute()
  return subdivideMesh(closed, 1) // 12 -> 48 triangles for a cube
}
```

## 另请参阅

- [快速开始](./quickstart.md)
