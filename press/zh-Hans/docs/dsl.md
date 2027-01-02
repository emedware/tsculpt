---
title: DSL 参考
---

# tsculpt 表达式语言

带标签的模板可以求值建模表达式。按你想得到的值来选择标签。向量表达式可以放置轮廓，轮廓可以成为实体的一部分。每个用到的标签都从 `tsculpt` 导入。

## 选择标签

| 标签 | 结果 | 示例 |
| --- | --- | --- |
| `v2` | 同步的 `Vector2` | `` v2`(3, 0) @ 90°` `` 约为 (0, 3)。 |
| `v3` | 同步的 `Vector3` | `` v3`[1 2 3] * (2, 1, 1)` `` 得到 (2, 2, 3)。 |
| `vector` | 维度跟随表达式的计算向量 | `` vector`2 * ${offset}` `` 保留二维或三维偏移的维度。 |
| `contour` | 计算得到的二维轮廓 | `` contour`${outline} - ${hole}` `` 在轮廓中切出一个孔。 |
| `mesh` | 计算得到的三维网格 | `` mesh`${body} - ${tool}` `` 用另一个实体切削实体。 |

普通函数调用 `v2(3, 0)` 和 `v3(1, 2, 3)` 可直接构造坐标。希望解析器对运算符求值时使用反引号模板。`v2` 和 `v3` 标签会同步检查结果的维度。通用的 `vector`、`contour` 和 `mesh` 标签对具体、承诺或计算插值均返回计算值（`Computed<Vector>`、`Computed<AContour>`、`Computed<AMesh>`），并把操作数解析与表达式求值延迟到计算时。可在计算前对网格表达式链式应用变换，或把轮廓表达式传入拉伸。

## 获取具体结果

计算标签结果不是承诺：对其使用 `await` 会返回包装器，而不是几何数据。在 TypeScript 需要具体值时，用 `.compute()` 或 `resolveComputable` 显式解析：

```ts
const solid = await mesh`${body} - ${tool}`.compute()
const vec = await resolveComputable(vector`2 * ${offset}`)
```

求值错误——无效语法、错误的操作数或错误的结果类型——会拒绝计算，而不是在创建标签时抛出异常。运算符、优先级和具体的 `v2`/`v3` 构造函数保持不变。带网格操作数的 `+` 表示平移；并集请用 `|`。雕刻函数可直接返回网格表达式，查看器和 CLI 会在求值边界解析它。

## 字面量与插值

- 直接写数字，包括小数和科学计数法，例如 `0.5` 和 `1e-3`。前缀 `-` 对数字或向量取负。
- 用 `(x, y)` 或 `(x, y, z)` 从数值表达式组合坐标。例如，`` v2`(${width} / 2, 0)` `` 计算 X 方向的偏移。空格分隔的方括号字面量，如 `[1 2 3]`，是固定数值坐标的简写。
- 角度使用弧度。`pi` 和 `π` 表示 π。`deg` 和 `°` 表示 π/180。相邻因子相乘，因此 `90°`、`90deg` 和 `pi/2` 都表示四分之一转。
- 用 `${...}` 传入 TypeScript 值。插值直接传递该值本身。在插值内部或模板之前创建形状并调用 TypeScript 函数。例如，`` mesh`2 * ${box({ radius: 5 })}` `` 对新盒子进行缩放。

## 运算符与优先级

按下表从结合最紧到最松的顺序阅读。同一行的运算符具有相同的优先级。用括号显式分组，尤其是在混合并集与交集时。

| 运算符 | 含义 |
| --- | --- |
| 前缀 `-` | 对标量取负或反转向量。 |
| `*`、 `/`、隐式乘法 | 乘以因子，或除以标量，或按分量除以向量除数。标量对每条轴进行缩放。向量对每条匹配轴独立缩放。乘积可以缩放一个几何对象。 |
| `@` | 绕原点旋转。对轮廓或二维向量，提供一个角度。对网格或三维向量，提供一个旋转向量，其方向为轴向，长度为以弧度计的角度。例如，`(0, 0, pi/2)` 绕正 Z 轴转动。 |
| `+`、二元 `-` | 对向量相加，或按向量平移几何。数字相减、等维向量相减，或从同类几何中切掉另一个几何。标量相加请用 TypeScript 插值，如 `${width + clearance}`。 |
| `,` | 将两个或三个数字组合为向量。把向量用作操作数时，请将坐标括在括号中。 |
| `&`、 `\|` | 对轮廓与轮廓、网格与网格求交集或并集。 |

### 分组如何改变切削结果

```ts
import { box, cylinder, mesh } from 'tsculpt'

const m1 = box({ radius: 5 })
const m2 = cylinder({ radius: 2, height: 30 })
const anum = 2

export const literal = () => mesh`2 * ${m1} - ${m2}`
export const parameter = () => mesh`${anum} * ${m1} - ${m2}`
export const scaleAfterCut = () => mesh`${anum} * (${m1} - ${m2})`
```

前两个导出生成相同的零件：乘法先缩放盒子，然后减法切出半径为 2 的孔。第三个先切削原始盒子，再把整个结果放大一倍，包括孔的半径。标量因子可以出现在网格的任意一侧。

## 从坐标到导出实体

将此完整示例保存为 `src/parts/plate.sculpt.ts`。旋转后的二维向量把孔放置在中心上方 5 个单位处。拉伸给出平板的厚度，三维向量把成品网格抬高 2 个单位。

```ts
import { circle, contour, linearExtrude, mesh, square, v2, v3 } from 'tsculpt'

export default function plate() {
  const offset = v2`(5, 0) @ 90°`
  const outline = square({ size: 20 })
  const hole = circle({ radius: 2 })
  const profile = contour`${outline} - (${hole} + ${offset})`
  const solid = linearExtrude(profile, { height: 4, center: true })
  const lift = v3`(0, 0, 4 / 2)`
  return mesh`${solid} + ${lift}`
}
```

在开发者查看器中打开**parts → plate**，或运行 `npx tsculpt compile src/parts/plate.sculpt.ts -o plate.stl`。

## 诊断表达式

如果标签报告意外结果类型，请检查最后一步运算：两个数字相减得到标量，两个网格相减得到网格。遇到向量维度错误时，对轮廓使用 XY 偏移，对网格使用 XYZ 偏移。如果平移把切削体与主体一起移动了，请在切削前先把主体与其偏移分组：`` mesh`(${body} + ${offset}) - ${tool}` ``。
