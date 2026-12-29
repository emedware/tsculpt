---
title: branching-lofts
---

# 分支放样

`loftSolid` 可以在截面之间改变拓扑：一个环可以分裂为多个，多个环可以合并为一个，孔环也可以在实体内部开始或结束。环 ID 与显式拓扑事件连接各站位，无需手工三角化。

<<< @/demos/branching-loft.sculpt.ts

<Demo name="branching-loft" />

## API

```ts
import { loftSolid, loftSolidBase, square, v2, v3 } from 'tsculpt'

const inlet = {
  contour: square({ size: 16 }),
  loopId: 'inlet',
  origin: v3(0, 0, 0),
  xAxis: v3(1, 0, 0),
  yAxis: v3(0, 1, 0),
  holes: { 'inlet-bore': { contour: square({ size: 4 }) } },
}
const outlets = {
  loops: {
    left: { contour: square({ size: 8, center: v2(-5, 0) }) },
    'left-bore': { role: 'hole' as const, parent: 'left', contour: square({ size: 2, center: v2(-5, 0) }) },
    right: { contour: square({ size: 8, center: v2(5, 0) }) },
    'right-bore': { role: 'hole' as const, parent: 'right', contour: square({ size: 2, center: v2(5, 0) }) },
  },
  origin: v3(0, 0, 4),
  xAxis: v3(1, 0, 0),
  yAxis: v3(0, 1, 0),
}
const duct = loftSolid([inlet, outlets], {
  events: [
    { kind: 'split', pair: 0, from: 'inlet', to: ['left', 'right'] },
    { kind: 'split', pair: 0, from: 'inlet-bore', to: ['left-bore', 'right-bore'] },
  ],
})
```

- **单个外环** 使用 `contour`，并用 `loopId` 命名外环（默认为 `'outer'`）。拆分事件通过该名称引用入口。`holes` 可用对象的键作为孔 ID，值中省略 `id`，也可使用带 ID 的数组。
- **多个外环** 用 `loops` 对象的键命名各环，`parent` 和事件通过这些键引用环。值中省略 `id`。也支持程序生成的带 ID 数组。每个环包含 `role`（默认 `'outer'`，或 `'hole'`）以及环载荷（`contour`、`polygon`、`points` 或 `ring`）。当截面有多个外环时，孔通过 `parent` 指明所属外环；只有一个外环时自动归属。
- **事件** 以环 ID 为键连接相邻站位：
  - `{ kind: 'split', pair, from, to: [childIds] }` — 下截面的一个环在上截面上分裂为两个或多个环。
  - `{ kind: 'merge', pair, from: [parentIds], to }` — 下截面的两个或多个环在上截面上合并为一个环。
  - `{ kind: 'hole-start', pair, loop }` — 孔环在上截面出现，并在该站位封闭。
  - `{ kind: 'hole-stop', pair, loop }` — 孔环在下截面终止，并在该站位封闭。
  `pair` 是零基截面对索引（连接截面 `pair` 与 `pair + 1`）。若引用的环 ID 只对应唯一一次过渡，可省略 `pair`；否则必须显式给出。
- **默认值**：`caps` 默认为 `true`，首尾截面封盖（外环封盖保留通孔通道）。没有事件的一一对应环按 ID 延续，支持普通 `loftSolid` 的自动/索引对应与接缝锚点。截面之间开始或结束的孔会在终止站位封盖，因此先终止的孔与后开始的孔互不连通，不会产生虚假隧道。
- **计算门面**：公共 `loftSolid` 支持计算值形式的环载荷、`loops`、事件数组和选项，语义与具体输入一致；`loftSolidBase` 为立即求值形式。
- **失败行为**：拓扑在构建任何网格数据之前校验。无 split/hole-start 事件而出现的环、无 merge/hole-stop 事件而消失的环、事件引用缺失或歧义环、以及冲突的事件引用都会抛出 `LoftTopologyError`，消息包含拓扑事件与未匹配环 ID（属性 `error.pair`、`error.event`、`error.unmatchedLoops`）。截面定义错误——非法角色、孔缺少父外环或多外环歧义、同时提供 `loops` 与 `contour`/`holes`、事件无法推断截面对——抛出描述性 `Error`（不带上述结构化字段）。与普通放样相同，截面必须沿法向推进、绕向一致并生成流形、方向一致且不自相交的网格。

## 示例

`example/features/branching-loft.sculpt.ts` 的默认导出把中空方形入口分成两个中空出口；修改 **Outlet offset** 与 **Bore size** 可移动分支并调整孔径。`sealedPassage` 导出展示在截面之间独立开始、结束的两个盲腔。

```sh
node bin/tsculpt.cjs compile example/features/branching-loft.sculpt.ts \
  --params '{"Outlet offset":5.5,"Bore size":2}' -o branch.stl
node bin/tsculpt.cjs compile example/features/branching-loft.sculpt.ts \
  --export sealedPassage --params '{"Cavity diameter":4}' -o sealed.stl
```

## 另请参阅

- [实体放样](./solid-loft.md) — 截面、接缝、孔与对应关系。
- [基准](./benchmarks.md) — 直接/公共分支放样成对基准。
