---
title: 目标拉伸
translationPending: true
---

# 目标拉伸

`extrudeToTarget(profile, options)`（计算形式）或 `extrudeToTargetBase(profile, options)`（具体形式）将封闭的二维轮廓沿指定方向拉伸到一个参考：有限世界 Z 高度的水平面，或一个所选平面面的无限支撑平面。带符号的轴向偏移让端面停在参考之前、恰好到达或越过参考。`extrudeToFace` 与 `extrudeToFaceBase` 为别名。

<<< @/demos/extrude-to-face.sculpt.ts

<Demo name="extrude-to-face" />

## API

```ts
import { extrudeToTarget, planarFace, square, v3 } from 'tsculpt'

const upright = await extrudeToTarget(square({ size: 10 }), {
  height: 12,
  offset: -2,
}).compute()

const slope = Math.tan((8 * Math.PI) / 180)
const owner = planarFace({
  outer: [
    v3(-2.5, -2.5, 12 - 2.5 * slope),
    v3(2.5, -2.5, 12 + 2.5 * slope),
    v3(2.5, 2.5, 12 + 2.5 * slope),
    v3(-2.5, 2.5, 12 - 2.5 * slope),
  ],
  normal: v3(-slope, 0, 1),
})
const selection = owner.select('inclined reference', {
  kind: 'face',
  predicate: (face) => face.normal[2] > 0.5,
})
const inclined = await extrudeToTarget(square({ size: 10 }), {
  owner,
  selection,
  offset: -2,
}).compute()
```

参考形式互斥：

- `{ height }`：有限世界 Z 坐标，参考平面为 `z = height`。
- `{ owner, selection }`：在当前 owner 网格上解析的一个持久面选择句柄。所有解析出的共面三角形定义一个平面；法线反向或三角剖分不同都得到相同结果。owner 仅提供选择上下文，且不会被修改。

轮廓与拉伸选项：

- `direction` 为非零向量，默认 `[0, 0, 1]`；计算距离与偏移前会归一化。
- `offset` 沿归一化方向带符号，默认 `0`；负值停在参考平面之前，零到达平面，正值越过平面。
- `origin`、`xAxis`、`yAxis` 定义轮廓平面与局部二维坐标轴，默认分别为 `[0, 0, 0]`、`[1, 0, 0]`、`[0, 1, 0]`。
- `tolerance` 为持久选择解析容差，默认 `1e-6`；所选面的共面检查采用与尺度相关的项目约定（所选面尺度的 `1e-9`），不受此选项影响。

计算门面接受可计算字段、整个可计算选项对象或可计算轮廓。owner 或所选面移动时，当前选择重新解析并重新计算端面，不复用旧参考结果。

## 几何与失败情况

在每个轮廓顶点 `p` 处，前向交点距离为 `t = dot(n, q - p) / dot(n, direction)`（参考平面点 `q`、法线 `n`），端面顶点为 `p + (t + offset) * direction`。由于平面无限延伸，小参考面也能支撑超出其轮廓的端面；倾斜平面产生倾斜的平面端面。凹轮廓、通孔与分离组件沿用普通拉伸的端面三角剖分、侧壁、共享索引与环绕向。任一拉伸方向都得到封闭、流形、绕向一致且正体积的实体。

以下输入抛出明确诊断且不返回实体：缺少参考、同时给出两种参考、多个选择句柄、非面选择、只有 owner 没有选择，或旧式未选择目标网格；非共面或退化选择面；零或非有限方向、非有限高度或偏移、退化轮廓坐标系、方向与轮廓面或参考面平行；交点位于底面之后或与底面相交，或偏移在任一顶点使端面塌陷。

丢失或有歧义的持久选择不抛出：`report.ok` 为 `false`，`report.status` 为 `unresolved`，`report.message` 说明选择名称与状态，且不返回 `mesh`。

`report` 包含 `ok`、`status`（`extruded` 或 `unresolved`）、`direction`、`origin`、`offset`、`tolerance`、可选 `height`、`selectedFaces`、`planePoint`、`planeNormal`、`minDistance`、`maxDistance`、`minCapDistance`、`maxCapDistance`、`vertices`、`triangles`、`volume` 与 `message`。

英文版见 [Target extrusion](../../docs/target-extrusion.md)。
