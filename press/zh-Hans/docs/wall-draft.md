---
title: 壁面拔模
translationPending: true
---

# 壁面拔模

`draftWalls(mesh, options)`（计算形式）或 `draftMesh(mesh, options)`（具体形式）沿拔模方向围绕中性平面倾斜选定的平面壁面。它适用于需要在保持中性平面配合尺寸的同时添加拔模或锥度的模具、外壳和机械零件。

<<< @/demos/draft.sculpt.ts

<Demo name="draft" />

## API

```ts
import { box, draftWalls, v3 } from 'tsculpt'

const body = box({ radius: v3(15, 10, 8), center: v3(0, 0, 8) })
const walls = body.select('enclosure walls', {
  kind: 'face',
  predicate: (face) => Math.abs(face.normal[2]) < 0.1,
})
const { mesh, report } = await draftWalls(body, {
  selection: walls,
  pull: v3(0, 0, 1),
  neutral: v3(0, 0, 0),
  angle: (5 * Math.PI) / 180,
}).compute()
```

- `selection`（或 `walls`）指定一个或多个面选择句柄。法线相同且共面的面会合并为一个壁面分组。边或顶点句柄、丢失或有歧义的句柄以及空选择会返回 `{ report }`（`ok: false`），不包含 `mesh`。
- `pull` 为拔模方向（非零向量），默认 `[0, 0, 1]`。`neutral` 可以是垂直于 `pull` 的中性平面上一点，或沿单位拔模方向的带符号轴向偏移，默认 `[0, 0, 0]`。
- `angle` 为可正负的拔模角（弧度），默认 `0`。`angle: 0` 返回拓扑与选择解析均不变的副本（不剖分、不移动顶点）。正角度使沿 `+pull` 的截面内收，即零件朝拔模方向收窄。
- `tolerance` 默认为网格包围盒对角线的 `1e-9` 倍，用于共面分组、中性面剖分和塌陷检测。

## 几何与报告行为

中性平面为 `dot(p - neutral, pull) = 0`。仅对所选壁面连通邻接链中跨越该平面的边进行一致剖分（无关面保持原拓扑），中性截面保持固定，轴向距离为 `t` 的截面移动 `-t * tan(angle) * normalize(n - (n·u)u)`。与相邻面共享的顶点随壁面移动，相邻面沿共享边重新修剪。壁面在 20 mm 高度上拔模 5 度时，中性边固定，对边移动 `20 * tan(5 度)` mm。

反转 `pull` 会翻转 `t` 的符号，从而反转壁面斜率，而中性平面尺寸保持不变。结果必须保持封闭、流形、绕向一致、正体积，且无退化面以及零边界/非流形边。

当位移使壁面或相邻面塌陷、反转，产生非正体积，或选择无法解析时，`report.ok` 为 `false`，`report.status` 为 `collapsed` 或 `unresolved`，`report.failedFace` 和 `report.failedName` 标出问题面与选择，且不返回修改后的网格。畸形选项和非封闭流形输入会抛出错误，输入不会被修改。

英文版见 [Wall draft](../../docs/wall-draft.md)。
