---
title: NURBS 曲面
translationPending: true
---

# NURBS 曲面

`nurbsCurve(controls, options?)` 将有理 Bézier/B 样条曲线采样为 2D 轮廓，`nurbsSurface(options)` 将有有理张量积 NURBS 曲面采样为三角网格。对有限控制点、次数、非递减节点向量和正权重执行齐次 de Boor 跨度求值，并在每个采样点除以有理权重。解析曲面不会被保留：曲线和面片以采样后的轮廓和网格返回。

<<< @/demos/nurbs.sculpt.ts

<Demo name="nurbs" />

## API

```ts
import { nurbsCurve, nurbsSurface } from 'tsculpt'

const contour = await nurbsCurve(
  [v2(1, 0), v2(1, 1), v2(0, 1)],
  {
    degree: 2,
    knots: [0, 0, 0, 1, 1, 1],
    weights: [1, Math.sqrt(0.5), 1],
    segments: 24,
  }
).compute()

const { mesh, report } = await nurbsSurface({
  controls: [
    [v3(1, 0, 0), v3(1, 0, 10)],
    [v3(1, 1, 0), v3(1, 1, 10)],
    [v3(0, 1, 0), v3(0, 1, 10)],
  ],
  degreeU: 2,
  degreeV: 1,
  knotsU: [0, 0, 0, 1, 1, 1],
  knotsV: [0, 0, 1, 1],
  weights: [[1, 1], [Math.sqrt(0.5), Math.sqrt(0.5)], [1, 1]],
  segments: { u: 12, v: 4 },
}).compute()
```

- `controls` 为按 `[u][v]` 索引的矩形控制网，元素为有限 `Vector3`、`{ x, y, z }` 或 `[x, y, z]`。`nurbsCurve` 使用 2D 控制点。每个轴至少需要两个控制点。
- `degree`、`degreeU`、`degreeV` 默认 `min(3, controls - 1)`；共享 `degree` 可为数字、`{ u, v }` 或 `[u, v]`。
- `knots`、`knotsU`、`knotsV` 默认长度为 `controls + degree + 1` 的夹紧均匀节点向量；共享 `knots` 可为 `{ u, v }` 或 `[u, v]`。
- `weights` 默认全 1，必须为正且有限；曲线每个控制点一个权重，曲面按 `[u][v]`。所有权重同乘正数不会改变采样位置。
- `segments`（或 `{ u, v }`、`segmentsU`、`segmentsV`）为按节点跨度分配的总区间数，必须不少于非零节点跨度数。未显式指定时，以 `generation.grain` 估算并按节点跨度根据 `tolerance`、`angleTolerance`、`maxEdgeLength` 和 `minEdgeLength` 细分。公差与边长检查覆盖所有实际输出的三角形边（包括单元对角线）、单元中心及曲面截面，因此粗采样站之间的局部特征也会被细分。
- `nurbsCurve`、`nurbsSurface` 为可计算包装；`nurbsCurveBase`、`nurbsSurfaceBase` 为同步具体形式。

## 几何与报告行为

每个非零节点跨度保留显式边界站点，相邻跨度共享相同边界采样而不重复接缝。控制点为 `(1, 0)`、`(1, 1)`、`(0, 1)` 且中间权重为 `sqrt(0.5)` 的有理二次四分之一圆产生单位半径采样。曲面使用相同的 u/v 站点网格，每个单元输出两个三角形，绕向沿 `du × dv`。

`nurbsSurface` 返回 `{ mesh, report }`；`report` 包含 `ok`、`degrees`、`knots`、控制点数量、非零 `spans`、实际 `segments`、`vertices` 和 `triangles`。

畸形输入会抛出指明选项或出错项的错误：次数超过控制点数量、节点向量出现递减（指明轴和节点索引）、权重或控制矩阵维度不匹配（指明轴和权重索引）、非正或非有限权重、非有限控制点，或显式段数小于跨度数。

## 示例

仓库示例 `example/features/nurbs.sculpt.ts` 的默认导出将有理四分之一圆扫掠到带内部节点的四行 v 控制网；`arc` 导出将同一圆弧扫掠为较短的 1 次带状面。修改 **Middle weight** 可改变圆弧形状，修改 **Height** 可改变扫掠高度。默认中间权重为 `sqrt(0.5)`，采样保持单位半径；控制台或 CLI stderr 报告圆弧/曲面半径和共享边界采样数。

英文版见 [NURBS surfaces](../../docs/nurbs-surfaces.md)。
