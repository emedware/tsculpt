---
title: 集成示例
translationPending: true
---

# 集成示例

这些可运行示例把建模、参数、制造与检查功能组合成完整对象。每个文件都在 `example/parameters/integration/` 下提供默认与非默认参数文档。制造库参数位于 `libraries:` 分组的 `tsculpt/manufacturing` 命名空间。

示例演示 `tsculpt/manufacturing` 的高层工作流，而不是本地间隙公式、标签查找适配器或冻结的网格数据。示例从当前求值上下文读取共享打印控制；`example/integration-calibrations.mjs` 提供显式的 PLA 与 PETG 夹具记录。普通导出直接返回组合几何；标准打印特征、排液与配合检查由宿主或测试执行，不在每次预览求值时打包、导出或格式化报告。

- **衣帽架** — 通过共享配合解析，依据 **Rod diameter** 和当前共享打印上下文（**Fit** 与 **Input allowance mode**/**Input allowance per side**，由夹具记录校准）统一驱动所有轮毂、脚座和挂钩的孔/轴直径。几何直接使用解析后的公/母轮廓、插口构件及其共享尺寸结果，而不是诊断报告；`foot` 用同一个解析结果同时确定孔径与插口构件。`hub` 是单独的轮毂可打印导出，默认导出依据共享成员定义装配整架，`multipart` 为 3MF 输出排列可打印零件（展示杆保留为参考几何）。历史轮毂的耗时记录在基准指南中。
- **乐高积木与薄板** — 使用可组合的 box、cylinder、gridArray、union 与 subtract 值构建带开口底部腔体与规则凸点/管柱的积木和薄板，无需作者管理的网格缓存；宿主与测试按所选 **Process profile**（`fdm`、`fdm-fine`、`sla`）运行 `analyzePrintFeatures`；保存的非默认配置只选择一次 `sla`，宿主报告即采用 0.3 mm 壁厚下限。堆叠预览保留独立的就位检查，并用公开布尔交集证明没有意外实体重叠。
- **电子外壳** — 共享模型控制定义尺寸、电路板避让区、安装座、按键、通风孔、刻字与可选密封垫。配合、工艺、补偿与验证限制来自共享打印上下文（**Printer**、**Material**、**Fit**、**Input allowance per side**、**Orientation**、**Feature class**、补偿和验证限制）；底面与按键轮廓通过 `matingProfiles` 解析，板安装座使用 `fastenerSeat`，卡扣紧固使用 `printJoint`，孔径修正在特征构建时应用。每个零件的唯一定义同时提供几何、角色以及装配/打印摆位，供预览与 `multipart` 导出共用；多零件输出不包含参考 PCB，预览不执行导出往返。
- **关节臂** — 销轴与孔几何从 `matingProfiles` 解析；唯一定义提供每个零件在预览与多零件输出中的摆位，有效姿态遵循正运动学，**Obstruction** 通过 `checkAssemblyPath` 运行碰撞与最小间隙检查。
- **管道歧管** — 入口和分支沿共享框架放样，内部方孔直接为 `sectionSize - 2 * wall`，**Branch gap** 控制间距；壁厚检查与中空通道排液由宿主/测试通过 `analyzePrintFeatures` 与 `drainCavities` 执行，而不是在每次导出求值时调用。

## 在查看器或 CLI 中运行

```sh
npx tsculpt dev
npx tsculpt dev example/electronics-enclosure.sculpt.ts
npx tsculpt compile example/coat-rack.sculpt.ts -e hub -o hub.stl
npx tsculpt compile example/lego.sculpt.ts --params-file example/parameters/integration/lego.alternate.yaml -o plate.stl
npx tsculpt compile example/electronics-enclosure.sculpt.ts --params-file example/parameters/integration/electronics-enclosure.alternate.yaml -o enclosure.stl
npx tsculpt compile example/articulated-arm.sculpt.ts --params-file example/parameters/integration/articulated-arm.alternate.yaml -o arm.stl
npx tsculpt compile example/duct-manifold.sculpt.ts --params-file example/parameters/integration/duct-manifold.alternate.yaml -o manifold.stl
```

## 示例与控制项

| 示例 | 导出与控制项 | 配置文档 |
|---|---|---|
| [衣帽架](../../../example/coat-rack.sculpt.ts) | 已装配衣帽架（默认预览）、`hub`/`hangerHub`（单独可打印轮毂，**Show rods** 仅预览）、`multipart`（可打印零件 3MF）、`foot`、`centerHooks`、`sideHooks`；模型控制 **Rod diameter**、**Socket depth**、**Foot angle from vertical**、**Hook reach**、**Rod angle from vertical**；共享制造控制 **Fit** 与 **Input allowance per side** | `example/parameters/integration/coat-rack.{default,alternate}.yaml` |
| [乐高积木与薄板](../../../example/lego.sculpt.ts) | `brick`（默认，**Height**）、`brickStandard`、`plate`，仅预览的 `assembly` / `stacked`；共享 **Process profile**（`fdm`/`fdm-fine`/`sla`）用于打印特征限制 | `example/parameters/integration/lego.{default,alternate}.yaml` |
| [电子外壳](../../../example/electronics-enclosure.sculpt.ts) | `assembly`（默认且仅预览）、`multipart`、`base`、`lid`、`buttons`、`gasket` 可打印零件；`pcb` 仅作参考；`exploded` 仅预览。模型控制覆盖尺寸、电路板避让区、安装座、**Fastening**（`insert`/`snap`）、**Button diameter**、通风孔、**Label**、可选 **Gasket**、**Engrave depth** 与 **Exploded**。共享制造控制（`libraries: tsculpt/manufacturing`）覆盖 **Printer**、**Material**、**Fit**、**Input allowance per side**、**Orientation**、**Feature class**、补偿收缩/孔径修正/首层让位以及最小壁厚/特征尺寸。多零件输出不包含 PCB。 | `example/parameters/integration/electronics-enclosure.{default,alternate}.yaml` |
| [关节臂](../../../example/articulated-arm.sculpt.ts) | `assembly`（默认且仅预览）、`multipart`、`obstructed`、`base`、`link1`/`lowerLink`、`link2`/`upperLink`、`pin`/`basePin`/`elbowPin`/`tipPin`、`obstacle`。控制项覆盖两关节角度、连杆长度与截面、销轴直径与间隙、底座直径以及 **Obstruction**。 | `example/parameters/integration/articulated-arm.{default,alternate}.yaml` |
| [管道歧管](../../../example/duct-manifold.sculpt.ts) | `manifold`（默认，别名 `duct`/`complete`）、`inspection`（别名 `section`/`cutaway`）。控制项覆盖 **Outlet angle**、**Section size**、**Wall thickness** 与 **Branch gap**。 | `example/parameters/integration/duct-manifold.{default,alternate}.yaml` |

各零件导出共享构建坐标与标签。参数标签、默认值、类型和范围在每个导出签名中单一声明；零件导出仅暴露影响自身网格的控制项，共享标签在各导出间保持一致声明。制造控制来自共享打印上下文而不是模型参数。打印摆位与预览从同一成员定义派生，姿态或爆炸控制不会改变零件打印坐标。宿主、测试及显式装配检查呈现配合间隙、打印特征限制、排液状态与碰撞结果；普通预览求值不在模型中打包、格式化或运行分析。

## 检查

`npm run test:smoke` 在所有导出上以默认值和有效参数边界编译，检查尺寸、体积、多零件摆位和拓扑，并通过 CLI 比较非默认配置文档。集成测试还会通过查看器解码器加载提供的参数文档，应用查看器控制编辑，分别通过查看器 worker 与 CLI 求值保存的配置（比较边界以及衣帽架经校准的插口直径），在预览之外执行多零件导出与回读，在 PLA 与 PETG 夹具选择下评估独立导出的零件，并断言公开制造分析结果与解析后的间隙（配合来源/间隙、配合直径、打印特征限制、排液与装配路径结果），而不是旧式间隙公式或冻结网格数据。 当前衣架的验收指标见[基准指南](./benchmarks.md)。
