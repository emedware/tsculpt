---
title: 变半径圆角
---

# 变半径圆角

`mesh.fillet(stations, options?)` 与 `filletMesh(mesh, stations, options?)` 沿选定特征边链按弧长插值非负半径站点，并使用与等半径实体圆角相同的相切弧条带和接合封闭。它适用于将薄筋过渡到较大凸台，而无需另建放样或扫掠。

<<< @/demos/variable-fillet.sculpt.ts

<Demo name="variable-fillet" />

## API

用对象的键命名站点。无需名称时可用数组 `[{ at: 0, radius: 1 }]`。也支持程序生成的带 ID 数组。

```ts
import { box, v3 } from 'tsculpt'

const rib = box({ radius: v3(4, 8, 10), center: v3(0, 0, 10) })
const mesh = rib.fillet(
  {
    radiusStations: {
      base: { at: 0, radius: 1 },
      mid: { at: 10, radius: 2 },
      tip: { at: 20, radius: 3 },
    },
    segments: 4,
    predicate: (edge) => edge.midpoint[0] > 3.99 && edge.midpoint[1] > 7.99,
  }
)
```

每个站点为 `{ id?, at, radius }`：

- `at` 是沿选定链从起点按弧长度量的有限非负距离。开放链的起点为坐标字典序最小的端点；闭合环的起点为坐标字典序最小的顶点，距离沿环环绕。分支选择中，顶点的距离为距该根的最短弧长距离，因此接合处所有关联的选中边共享同一半径。
- `radius` 必须为有限非负值。站点之间半径线性插值，开放链首尾站点之外保持端点半径。
- `id` 可选，默认为 `station[<index>]`，用于冲突和失败消息。

站点也可通过 `options.radiusStations`（或别名 `stations`）传入，也接受带 `radiusStations` 的首个选项对象参数。同时提供等半径与站点时以站点为准；无站点时使用等半径。

`segments` 控制弧采样，与等半径圆角一致；省略时依据 `generation.grain` 和最大站点半径推导。位于选中边内部的站点会自适应剖分该边，使相切导轨跟随分段线性半径。计算式 `Mesh` 门面提供相同调用并解析 `radiusStations`、`edges` 等选项字段。

### 键名站点记录

`options.radiusStations` 及其别名 `stations`（包括首个选项对象参数）都接受以站点 ID 为键的记录，与位置站点数组并存。记录值是不含 `id` 的 `{ at, radius }` 载荷：每个自有可枚举键提供 ID，因此声明顺序无关，逆序声明的距离仍与数组形式一样按距离排序。空键、非对象载荷和内联 `id` 字段（即使等于键）都会连同集合与键上下文被拒绝；空记录与空数组行为相同，回退到等半径；继承属性不会参与。冲突与碰撞诊断会给出记录键。

选项类型为 `NamedOrAnonymousCollection<RadiusStationPayload>`，其中 `RadiusStationPayload` 包含 `at` 与 `radius`；位置 `{ id?, at, radius }[]` 数组仍满足该联合类型。读取未收窄的站点选项时，先用 `Array.isArray(stations)` 收窄再调用数组方法。

```ts
const stations = {
  base: { at: 0, radius: 1 },
  tip: { at: 10, radius: 3 },
}
const rounded = box({ radius: 5 }).fillet(1, {
  radiusStations: stations, // 或 stations: stations
  segments: 4,
})
```

## 几何与失败行为

每个截面都用插值半径求解既有相切弧构造：半径从 1 线性变化到 3 的直链在采样容差内中点半径为 2，两端符合指定半径。三边接合处共享顶点距离，使所有关联选中边在该顶点具有相同半径，接合修剪封闭后条带无孔洞或反转三角形。未选边保持尖锐，面绕向保留，结果为封闭、流形、朝向一致且可打印的实体。

操作在替换选中面之前验证冲突、有限非负值和修剪碰撞包络：

- 相同距离上半径不同的两个站点抛出 `conflicting radius stations "<id1>" and "<id2>" at distance <d> (...)`，同时包含两个站点 ID。闭合环上环绕到同一位置的站点以相同方式冲突；同半径重复站点会去重。
- 负值或非有限距离/半径会抛出包含站点 ID 的错误。
- 请求的半径配置导致修剪碰撞时，错误包含问题边、面和站点 ID，且输入网格保持不变。与等半径圆角不同，不可行的站点配置会被拒绝而非静默钳制。
- 未知选择边和非实体输入抛出与等半径 `fillet` 相同的错误；全零配置返回不变副本。

## 示例

`example/features/variable-fillet.sculpt.ts` 默认导出将 8 × 16 × 20 筋的一个垂直角从底部半径 1 过渡到顶部半径 3，并包含中点站点。`junction` 导出选中立方体所有边，并在距离为 10 的三边接合处放置站点以检查共享角修剪。

```sh
node bin/tsculpt.cjs compile example/features/variable-fillet.sculpt.ts \
  --params '{"Base radius":1,"Tip radius":3,"Arc segments":4}' -o rib.stl
node bin/tsculpt.cjs compile example/features/variable-fillet.sculpt.ts \
  --export junction --params '{"Corner radius":1.5,"Arc segments":4}' -o junction.stl
```

## 另见

- [实体边缘处理](./solid-fillet-chamfer.md) — 等半径圆角、倒角、选择与接合规则。
- [持久选择](./persistent-selection.md) — 在编辑后仍可解析的命名边选择。
