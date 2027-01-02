---
title: 细分控制
translationPending: true
---

# 细分控制

在构造曲线、基本体或拉伸体之前调整分辨率。采样点越多，轮廓越平滑，网格也越大。

## 动手试试

将此示例保存为 `src/parts/coarse-ring.sculpt.ts`，并在[开发者查看器](./quickstart.md)中打开。显式指定的段数 4 生成一个方形棱柱。

```ts
import { circle, linearExtrude } from 'tsculpt'

// Exactly this many segments, whatever the global tolerance is set to
// (use segments: 96 for a round disc instead of this square prism).
export default function coarseRing() {
  return linearExtrude(circle({ radius: 10, segments: 4 }), { height: 2 })
}
```

移除 `segments: 4` 后，分辨率由查看器的生成控制决定。启用自动采样时，将**容差（Tolerance）**或**角度容差（Angle tolerance）**设为正值，再降低该值，并在状态面板中比较边缘与三角形数量。

## 选择控制参数

| 控制参数 | 用途 |
| --- | --- |
| `grain` | 设置基础采样分辨率。查看器的默认值为 0.5。 |
| `tolerance` | 采样曲线、圆弧和曲面基本体时，限制以模型单位计的弦偏差。 |
| `angleTolerance` | 以弧度限制相邻采样点之间的角度，包括沿边缘环绕或沿扭转拉伸时。 |
| `minEdgeLength` | 通过限制采样点数量来减少过度采样。构造器仍保留其最小段数。 |
| `maxEdgeLength` | 限制自适应拉伸采样点之间的距离，并限制受支持曲面基本体上的弦长。 |

后四项控制参数的默认值均为零，表示禁用。负值和非有限值同样表示禁用。可在查看器的生成参数中设置这些控制参数，也可使用 `withGlobals` 将覆盖值限定在一次模型计算的作用域内。作用域结束时，原先的值会恢复。

## 采样设置的优先级

| 位置 | 优先的设置 |
| --- | --- |
| 构造时显式指定 `segments` | 显式指定的段数优先于全局控制参数。 |
| 自动曲面采样 | 粒度估算与当前有效的上限共同决定所需的段数。取其中最大的要求，但受 `minEdgeLength` 上限和构造器最小段数的约束。 |
| 自适应拉伸路径 | 显式指定的 `sampling.maxSegmentLength` 优先，其次是正数 `generation.maxEdgeLength`，然后是 `generation.grain`。当 `maxEdgeLength` 有效时，采样持续细化，直到相邻路径原点满足该上限，包括闭合路径和参数化不均匀的路径。 |

如果修改全局设置没有效果，请先检查是否显式指定了段数或采样距离。如果小型形状的边仍然很短，它可能已经达到了构造器的最小段数。
