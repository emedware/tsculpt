---
title: 实体放样
---

# 实体放样

通过有序的二维截面列表构建封闭实体，连接对应截面顶点并封住两端，使多截面形状用轮廓表达，而不是手工拼装网格拓扑。

## 工作原理

### 通过有序截面的实体放样

`loftSolid(sections, options?)` 返回连接给定截面的闭合、向外朝向的三角网格。各截面用 `origin + u·xAxis + v·yAxis` 把其二维轮廓置于三维空间，相邻截面之间以侧面连接匹配的边界采样点。

当两个 10×10 正方形沿平行轴相距 4 放样时，结果体积为正 400，界跨越两个截面，`analyze()` 报告 `printable`。

当三个顶点数匹配、原点与轴不同的截面放样时，每对相邻截面都连接起来，结果封闭、朝向一致且可打印。

传入 `caps: false` 时，首末截面没有封盖面，其边界边各出现一次。

### 截面对应与验证

`loftSolid` 默认按索引配对顶点数相等的截面、自动匹配顶点数不等的截面，支持强制自动匹配或严格索引匹配与成对接缝锚点，并按稳定 ID 匹配保留贯通孔。每个截面有一个简单外环，孔 ID 集合相同。计算式输入与具体输入解析语义相同。

当正方形经倾斜六边形过渡到平移后的 96 点圆时，带封盖结果可打印，保留每个源边界顶点，重复求值选出的接缝一致。

当两个孔在三个截面间保持 ID 却交换列表顺序时，每个孔连向自身 ID，封盖让两条通道都保持通透。

当调用方给出缺失孔 ID、交叉锚点、相交条带，或严格索引模式下顶点数不等时，操作指出有问题的输入，不返回任何残缺几何。

传入零个或一个截面时，抛出错误说明放样至少需要两个截面。

当两个顶点数相同的截面沿多边形反向遍历时，抛出指出绕向不一致的错误。

当截面原点非有限、轴长度为零，或两轴不平行于不同方向时，抛出描述明确的错误，指出该截面与无效的坐标架字段。

当两个相邻截面把同一轮廓的每个顶点放在相同位置时，抛出指出重合截面对的错误。

### 键名显式孔

建议用对象的键命名孔，如 `holes: { inlet: { polygon } }`。也支持程序生成的带 ID 数组（`[{ id, polygon }]`）。每个自有可枚举字符串键都提供孔 ID，因此跨截面匹配按 ID 进行，与声明顺序无关，匹配的通道保持贯通。JavaScript 会在求值前合并重复的记录键；重复的数组 ID 仍会抛出错误。

记录值是省略 `id` 的载荷：空键、非对象载荷以及内联 `id` 字段（即使等于键）都会连同截面与键上下文一起被拒绝。空记录与空数组行为相同，继承属性不会参与。`LoftSection['holes']` 类型为 `readonly LoftHoleInput[] | NamedCollection<LoftHolePayload>`（同时导出为 `LoftHolesInput`）；读取未收窄的选项字段时，先用 `Array.isArray(holes)` 收窄再调用数组方法。

计算式 `loftSolid` 以相同的键规则解析整个计算式孔集合、计算式条目与计算式环字段。上下截面使用相同的键，因此上截面的孔可以按相反顺序列出。

```ts
import { loftSolid, square, v2, v3 } from 'tsculpt'

const ring = (cx: number) => [
  v2(cx - 1, -1),
  v2(cx + 1, -1),
  v2(cx + 1, 1),
  v2(cx - 1, 1),
]
const lower = {
  contour: square({ size: 20 }),
  origin: v3(0, 0, 0),
  xAxis: v3(1, 0, 0),
  yAxis: v3(0, 1, 0),
  holes: {
    inlet: { polygon: ring(-5) },
    outlet: { polygon: ring(5) },
  },
}
const upper = {
  ...lower,
  origin: v3(0, 0, 4),
  holes: {
    outlet: { polygon: ring(5) },
    inlet: { polygon: ring(-5) },
  },
}
const duct = loftSolid([lower, upper])
```

两条通道按 ID 连接，体积与两个带 ID 数组的等价放样相同。

### 计算式放样访问

`loftSolid` 通过公开 API 以计算式函数导出，截面轮廓与选项本身可为计算式值，与其他公开构造器相同。

用计算式轮廓与已解析选项调用 `loftSolid` 时，结果为计算式几何，解析后得到放样网格。

## 方到圆：对应关系与接缝安置

当截面顶点数不同时，`loftSolid` 自动匹配，但可用 `anchors`——每截面一个顶点索引组成的配对——把对应关系固定下来。下面的完整示例是仓库 sculpt [`example/features/loft.sculpt.ts`](https://github.com/emedware/tsculpt/blob/main/example/features/loft.sculpt.ts) 的 `squareToCircle` 导出：一个 10 单位正方形流向倾斜圆。32 分段让每个角对角线上都有一个圆顶点；把每个正方形角锚定到其对角线上的圆顶点，即决定接缝走向，扭转控制则让每个锚点绕圆旋转而不交叉条带。顶点数相等时按索引配对；没有锚点且顶点数不等时自动匹配（重复求值接缝一致）。

```ts
import { type Decimal, circle, loftSolid, square, v3 } from 'tsculpt'

// Excerpt of the named `squareToCircle` export linked above; the linked
// file is the runnable source of record.
export function squareToCircle({
  /** Circle diameter */
  circleDiameter = 8 as Decimal<4, 12>,
  /** Circle tilt (degrees) */
  circleTilt = 12 as Decimal<-15, 15>,
  /** Seam twist (degrees) */
  twist = 0 as Decimal<0, 45>,
} = {}) {
  const segments = 32
  const step = segments / 4
  const base = (5 * segments) / 8
  const offset = Math.round((twist / 360) * segments)
  const anchors = [0, 1, 2, 3].map((corner) => ({
    a: corner,
    b: (base + offset + corner * step) % segments,
  }))
  const angle = (circleTilt * Math.PI) / 180
  return loftSolid(
    [
      { contour: square({ size: 10 }), origin: v3(0, 0, 0), xAxis: v3(1, 0, 0), yAxis: v3(0, 1, 0) },
      {
        contour: circle({ radius: circleDiameter / 2, segments }),
        origin: v3(0, 0, 6),
        xAxis: v3(1, 0, 0),
        yAxis: v3(0, Math.cos(angle), Math.sin(angle)),
      },
    ],
    { anchors },
  )
}
```

在开发查看器中选择 `squareToCircle` 导出。在已检出仓库且 tsculpt 可用的情况下，从根目录按如下方式导出同一变体：

```bash
npx tsculpt compile example/features/loft.sculpt.ts --export squareToCircle -o loft.stl
```

每个圆顶点都保留，每个正方形角连向其锚定的圆顶点。增大扭转即可让接缝绕圆旋转。同一文件的 `reducer` 导出展示了上截面交换两个孔的列表顺序时，孔 ID 如何让两个孔保持匹配。

## 示例

<<< @/demos/loft.sculpt.ts

<Demo name="loft" />

## 另见

- [快速开始](./quickstart.md)
