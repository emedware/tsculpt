---
title: 参数曲线
---

# 参数曲线

在拉伸轮廓之前，用曲线塑造其边缘。按控制点应如何影响轮廓来选择构造器。

| 构造器 | 选用场景 |
| --- | --- |
| `bezier(points, options?)` | 需要一段三次曲线跨度时。其四个点中第一个和最后一个是端点，两个内侧点引导曲线。 |
| `catmullRom(points, options?)` | 曲线应依次经过每个给定的点时。 |
| `bspline(points, options?)` | 需要由控制点引导的平滑曲线时。开放三次 B 样条曲线经过其首尾点。 |

## 用贝塞尔曲线塑造板材轮廓

调节 **Curve rise** 抬高弯曲边缘，调节 **Segments** 改变采样精细程度。雕塑用直线边封闭轮廓，并把它拉伸成板材。

<<< @/demos/bezier-plate.sculpt.ts

<Demo name="bezier-plate" />

## 比较闭合样条曲线

把这段代码保存为 `src/parts/curve-comparison.sculpt.ts`，在[开发查看器](./quickstart.md)中切换两个导出。两者使用相同的六个控制点和采样数量。Catmull-Rom 轮廓到达每个点。B 样条轮廓在控制多边形的角部平滑过渡。

```ts
import { bspline, catmullRom, linearExtrude, v2 } from 'tsculpt'

const points = [v2(0, 0), v2(20, 0), v2(30, 10), v2(20, 20), v2(0, 20), v2(-10, 10)]
const sampling = { closed: true, segments: 36 }

export default function throughPoints() {
  return linearExtrude(catmullRom(points, sampling), { height: 2 })
}

export function roundedOutline() {
  return linearExtrude(bspline(points, sampling), { height: 2 })
}
```

## 选择采样数量

- 需要可预测的采样点数量时，把 `segments` 设为正整数。带八个分段的贝塞尔曲线有九个顶点。闭合样条曲线回绕到起点，不重复第一个顶点。
- Catmull-Rom 每跨度至少需要一个分段。开放曲线使用的分段数至少比点数少一个，闭合环使用的分段数至少与点数相等。任意正的分段数下，B 样条都均匀采样其参数范围。
- 贝塞尔曲线恰好使用四个有限点。开放 Catmull-Rom 至少需要两个点，开放三次 B 样条至少需要四个点。两种闭合变体都至少需要三个点。
- 自动采样时，降低 `generation.grain` 会增加细节和网格规模。其他采样控件见[细分控件](./control-parameters.md)。

构造器返回计算轮廓。可以把它们直接传给轮廓表达式或拉伸，或调用 `.compute()` 查看采样顶点。后续操作使用这些顶点。
