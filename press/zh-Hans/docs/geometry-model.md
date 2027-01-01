---
title: 几何模型
---

# tsculpt 如何表示几何

tsculpt 是一个面向三维打印和制造流程的**细分优先**几何库。曲线和曲面基本体在构造时就采样为直线段顶点，其后每项操作都只处理这些顶点。tsculpt 不保留精确解析曲线，也不保留只在导出时才转成网格的边界表示（B-rep）内核。

一个有用的类比是编辑位图与编辑矢量图的区别：tsculpt 的运算从一开始就作用于细分后的（“栅格”）表示，而不是先在精确曲线上运算、最后再细分一次。

## 表示方式

- `Contour` 是 `Shape` 的列表；每个 `Shape` 有一个外 `Polygon` 环和零个或多个孔环，多边形是 `Vector2` 顶点列表（[`src/core/types/contour.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/types/contour.ts)）。
- `Mesh` 是基于 `Vector3` 顶点的索引三角形面列表（[`src/core/types/mesh.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/types/mesh.ts)）。
- 任何公共几何值都不公开也不保留解析曲线、样条、B-rep 或精确曲面对象。

## 采样发生的位置

每条曲线和每个曲面基本体都在构造时决定顶点数：

- `circle`、`ellipse`、`annulus`、`sector`、`ringSector`、`roundedRectangle`、`capsule`、`slot`、`star`，以及 `fillet`/`chamfer` 圆弧：使用 `generation.grain`、下文的细分控制，或显式 `segments`（[`src/core/shapes.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/shapes.ts)、[`src/core/types/contour.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/types/contour.ts)）。
- `bezier`、`catmullRom`、`bspline`：使用 `options.segments`，或者基于 `generation.grain` 的估算并由细分控制细化（[`src/core/curves.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/curves.ts)）。
- 曲面三维基本体（`sphere`、`cylinder`、`cone`、`torus`、`frustum`，……）：使用 `generation.grain`、下文的细分控制，或显式 `segments`（[`src/core/geometries.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/geometries.ts)）。
- 拉伸路径采样：使用 `sampling.maxSegmentLength`、正数 `generation.maxEdgeLength`，或 `generation.grain`（[`src/core/types/extrusion.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/types/extrusion.ts)）。
- `textContour(text, options)`：调用方提供的 TTF/OTF 字体字节生成字形轮廓，在 `generation.grain` 精度下压平为直线段环（二次/三次线段递归拆分，直到中点偏差与弦长落在粒度步长内，总量受 `MAX_CURVE_SEGMENTS` 上限约束；当单次调用会超限时向上调整压平容差，使每条曲线保留端点与拓扑），分类为 CCW 外环与 CW 反孔，并通过二维布尔后端归一化；不保留任何字体轮廓或解析曲线对象（[`src/core/text.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/text.ts)）。

`generation.grain`（默认 `0.5`）是弦容差控制：构造器据此推导段数，使相邻顶点间距大致等于该值，但受各形状最小值约束（例如圆至少八段）。`generation.maxEdgeLength`（默认 `0`，禁用）限制自动采样的曲面弦长（见下文），也限制自适应拉伸路径的采样间距；各构造器的 `segments` 选项覆盖该次调用的粒度估算。所有全局设置都记录在 [`src/core/globals.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/globals.ts) 的参数定义中，并出现在参数面板里。

另外四项生成控制（默认均 `0`，禁用；非正或非有限值与禁用相同）直接表达精度意图，由 [`src/core/tessellation.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/tessellation.ts) 中的一条共享规则解析（采样曲线的检查式细化见 [`src/core/curves.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/curves.ts)）：

- `generation.tolerance`——弦偏差（垂度）上限：提高段数，使每条直线段与它近似的圆弧/曲线之间的距离不超过该值。对非圆形状使用最大曲率半径（保守）。对采样曲线则不断翻倍段数，直到跨度中点落在 `tolerance` 的弦偏差内（硬上限在 `src/core/curves.ts`）。
- `generation.angleTolerance`——曲面方向周围相邻面片/线段之间的最大角度（弧度），例如 `angleTolerance: Math.PI / 8` 使圆至少有 16 段，`angleTolerance: Math.PI / 16` 的 `Math.PI / 2` 扭转至少以 8 步采样。
- `generation.minEdgeLength`——最小采样边长：限制段数，使采样边不短于该值，但各构造器的结构最小值始终优先（半径 `0.2` 的圆在 `minEdgeLength: 5` 时仍建成 8 段，而半径 `10` 的圆在 `minEdgeLength: 2` 时至多 31 段）。
- `generation.maxEdgeLength`——最大采样弦长：提高段数，使自动采样的曲面弦（圆/圆柱边缘、曲线样本、圆角圆弧、扭转/旋转步、测地线球面边）不长于该值。该保证只覆盖采样弦；平面面片的内部边（例如圆柱盖的中心到边缘辐条或盒子面对角线）不由它细分。当任何段数都无法同时满足 `maxEdgeLength` 与 `minEdgeLength` 时，最大上限优先。

优先级：显式的各构造器 `segments` 覆盖所有全局细分控制。否则，段数为 `grain`、`tolerance`、`angleTolerance` 与 `maxEdgeLength` 的最大要求，并由 `minEdgeLength` 向下封顶至结构最小值（但不低于 `maxEdgeLength` 要求的段数）。四项控制全为 `0` 时，几何与旧的仅粒度采样相同。构造之后修改控制参数不会重新细分已有几何；需以新值重新构造。

## 运算消费什么

- **二维：**轮廓布尔运算（`union`、`intersect`、`subtract`）、偏移、三角化、变换、阵列、镜像、平滑、简化、圆角和倒角读写现有多边形顶点（[`src/core/types/contour.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/types/contour.ts)）。clipper2、earcut 等后端接收这些顶点。
- **三维：**布尔运算与凸包（`ts-csg`）、拉伸（`ts-extrude`）、变换、截取、平滑、抽壳、法线和修复读写网格现有的顶点与三角形面（[`src/core/types/mesh.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/types/mesh.ts)、[`src/core/geometry-utils.ts`](https://github.com/emedware/tsculpt/blob/main/src/core/geometry-utils.ts)）。

任何运算都不会重新求值生成操作数的曲线或基本体。布尔结果中新增的顶点来自现有面的求交与分割，不来自源曲线的重新采样。

### 平面切削

`mesh.cutByPlane(normal, origin?)`（辅助形式为 `cutMeshByPlane`）保留网格在法线指向一侧的闭合部分：有符号距离 `normal · (p − origin) ≥ 0` 的点，其中 `origin` 默认为 `(0, 0, 0)`。法线无需为单位长度；零法线、非有限法线或非有限原点会抛出错误。使用相反法线即可保留另一侧。例如，`box({ radius: 1 }).cutByPlane(v3(0, 0, 1))` 保留上半部（`z ≥ 0`），并在平面 `z = 0` 上以朝下的面封口，而 `box({ radius: 1 }).cutByPlane(v3(0, 0, -1))` 保留下半部并向上封口。已计算门面公开同一 `cutByPlane` 方法，返回等价几何。

### 实体倒角与圆角

`mesh.chamfer(distance, selection?)` 和 `mesh.fillet(radius, segmentsOrOptions?)`（辅助形式为 `chamferMesh`/`filletMesh`）对闭合、定向一致的流形实体的选定特征边做斜切或倒圆：每条选定边变为平面带（倒角）或采样为 `segments` 条带的相切圆弧条（圆角，默认由 `generation.grain` 推导），条带之间的交界用贴面封合。默认选择包括每条特征边——按面片角度（在坐标精度容差内）转折至少 30° 的面片交边，无论网格由哪个基本体生成——并排除平滑细分接缝和共面对角线，因此多段圆柱只处理其边缘，粗糙的 10 段圆柱（36° 转折）和 12 边棱柱（30° 转折）完全符合条件，没有合格折痕的球体返回未改变的副本。凹边（重入边）一并包含，其条带向凹陷内增加材料。面片内部的顶点（例如棱柱盖的扇形中心）或沿边直线的顶点被忽略，任意价数的顶点（例如四边锥顶点）由交界贴面封合。选择选项（组合时取并集）包括：`edges`（显式的端点顶点对；未知边或非特征边抛出错误）、带 `tolerance` 的 `at`/`position`（中点靠近某点的边）、`minAngleDegrees`（最小面片转折，允许显式浅折痕）、`connectedTo`/`chainFrom`/`seedEdges`（种子边经特征边扩展到其连通分量，选整条链与环）、`connected: true`（把任何其他条件扩展到其连通分量）、`predicate`（针对候选边信息的回调），以及 `creaseAngleDegrees`（默认选择阈值，默认 30°）。`selectSolidEdges(mesh, options?)` 列出一次调用会处理的边。未选中的边在交界修剪之外保持尖锐，边框尺寸与细分弦长无关，因此只针对直径 50、高 8 的 96 边圆柱上环、半径为 3 的圆角从上边缘回缩 3，下边缘保持尖锐且可打印：

```ts
cylinder({ radius: 25, height: 8, segments: 96 }).fillet(3, {
	segments: 4,
	at: [25, 0, 4],
	tolerance: 2,
	connected: true,
})
```

带凹陷凸台的法兰管可用相同调用：通过选择其环/种子边圆角化法兰边缘和凸台过渡，无需手工拼装三角形。尺寸被限制在可用空间内：一般路径下取修剪能装入的最大尺寸，先括号再二分查找（边界处零长导轨塌缩是允许的；任何尺度下都碰撞的尺寸抛出指明问题边的错误），旧凸路径下取最短面边的一半及可用的面内空间。`0` 返回未改变的副本；负/非有限尺寸、非正整数 `segments`、无效选择参数、未知边，以及开放或非流形输入均抛出指明问题边的说明性错误，不返回残缺几何；结果经后验证，几何无效时抛出错误而非返回（后验证失败绝不会静默钳制到接近零的尺寸）。例如，`box({ radius: 5 }).chamfer(1)` 把 10×10×10 立方体倒角为 24 个顶点和 44 个三角形，`box({ radius: 5 }).fillet(1, 4)` 以每边四段圆弧使其圆角。已计算门面公开相同方法和选项，解析为与具体网格相同的几何。

### 实体放样

`combine(...meshes)` 直接拼接多个闭合壳体的拓扑结构，生成一个预览网格，不执行布尔运算。装配体中的零件需要分别打印时可用它来预览；要把多个实体合并为一个实体，请使用 `union`。`combine` 的输入和返回值都是可组合的几何值，可与其他公共操作串联使用。

`inspect(geometries, observe)` 在求值时将解析后的具体网格传给回调，无需离开可组合的计算图。回调可调用公共分析接口或生成报告，`inspect` 原样返回第一个几何体。在回调中使用 `info(message, details)` 可将结构化报告数据附加到诊断信息中，同时保留解析后的几何体作为导出值。

`loftSolid(sections, options?)`（直接形式为 `loftSolidBase`）沿有序的已放置二维轮廓列表构建闭合、向外定向的实体。每个截面是 `{ contour, origin, xAxis, yAxis }`，按 `origin + u·xAxis + v·yAxis` 把其轮廓放到三维中，因此截面可独立收分、移位或倾斜。默认对应关系自动确定：顶点数相等时按索引配对，数量不等时按截面坐标中确定性的最近接缝（索引为平局裁决）匹配，再对归一化周长上的边中点做线性合并——每个三角形推进一环，四边形两边推进——因此源边界顶点全部保留，重复求值选定相同的接缝。用 `correspondence: 'index'`（严格：数量不等即拒绝）或 `correspondence: 'auto'` 强制行为，并用接缝锚点固定显式配对顶点，例如 `anchors: [{ a: 0, b: 3 }]`（下截面顶点 `a` 与上截面顶点 `b` 配对；锚点把环分成跨度，须在两个环上保持相同顺序）。第一个截面逆截面顺序封口，最后一个沿截面顺序封口（即 `extrude()` 的约定，经穿孔盖三角化）；`caps: false` 时两端开口。每个截面必须只有一个外多边形且绕向一致（一致顺时针的截面会被接受并翻转朝外；方向混合则拒绝），坐标系必须有限且轴非零、非平行，相邻截面不得重合——违例抛出指明问题截面、孔或锚点的说明性错误，不产生几何。缺失或变更的孔 ID、交叉锚点和相交条带以相同方式拒绝。封口时构建的网格必须分析为 `printable`；`caps: false` 时仍必须是流形、定向一致且非退化，侧面相对于截面顺序朝外。例如，放样相距 4 的两个 10×10 正方形——原点分别为 `(0, 0, 0)` 与 `(0, 0, 4)`，`xAxis`/`yAxis` 为单位轴——得到的体积为 400、跨越 `z ∈ [0, 4]` 的可打印盒子。

通孔按稳定 ID 保持穿通：在每个截面上传 `holes: [{ id, polygon }]`（截面坐标中的环），或以与形状孔平行的 `holeIds` 把孔带在轮廓形状中。每个截面必须携带相同的孔 ID 集合；内壁相对外壁反向，盖面在孔周围三角化，因此通道保持畅通。孔按 ID 匹配，绝不按列表位置匹配。

```ts
const mesh = loftSolid([
  { contour: rect({ size: 10 }), origin: v3(0, 0, 0), xAxis: v3(1, 0, 0), yAxis: v3(0, 1, 0) },
  { contour: rect({ size: 10 }), origin: v3(0, 0, 4), xAxis: v3(1, 0, 0), yAxis: v3(0, 1, 0) },
])
```

双通道导管缩减段——宽大方形垫面收分到更小、移位的八边形颈部，两条孔道贯穿（第二个截面中孔道按交换后的顺序列出，按 ID 匹配）：

```ts
const bore = (cx, size) => [v2(cx - size / 2, -size / 2), v2(cx + size / 2, -size / 2), v2(cx + size / 2, size / 2), v2(cx - size / 2, size / 2)]
const ductSection = (contour, z, flip) => ({
  contour,
  origin: v3(0, 0, z),
  xAxis: v3(1, 0, 0),
  yAxis: v3(0, 1, 0),
  holes: flip
    ? [{ id: 'bore-b', polygon: bore(3, 3) }, { id: 'bore-a', polygon: bore(-3, 2) }]
    : [{ id: 'bore-a', polygon: bore(-4, 2) }, { id: 'bore-b', polygon: bore(4, 3) }],
})
const duct = loftSolid([
  ductSection(rect({ size: 20 }), 0, false),
  ductSection(rect({ size: 16 }), 3, true),
  ductSection(regularPolygon({ sides: 8, radius: 7 }), 6, true),
])
```

这是一个已计算值（用 `.compute()` 解析，或在雕刻表达式中使用）；`loftSolidBase` 是同一次调用的直接、await 形式。

### 带孔平面面

`planarFace({ outer, holes, normal? })`（直接形式为 `planarFaceBase`）由共面的三维环构建有向的开放网格贴片——例如贴合邻接表面的穿孔电子面板，无需手工拼三角形。`outer` 与 `holes` 的每个条目（默认无）是三维点数组（`Vector3`、`[x, y, z]` 或 `{x, y, z}`）。平面由外环面积向量推导；无 `normal` 时外环绕向决定朝向，可选 `normal` 必须平行于该平面，并据此定向面。孔绕向可为任一方向，内部会归一化。通过局部坐标系投影这些环，校验（简单、共面、孔严格在外环内、孔互不相交且不接触、随尺度而变的容差），并通过二维轮廓三角化；每个输入边界段——包括沿直边细分后的共线分段——在结果中恰好出现一次，返回的顶点是按输入顺序排列的输入点（先外环后孔），因此邻接壁面可复用这些索引/顶点来缝合闭合实体，无需焊接或布尔运算。退化、自交、非共面、接触或嵌套的环，以及不平行的法线，都会以指明问题环/顶点的错误拒绝，不产生几何；输入绝不会被修改。已计算门面接受已计算的选项对象、外环、孔环或法线，语义相同。

```ts
// Perforated electronics panel on a tilted plane (socket cutouts stay open).
// Plane z = (9x + 8y)/60 = 0.15x + (2/15)y, so every point is exactly coplanar.
const onPanel = (x: number, y: number) => v3(x, y, (9 * x + 8 * y) / 60)
const panel = planarFace({
  outer: [onPanel(0, 0), onPanel(40, 0), onPanel(40, 30), onPanel(0, 30)], // tilted quad
  holes: [
    [onPanel(8, 8), onPanel(16, 8), onPanel(16, 14), onPanel(8, 14)], // socket cutout
    [onPanel(24, 18), onPanel(32, 18), onPanel(32, 24), onPanel(24, 24)], // second cutout
  ],
})
// `panel` is computed geometry; resolve it (as in sculpt expressions, where
// it can be used directly) to the open patch: area = outer area - cutouts,
// all boundary segments occur once. Thicken the resolved patch for a plate:
const solid = (await panel.compute()).thicken(2)
```

### 网格投影与加厚

`mesh.project(normal, origin?)`（亦为 `projectMesh`）按正交方式把网格投影到穿过 `origin`（默认 `(0, 0, 0)`）、法线为给定 `normal` 的平面上，返回与 `section` 相同的确定性平面坐标系中的投影三角形并集二维轮廓（`u` 是与归一化法线最不平行、投影到平面内的轴，`v = n × u`，点映射为 `((p − origin)·u, (p − origin)·v)`）。重叠投影被并集，无重复区域，投影轮廓中的孔显示为轮廓孔；投影后塌缩的三角形被跳过。零/非有限法线或非有限原点抛出错误。由于轮廓并集使用当前的二维后端，`project` 返回与轮廓布尔运算相同的 `MaybePromise` 形式（await 它，或经已计算门面使用）。例如，`box({ radius: 1 }).project(v3(0, 0, 1))` 是面积为 4 的 2×2 正方形投影；沿 `v3(1, 1, 0)` 投影得到面积为 4√2 的斜投影。

`mesh.thicken(thickness)`（亦为 `thickenMesh`）把平面、可定向的流形开放贴片变为闭合实体：每侧沿贴片法线偏移厚度的一半（正侧保留输入绕向，负侧反向），每条边界环——外环与孔缘一样——用边壁缝合，因此两侧恰好相距 `thickness`。非正/非有限厚度、低于贴片坐标量级处浮点分辨率的厚度（两侧会舍入到一起）、空网格、任何闭合或反绕连通分量、曲面/弯曲（非平面）贴片、非流形边或顶点，以及定向不一致的面，都抛出说明性错误；源网格绝不被修改。例如，把平坦的 4×4 正方形贴片加厚 2，得到体积 32 的可打印 4×4×2 板；带 2×2 孔的 4×4 框贴片加厚 2，得到孔贯穿实体的可打印框（体积 24）。

### 壳体 / 中空

`mesh.shell(thickness)`（辅助形式为 `shellMesh`）把闭合实体挖成均匀壁厚的中空体：外表面保持不变，追加一个反向的内偏置腔壳（不共享顶点），结果是一个闭合、定向一致的双壳网格，其有符号体积为外体积减腔体积。每个内面与外面的平行距离为 `thickness`，内角位于偏置面平面的交点，因此平面实体在边和角处保持精确厚度。在曲面壁上，偏置按面片进行——厚度对每个三角形面成立，误差随构造时选择的采样密度（`generation.grain`、`segments`）缩小。输入必须闭合、流形、定向一致且体积为正；非正/非有限厚度、开放/非流形输入，以及使腔塌缩或翻转的厚度都抛出说明性错误，源网格绝不被修改。`shell` 本身不带开口或排水孔——之后用普通减法切出。例如，`box({ radius: v3(10, 5, 3) }).shell(1)` 得到体积 624、腔体 18×8×4 的可打印中空盒。

### 网格细分与抽减

`mesh.subdivide(iterations?)`（亦为 `subdivideMesh`）应用 Loop 细分：每次迭代使三角形数乘以 4（`faces × 4^iterations`；尺寸精确），内部顶点用 Warren β 规则，内部边点用 3/8–1/8 规则，边界顶点/边则用 3/4–1/8 与中点规则，使边界环在拓扑上保持（每条边界边每迭代拆为两段）。`mesh.decimate(targetTriangles)`（亦为 `decimateMesh`）贪心塌缩通过链路条件且保持流形、无重复面的最短边（按端点索引定平局），使幸存顶点移到边中点；每次内部塌缩使数量减少 2。碰到边界的边绝不塌缩，因此开放网格的边界环——顶点位置与边数——精确保持，闭合网格保持闭合。停止条件：细分在请求迭代次数后停止（`0` 返回未改变副本；负数/非整数次数抛出错误）；抽减在达到或低于目标时停止，或者在没有保持拓扑的塌缩剩余时更早停止。`decimateMeshDetailed(mesh, target)` 返回 `{ mesh, sourceTriangles, targetTriangles, achievedTriangles, reachedTarget, stoppedReason: 'target' | 'topology', collapses }`，使达到的数量始终可见；`decimateMesh`/`mesh.decimate` 只返回网格。非流形、定向不一致或畸形输入（边被 >2 个面共享、面顶点集重复——含反绕的“枕头”重复面、断开的顶点扇、边界顶点关联 ≠0/2 条边界边、无效索引、非有限坐标）抛出指明该状况的错误；输入绝不被修改。例如，`box({}).subdivide(1)` 把 12 三角形立方体变为 48 个闭合三角形，随后 `.decimate(24)` 把它降向 24 个三角形，并在拓扑先阻止时报告 `achievedTriangles`。

### 局部坐标系

`frame({ origin, z, xHint })`（直接形式为 `frameBase`）构建正交归一的局部坐标系：`z` 被归一化，`xHint` 投影到与 `z` 垂直的平面并归一化为 X 轴，`Y = Z × X`。`origin` 默认为 `(0, 0, 0)`，`z` 默认为 `(0, 0, 1)`。无 `xHint` 时，X 由与 `z` 对齐最少的世界基轴推导（XYZ 平局顺序）。零/非有限的 `origin`、`z` 或 `xHint`，或与 `z` 平行的提示轴，抛出指明问题输入的错误，不产生几何。

- `frame.point(p)` 映射局部点（`origin + R·p`）；`frame.direction(d)` 映射局部方向（`R·d`，无平移）。
- `frame.inverse()` 是逆坐标系；`parent.compose(child)` 先应用 `child`，再应用 `parent`。
- `frame.mirror()` / `frame.mirror('x'|'y'|'z')` 对该局部轴取负；`frame.mirror(normal, origin?)` 把坐标系沿给定平面反射。两次以相同参数镜像可恢复原始坐标系。手性（行列式符号）在组合、求逆和镜像中保持。
- `frame.place(mesh)` 只变换网格的每个唯一顶点一次，并在行列式为负时把每面的绕向交换一次——因此闭合实体的镜像放置保持正的有符号体积，无需手工反转三角形。源网格绝不被修改。

已计算门面接受已计算的 `origin`/`z`/`xHint` 字段（或已计算选项对象），并公开相同方法；修改参数按上方完全相同的即时语义解析。

```ts
// Repeated angled brackets: one bracket built upright, placed by frames.
const bracket = box({ radius: v3(6, 1, 1), center: v3(0, 0, 6) })
const brackets = [0, 1, 2].map((i) =>
  frame({
    origin: v3(i * 20, 0, 0),
    z: v3(Math.sin(i * 0.6), 0, Math.cos(i * 0.6)), // tilt increasing with i
    xHint: v3(0, 1, 0),
  }).place(bracket)
)
const mirroredBracket = frame({ origin: v3(60, 0, 0) }).mirror('x').place(bracket)
```

## 影响与权衡

- **精度在运算前确定。**在串联布尔运算或拉伸之前，针对最小特征设置 `generation.grain`、各构造器 `segments` 与 `generation.maxEdgeLength`。轮廓或网格存在之后修改它们不会改变该值；需按新密度重建或重新编译模型。
- **近似会被继承且不可逆。**布尔或拉伸结果无法在不从源头重建操作数和运算的情况下重新细分为更平滑的曲线。近似误差不按特征追踪，可能在串联运算中累积。
- **曲面边界可能小于名义尺寸。**采样圆的多边形可能略小于名义直径，因为有限的直线段替代了理想圆弧。[验证技能](https://github.com/emedware/tsculpt/blob/main/skills/tsculpt-validation/SKILL.md)描述了检查尺寸时应允许的容差。
- **导出以网格为原生格式。**受支持的格式（STL、OBJ、AMF、X3D、DXF）序列化细分后的几何；没有 STEP 或 IGES 等精确曲线或 B-rep 交换格式，也不支持 NURBS。
- **以网格为原生格式适合三维打印。**默认导出为 STL，验证侧重于防水性、流形性、定向与可打印性；三角形网格是切片软件的原生输入。

## 这为何有助于缓存

因为每个中间结果都是具体的顶点或网格数据，计算节点可以缓存其已解析结果，未变化的分支无需重复采样或运算即可复用。已计算运行时把每个节点的已解析结果备忘，并在输入变化时使依赖者失效（见 [`builders.md`](builders.md)）。

当前范围：单次渲染内的逐节点备忘已经实现；修改 `generation` 全局值（例如 `grain`）会在下一次渲染前使复用的模块级导出的依赖链失效（`computed-runtime`）。
