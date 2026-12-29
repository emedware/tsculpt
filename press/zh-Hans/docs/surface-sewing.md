---
title: 曲面缝合
translationPending: true
---

# 曲面缝合

分别构建开放曲面面片，然后在不使用布尔切割的情况下，将重合的边界段缝合成一个水密实体。`sewSurfaces` 在显式公差内按空间索引匹配相反方向的边界链，在匹配采样点处拆分较长边并复用一条有序接缝，同时校验边的关联与绕向，不调用 CSG。

```ts
import { sewSurfaces } from 'tsculpt'

const { mesh, report } = await sewSurfaces(panels, { tolerance: 1e-6 }).compute()
```

- `tolerance` 默认 `1e-6`；超出公差的间隙保留并报告，`separate` 标记的接缝即使位于公差内也保留间隙与独立分量。
- 三个及以上曲面争用同一接缝时进入 `report.ambiguous` 并返回竞争边的 ID；不提供 `pairs` 或仍有冲突时，返回未修改的拼接面板且 `report.ok` 为 `false`。
- 同向重合边报告在 `report.overlaps`，不缝合。
- 输入从不被修改；返回的网格使用平均后的规范接缝顶点。

英文版见 [Surface sewing](../../docs/surface-sewing.md)。
