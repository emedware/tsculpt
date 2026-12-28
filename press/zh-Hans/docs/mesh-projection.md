---
title: 网格投影
---

# 网格投影

投影可把网格三角形投影到所请求的平面坐标系中的并集作为轮廓返回。

## 从足迹到板材：先投影，再加厚

投影回答的是“这个实体投下什么足迹”——`project(normal)` 把其三角形投影到与 `normal` 垂直的平面坐标系中，以轮廓形式返回这些三角形投影的并集，不含重复区域。加厚解决的是随之而来的问题“给这个平面形状加上壁厚”：`thicken(thickness)` 把受支持的平面开放面片变成封闭实体，两侧沿法线分隔，边缘壁保留孔洞。下面的示例组合了这两个步骤：把 L 形支架投影到斜面，把足迹铺平，再加厚成厚度为 2 个单位的板材。示例改编自仓库雕塑 [`example/features/projection.sculpt.ts`](https://github.com/emedware/tsculpt/blob/main/example/features/projection.sculpt.ts)；本页的交互演示是同一工作流的页面自有副本。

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

把片段保存为 `src/parts/footprint.sculpt.ts`，在开发查看器中选中 `plate` 导出，或编译它：

```bash
npx tsculpt compile src/parts/footprint.sculpt.ts --export plate -o footprint.stl
```

在这个工作流中，第 1 步得到斜面坐标系中的 L 形足迹（可用来测量或为配合件布局）；第 2 步得到厚度符合要求、带 L 形外廓的平板。

<<< @/demos/projection-plate.sculpt.ts

<Demo name="projection-plate" />

## 使用说明

### 正交网格投影

投影把网格三角形投影到所请求的平面坐标系中的并集作为轮廓返回。

当把一个立方体投影到与某个面平行的平面上时，轮廓就是那个面的足迹，不含重复区域。

## 另请参阅

- [快速开始](./quickstart.md)
