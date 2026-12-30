---
title: 几何阵列
---

# 几何阵列

为网格和轮廓提供线性、网格和圆形复制，让重复特征无需手写循环或临时并集即可创建。

## 工作原理

### 线性阵列

`linearArray(count, step)` 以 `i·step` 的偏移放置 `count` 个副本，其中 `i = 0…count−1`，并返回组合后的几何；`count = 1` 时原样返回源几何，`count < 1` 或 `step` 非有限时抛出错误。

当以 `count: 3` 和 `step: (5, 0, 0)` 对单位立方体做线性阵列时，结果包含三个副本，其包围范围从 `x = -1` 到 `x = 11`，体积等于三个立方体的体积。

当 `count` 为 1 时，结果与源几何具有相同的面和顶点，并且不调用布尔运算。

当 `count` 为 0 或负数时，抛出说明性错误。

### 网格阵列

`gridArray(counts, spacing)` 沿每条轴在 `counts` 范围内的每个整数网格位置以给定的间距放置副本，并返回组合后的几何；某条轴上的数量为 1 时，该轴不产生复制。

当以计数 `(2, 2, 1)` 和间距 `(5, 5, 0)` 对立方体做网格阵列时，结果包含四个副本，体积等于四个立方体的体积。

当计数为 `(1, 1, 1)` 时，结果等于源几何，不进行布尔运算。

### 圆形阵列

`circularArray(count, options)` 绕穿过中心的一条轴旋转 `count` 个副本：完整一圈（默认 `angle = 2π`）时，副本按 `angle / count` 间隔布置，末端不重复；显式给出部分角度时，副本从 `0` 到 `angle`（含端点）按 `angle / (count − 1)` 间隔布置。

当以 `count: 4` 绕 Z 轴对盒子做圆形阵列时，结果包含四个副本，分别位于 0°、90°、180° 和 270°，体积等于四个盒子的体积。

当提供 `count: 3` 和 `angle: π/2` 时，副本位于 0°、45° 和 90°。

当 `count` 为 1 时，结果等于源几何。

### 网格组合模式

网格阵列默认用布尔并集组合副本，也支持 `mode: 'merge'`，把所有副本直接拼接为一个网格而不进行布尔运算；对于不重叠的副本，顶点索引有效，面数为 `count × sourceFaceCount`。每个副本保留自己的顶点索引（不跨副本焊接顶点），因此即使副本互相接触，顶点数也等于 `count × sourceVertexCount`。

当两个重叠或接触的盒子以并集模式阵列时，结果是单个经布尔合并的实体。

当以 `mode: 'merge'` 阵列三个互不相交的盒子时，结果的面数是源面数的三倍，并且不调用布尔后端。

当合并两个仅在单个顶点处接触的单三角形网格副本时，结果有六个顶点和两个面，第二个面的索引为顶点 3–5。

### 轮廓阵列

`AContour` 提供 `linearArray`、`gridArray` 和 `circularArray`，放置语义与网格阵列相同，并用轮廓布尔后端组合副本。

当以大于正方形边长的步长对两个正方形做线性阵列时，结果轮廓包含两个形状，其三角化面积等于正方形面积的两倍。

### 通用特征阵列

`featurePattern(options)`（已计算）、`featurePatternBase(options)`（基础异步函数）和 `mesh.featurePattern(options)` 在宿主网格的站点上重复执行特征。站点来源可以是调用方放置（帧数组、帧选项 `{ origin, z, xHint }` 或 `{ id, frame }`）、按弧长采样的三维折线（`{ points, count?, distances?, closed?, xHint? }`），或选中共面平面上的面坐标（`{ face, coordinates, frame?, xHint? }`，其中 `face` 为持久面选择句柄或面索引，坐标为 `[u, v]`）。

曲线站点在给出 `count` 时按弧长均匀采样（默认 `points.length`；开放曲线包含两端，闭合曲线不重复终点），或在显式 `distances` 处采样；`xHint` 可覆盖推导的 X 轴（未提供时曲线使用切线，面坐标使用面帧 X 轴）。面坐标在提供 `frame` 时通过该帧映射，否则通过选中面的面积加权质心、法线和最小对齐基映射，因此同一平面的重采样保持放置稳定。

`ids` 按输入顺序提供稳定站点标识（默认从 0 开始），必须唯一且数量匹配；`exclude` 列出要跳过的站点 id 或索引。排除在验证任何活动站点或调用任何特征之前生效，被排除的站点不会被访问，报告仍按输入顺序记录所有站点及其 id 和 `excluded` 状态。

`orientation` 对显式帧默认 `'frame'`（保留给定轴），对曲线和面来源默认 `'inward'`（帧 Z 沿局部面法线指向宿主内部）。`'normal'`/`'outward'` 让 Z 对齐向外面法线，`'tangent'` 仅用于曲线（Z 沿切线），`'frame'` 仅用于提供帧的面来源。每个活动站点会在 `tolerance`（默认 `max(1e-6, 包围盒对角线 × 1e-7)`）内吸附到最近宿主表面点，报告记录起点、向外 `normal` 和帧。

`feature` 可以是孔规格模板（规格未给 frame/origin 时由阵列注入站点帧），或接收 `{ index, id, frame, origin, normal, tangent? }` 并返回 `HoleSpec` 或切削网格的回调。孔规格通过 `holesMesh` 批量处理：相互独立的平面切削只重建一次共享面，重叠切削保持站点顺序；切削网格按站点顺序依次相减；混用两类结果会抛出错误。

无效配置（数量、距离、id、排除、方向、公差、缺少 feature，或混用孔/切削结果）抛出说明性错误。特征回调抛出异常或返回无效结果时会在对应站点的 `failedSites` 中报告；若任一活动站点离开宿主表面或选中面、面选择未解析或特征失败，返回 `{ report: { ok: false, status: 'unresolved', failedSites }, mesh: undefined }`，其中包含失败站点的 `index`、`id` 和消息；不会提交部分网格，且在所有活动站点解析成功前不会调用任何特征。`report` 还包含 `appliedSites`、`excludedSites`、逐站点状态/帧/法线以及网格计数和体积。输入不会被修改，现有 `linearArray`、`gridArray` 和 `circularArray` API 保持不变。

可运行示例见 [`example/features/patterns.sculpt.ts`](https://github.com/emedware/tsculpt/blob/main/example/features/patterns.sculpt.ts)：六个孔沿平板上的曲线折线布置并跳过第三个站点（控制台检查局部法线），另有使用面坐标的 `acrossFaces` 导出。

### 已计算阵列的访问

阵列方法在已计算的网格和轮廓门面中公开，解析为与基础方法相同的几何。

当调用 `box({}).linearArray(3, v3(5, 0, 0))` 时，结果为已计算几何，解析为三副本并集。

当调用 `square({ size: 1 }).linearArray(2, v2(2, 0))` 时，结果为已计算几何，解析为双形状轮廓。

## 示例

<<< @/demos/pattern.sculpt.ts

<Demo name="pattern" />

## 另见

- [快速开始](./quickstart.md)
