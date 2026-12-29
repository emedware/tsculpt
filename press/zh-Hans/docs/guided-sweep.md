---
title: guided-sweep
translationPending: true
---

# 引导扫掠

`guidedSweep(options)` 沿 3D 路径扫掠闭合的 2D 轮廓。框架沿弧长按最小旋转传递，因此在曲率拐点处保持稳定；可选扭转使截面绕切线滚动；引导轨使指定的轮廓锚点与轨道对齐；闭合环路共享一条接缝且不重复末端站点。

<<< @/demos/sweep.sculpt.ts

<Demo name="sweep" />

## 开放收窄扫掠

默认导出沿一条在中间改变曲率符号的 S 形路径扫掠矩形轮廓。引导轨位于路径旁，轮廓锚点取右侧点 `[3, 0]`，因此指定的 `+X` 侧在穿过拐点时始终朝向轨道。轮廓关键帧使末端宽度收窄，扭转控件使截面绕切线旋转。

```ts
import { guidedSweep, rect, v2, v3 } from 'tsculpt'

const path = Array.from({ length: 25 }, (_, i) => {
  const t = i / 24
  return v3(Math.sin(2 * Math.PI * t), 0, 12 * t)
})
const guide = path.map((point) => v3(point[0] + 3, point[1], point[2]))

const mesh = await guidedSweep({
  path,
  profile: rect({ size: v2(4, 2), center: v2(1, 0) }),
  guide,
  anchor: [3, 0],
  segments: 16,
  profileStations: [
    { at: 0, scale: [1, 1] },
    { at: 1, scale: [0.75, 1.2] },
  ],
  twist: 0,
}).compute()
```

### 选项

| 选项 | 含义 |
| --- | --- |
| `path` | 有序 3D 折线站点，按弧长均匀重采样。 |
| `profile` | 基础闭合 2D 轮廓，仅含一个外多边形；带孔轮廓会被拒绝。 |
| `closed` | 将路径闭合成带共享接缝的环路，不重复末端站点。 |
| `segments` | 扫掠段数；默认使用当前 `generation.grain` 估算。 |
| `profileStations` | `{ at, scale?, contour? }` 关键帧，沿归一化弧长 `[0, 1]` 插值。 |
| `twist` | 从 `0` 到 `1` 的总弧度，或沿扫掠插值的 `{ at, angle }` 关键帧。 |
| `guide` | 由指定轮廓锚点跟随的引导轨折线。 |
| `guideClosed` | 闭合引导轨；默认与 `closed` 相同。 |
| `anchor` | 与引导轨对齐的基础轮廓顶点索引或局部 2D 点；默认为顶点 `0`。 |
| `replacementDirection` | 引导轨穿过路径、投影偏移为零时使用的替代方向。 |
| `caps` | 封闭开放扫掠的端面；默认 `true`，闭合环路不封端。 |
| `xHint` | 投影到首个法平面的初始 X 方向提示。 |

### 轮廓插值

轮廓站点使用数值或 `[x, y]` 缩放基础轮廓，或提供顶点数与顺序相同的替换 `contour`。未显式指定 `at` 的站点在 `[0, 1]` 上均匀分布；显式位置必须严格递增，缩放值必须为正有限数。插值在各顶点与锚点之间线性进行。

### 引导对齐与扭转

每个路径站点由最近引导点得到偏移，其投影到法平面的方向用于绕路径切线旋转框架，使指定轮廓锚点指向该方向。平行传递使框架在曲率拐点处保持稳定，引导对齐使指定侧不会翻转。扭转在引导对齐之后应用，是相对引导框架的受控滚动。

当引导轨在受约束站点穿过路径时，投影偏移为零，锚点方向未定义。操作会指出奇异站点索引和弧长比例，并通过 `replacementDirection` 请求替代方向。

### 闭合环路与接缝

闭合路径在传递回首个切线时会留下残余旋转；该残余会分配到各站点，使零扭转环路闭合到初始框架。整圈扭转（`2π` 的整数倍）同样使每个站点回到初始方向；其他扭转总量会被拒绝，因为接缝方向不一致。闭合环路的轮廓站点在 `t = 0` 与 `t = 1` 处必须匹配。

末站点不会重复：闭合条带直接将最后站点连接到共享的 0 号站点环。仓库示例 [`example/features/sweep.sculpt.ts`](https://github.com/emedware/tsculpt/blob/main/example/features/sweep.sculpt.ts) 的 `loop` 导出以 `twist: 2 * Math.PI` 绕圆扫掠矩形轮廓，生成 24 × 4 个顶点和 24 × 8 个三角形，接缝水密。

### 验证

构造网格前会校验输入：路径与引导站点必须有限且互不重合；轮廓必须是单外多边形的非退化形状；轮廓与扭转关键帧必须按序递增；锚点不能位于轮廓原点；闭合扭转必须是整圈数；相互交叉的侧面条带会作为相交条带报告。错误信息会指出有问题的选项或站点。

## 计算门面

公开的 `guidedSweep` 门面返回计算网格。整个选项对象、路径与引导站点、轮廓、轮廓与扭转关键帧、锚点、控件和 `xHint` 都接受计算值，并按与 `guidedSweepBase` 相同的语义解析。具体函数 `guidedSweepBase` 接受相同选项对象并返回网格的 promise。

## 另见

- [实体放样](./solid-loft.md)
- [局部坐标系](./local-coordinate-frames.md)
- [功能演示](./feature-demos.md)
