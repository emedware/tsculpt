---
title: 实体变形
translationPending: true
---

# 实体变形

`deformSolid(mesh, options)`（计算形式）与 `deformSolidBase(mesh, options)` /
`deformMesh(mesh, options)`（具体形式）在选定的局部坐标系中，围绕有界轴向区间对完整实体进行参数化弯曲、扭转和点映射。该操作适用于已完成的零件，保持共享顶点唯一且表面封闭。

<<< @/demos/deformation.sculpt.ts

<Demo name="deformation" />

## API

```ts
import { box, deform, deformSolid, frame, v3 } from 'tsculpt'

const part = box({ radius: v3(12, 6, 4), center: v3(0, 0, 4) })
const { mesh, report } = await deformSolid(part, {
  frame: frame({ origin: v3(0, 0, 0), z: v3(0, 0, 1) }),
  from: 0,
  to: 8,
  bendRadius: 60,
  twistAngle: Math.PI / 6,
  map: (point, context) => v3(point.x * (1 - 0.25 * context.t), point.y, point.z),
}).compute()
```

- `frame` 选择局部坐标系，其 `z` 轴为轴向；默认为单位坐标系。`from` 与 `to` 限定局部 `z` 上的有效轴向区间，默认取网格局部 `z` 范围且需满足 `from < to`；也可使用别名 `interval: [from, to]`。
- `bendRadius`（别名 `bend`）为局部单位的有符号弯曲半径，`0` 表示不弯曲；正半径朝局部 `+Y` 弯曲，负半径朝 `-Y` 弯曲。`twistAngle`（别名 `twist`）为跨区间的总扭转角（弧度），绕局部 `Z` 旋转，`0` 表示不扭转。
- `map` 为可选回调 `(point, context) => point`，在局部坐标系中对弯曲和扭转后的点应用；`context` 提供 `source`、`local`、`world`、`t`（限定在 `[0,1]` 的轴向参数）、`axial`、`interval` 与坐标系。
- `maxEdgeLength` 显式指定轴向细分跨度；`segments` 指定显式轴向分段数并据此推导跨度。未指定时，弯曲和扭转根据扫掠角及全局 `generation.tolerance`、`angleTolerance`、`maxEdgeLength`、`minEdgeLength` 推导细分跨度。仅对与有效区间相交的轴向长边执行细分（先在 `from`/`to` 边界处分割，再在区间内取中点）；等 Z 截面边和完全位于区间外的几何保持不变。仅自定义映射时保持输入拓扑，除非提供显式细分选项。
- `tolerance` 默认为 `max(1e-9, 包围盒对角线 × 1e-9)`，用于塌陷与碰撞检查。`validate`（默认 `true`）控制非相邻三角形碰撞检查；方向、水密性与流形性始终验证，因此 `validate: false` 不会返回翻转或非实体网格。

计算形式的 `deformSolid`、别名 `deform` 以及 `mesh.deform(options)` 方法可解析计算网格和计算选项字段，包括计算坐标系、半径、角度、细分选项或映射函数。输入不会被修改。

## 几何与报告行为

每个顶点在选定坐标系中只映射一次。弯曲或扭转前对与有效区间相交的轴向长边执行一致细分，共享接缝边在所有相邻面中只分裂一次（先在 `from`/`to` 边界处分割，再按中点采样），使曲面采样平滑并保持封闭；等 Z 截面边与区间外几何保持不变。`from` 以下的点保持起始坐标系（单位变换），`to` 以上的点刚性携带终点坐标系。弯曲绕局部 `X` 轴按 `bendRadius` 圆弧旋转截面；扭转绕局部 `Z` 轴按 `twistAngle` 乘以限定轴向参数旋转截面；随后自定义映射接收局部点。

结果会验证为封闭、流形、方向一致且体积为正的实体，无退化面且无边界边或非流形边。非相邻三角形会进行碰撞检查。成功时 `report` 包含 `ok`、`status: 'deformed'`、坐标系、区间、弯曲半径、扭转角、顶点/三角形数量、`refinedVertices`、`refinedFaces`、`refinedEdges`、`volume`、`minFaceArea` 以及空的 `collapsedFaces` / `failedFaces` / `collisionPairs` / `selfIntersectingFaces`。

当映射将面塌陷为零面积、产生非有限顶点、反转方向或使非相邻面碰撞时，`report.ok` 为 `false`，不返回 `mesh`，输入保持不变，`report.status` 为 `collapsed`、`invalid`、`orientation` 或 `collision`。`collapsedFaces` 按面顺序列出零面积输入面；`failedFaces` 列出所有受影响的输入面；`collisionPairs` 列出互不相同的非相邻输入面对（`a < b`）；`selfIntersectingFaces` 列出自身细分三角形发生碰撞的输入面，不再伪造 `[i, i]` 自配对（单面自交与面对面碰撞仍会设置 `status: 'collision'` 并计入 `failedFaces`）。即使细分把输入面拆成更多三角形，这些索引始终指向原始输入网格面（报告同时给出 `originalTriangles`、细分后的 `triangles` 与 `refinedFaces`）。非法选项或非封闭流形实体输入会抛出命名错误。

## 示例

`example/features/deformation.sculpt.ts` 的默认导出围绕固定底部对一个 24 × 12 × 8 的成品条进行弯曲、扭转和锥化；`bend`、`twist`、`custom` 导出分别展示弯曲半径、扭转角和自定义点映射。

## 延伸阅读

- [局部坐标系](./local-coordinate-frames.md)
- [壁面拔模](./wall-draft.md)
- [基准测试](./benchmarks.md)
