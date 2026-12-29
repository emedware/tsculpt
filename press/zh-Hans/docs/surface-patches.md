---
title: 曲面面片
translationPending: true
---

# 曲面面片

`surfacePatch(options)` 在 3D 轮廓链之间构建直纹曲面和光滑超限曲面面片。两条配对曲线生成直纹带；四条边界曲线生成 Coons 型边界网络。边界输入采样点始终锁定在面片边缘上，可选的切线约束可延续相邻曲面的切平面或显式方向。

<<< @/demos/patches.sculpt.ts

<Demo name="patches" />

## API

```ts
import { boundaryPatch, ruledSurface, surfacePatch, surfacePatchBase } from 'tsculpt'

const { mesh, report } = await surfacePatch({
  boundaries: { bottom, right, top, left },
  tangents: { bottom: { surface: neighbor } },
  tolerance: 1e-6,
  angleTolerance: Math.PI / 180,
}).compute()
```

- `boundaries` 接受两条曲线（直纹面）或四条曲线（边界网络）。四条曲线的数组按环序 `[bottom, right, top, left]` 排列；命名对象或顶层字段中，`bottom`/`top` 沿递增 `u` 方向，`left`/`right` 沿递增 `v` 方向。`curves` 可作为别名。
- `tangents` 将边界侧（`bottom`、`right`、`top`、`left`，直纹面使用 `first`/`second`）映射到 `{ surface }`（延续相邻网格的切平面）或 `{ direction }`（指向面片内部的导数方向，或每个曲线采样点一个方向）。每个约束可覆盖 `angleTolerance`。
- `segments` 设置最小网格细分（数字或 `{ u, v }`），在原始边界站点之间增加采样，不会移动或替换输入采样点。
- `tolerance` 默认 `1e-6`（模型单位），用于边界与角点偏差；`angleTolerance` 默认 `Math.PI / 180`（1 度），用于切平面误差。`flip: true` 反转面绕向；默认绕向沿 `du × dv`。
- `ruledSurface(first, second, options?)` 与 `boundaryPatch(options)` 是 `surfacePatch` 的计算包装；`surfacePatchBase`、`ruledSurfaceBase` 和 `boundaryPatchBase` 是同步具体形式。

## 几何与报告行为

直纹面在两条链采样站点的并集上线性插值，因此采样数不同时两条边界的原始顶点都会保留且不会开裂。四边界网络使用超限（Coons）插值，共享角点并沿边界行采样；受约束侧的第一排内部采样点根据相邻曲面法线或请求方向定位。

`report` 包含 `ok`、`kind`、`sides`、`tolerance`、`angleTolerance`、`boundaryError`、`tangentError`、每条边的 `boundaries` 信息、`cornerGaps`、`vertices` 和 `triangles`。相邻边界曲线在共享角点的偏差超过 `tolerance` 时，会在 `report.cornerGaps` 中报告角点索引、边界对、两端位置和间隙；两条边界保持原始位置不变（不拉伸），网格仍连接角单元，`report.ok` 为 `false`。公差内的角点会吸附到平均值，并计入 `boundaryError`。畸形边界、非有限值、无效控件或未恰好指定 `surface`/`direction` 之一的切线约束会抛出指明选项名的错误。

## 示例

仓库示例 `example/features/patches.sculpt.ts` 的默认导出连接四条非共面曲线，并在底边与光滑平面邻居保持切线连续；`ruled` 导出比较采样数为 5 与 3 的两条链之间的直纹带。修改 **Lift** 和 **Sag** 可重塑边界。

英文版见 [Surface patches](../../docs/surface-patches.md)。
