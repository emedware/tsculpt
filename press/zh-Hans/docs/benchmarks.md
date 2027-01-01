---
title: 基准测试
---

# 基准测试

对固定的几何工作负载做可重复的测量，这样优化工作可以对照基线而不是估算值来判断。计时是墙钟时间且与机器有关（仅供参考——只在同一环境内比较，并报告分布而不是单个数字）；报告中的几何计数和拓扑指标是精确值。

具体的后端候选比较见[后端优化评估](./geometry-backend-optimizations.md)。

## 运行

```sh
npm run benchmark
# machine-readable JSON written to ./benchmark-report.json and printed to stdout
# (prefix with --silent, or run `node scripts/benchmark.mjs`, for stdout that is
# JSON only, without the npm banner)
npm run benchmark -- --out /tmp/baseline.json --warm 5
```

选项：`--out <path>`（默认 `benchmark-report.json`，已被 git 忽略）、`--warm <n>`（每个测试件的热身样本数，默认 3）、`--cold <n>`（冷样本数，默认 1；只接受 `1`——同一进程内的重复属于热身样本，因此 `--cold > 1` 被拒绝而不是误标；重复次数用 `--warm` 指定）。该命令通过 [scripts/benchmark.mjs](https://github.com/emedware/tsculpt/blob/main/scripts/benchmark.mjs)，在真实后端集成配置（`npm run test:integration`，即真实的 ts-csg WASM 后端）下运行 [src/integration/benchmark.integration.test.ts](https://github.com/emedware/tsculpt/blob/main/src/integration/benchmark.integration.test.ts)——每个测试件在一个全新进程中运行一次（这样每个测试件的冷样本组是真正进程级冷启动），然后合并各部分报告。如果某次运行失败或报告模式/后端检查失败，退出码为非零，且在这种情况下子进程的 stdout/stderr 被转发到 stderr。直接运行该集成文件则改为在一个进程中运行所有测试件（仅用于诊断）。

## 测试件

- **`coat-rack-hub-parameter-sequence`**——**参考**（原始）枢轴工作负载，保留其原始 ID：`src/integration/coat-rack-reference.ts` 中冻结的尖枢轴，在唯一底平面处由显式的 ts-csg 方块减法削平（后端 `ts-csg-wasm`），固定参数序列 `{'Socket depth', 'Foot angle from vertical'}` = (20, 25)、(25, 32)、(30, 35)。一个样本运行整个序列。
- **`coat-rack-hub-direct-parameter-sequence`**——**直接**枢轴工作负载：`example/coat-rack.sculpt.ts` 的 `hub` 导出（`hangerHub` 别名），它直接构建可打印的底座（脊轮廓 + 顶盖，无减法；后端 `Mesh`），使用同一固定参数序列。并排报告两个测试件，可以把相同输入下的直接构造与原始布尔工作负载区分开。
- **`four-cylinder-cut`**——一个 80×60×3 的板减去四个互不连通的贯通圆柱的并集（r=2、h=3.2、26 段，位于 (±30, ±20)）；这是 ts-csg 对照测试件。
- **`angled-brackets-direct`** / **`angled-brackets-frame`**——一对直接/公开测试件（`add-local-coordinate-frames`）：每个样本运行倾斜步参数序列 `[0.3, 0.5, 0.7]`（样本内做参数编辑；只测量最后一步），每一步以相同的采样放置同一个 12 三角形支架的 12 份副本，既可通过手工构建旋转/平移矩阵，也可通过 `frame({ origin, z, xHint }).place(mesh)`。在解读计时之前，每次构建必须通过边界/体积/绕序/拓扑门控，并与配对构建的实际几何交叉比较（不计入计时、已缓存）——顶点位置、边界、体积和三角形计数——而不只是与常量比较。冷样本和热身重复运行完全相同的序列，因此报告的几何必须完全一致；该测试件**不**测量滑杆编辑下的预览缓存复用（那种一致性——改两次参数并与急切求值匹配——由单元测试套件覆盖）。报告记录三角形计数（每个支架 12 个，总计 144 个），并把 `booleanCalls` 记录为计时构建周围布尔减法计数器（`generalSubtractStats` + `planarSubtractStats`）的*实测*差值，两个版本都期望为 0。冷样本/热身样本的其余部分遵循下文的一致性协议。

- **`planar-face-direct`** / **`planar-face-public`**——一对直接/公开测试件（`add-planar-face-with-holes`）：每个样本运行倾斜序列 `[0.3, 0.5, 0.7]`，对应平面 `z = tilt·x` 上的一块 20×12 面板，带一个 4×4 缺口（穿孔电子面板）。直接版本把面板手工分解成 4 条带四边形（8 个三角形）；公开版本通过 `planarFace({ outer, holes })` 以相同采样构建同样的环。在解读计时之前，每次构建必须通过尺寸/面积门控（`224·√(1+tilt²)`）、绕序（面法线与平面法线一致）、边界（恰好是 8 个输入线段，开放面片）和非流形门控，并与配对构建的面积、边界、三角形/顶点计数和按坐标计的边界线段集合交叉比较（不计入计时、已缓存）。报告记录三角形计数（8 个）和 `booleanCalls`（布尔减法计数器的*实测*差值，期望为 0）。这些测试件刻意是开放面片，因此豁免下文统一的 `printable` 报告门控（其精确边界是 8 条边）。冷样本/热身样本遵循下文的一致性协议。

- **`solid-loft-duct-direct`** / **`solid-loft-duct-public`**——一对直接/公开测试件（`extend-solid-loft-correspondence`）：每个样本运行孔径序列 `[0.8, 1, 1.2]`，对应一个双通道管道缩小件（外方形从 20 收缩到 16 再到 12，在 8 个边界点采样，两个持续存在的方形孔道）。直接版本手工构建索引条带（外侧向外，孔道反向）并通过 `planarFaceBase` 构建穿孔盖面；公开版本以相同采样、通过计算得到的 `loftSolid` 构建同样的截面，后续截面上孔道 id 的列出顺序互换。在解读计时之前，每次构建必须通过尺寸/体积（扣除两个孔道后的解析截锥体积）、绕序（`printable`）、边界（0）和非流形（0）门控，并与配对构建的体积、边界和三角形计数交叉比较（不计入计时、已缓存）。报告记录三角形计数和 `booleanCalls`（布尔减法计数器的*实测*差值，两个版本都期望为 0）。冷样本/热身样本遵循下文的一致性协议。

- **`solid-fillet-rim-direct`** / **`solid-fillet-rim-public`**——一对直接/公开测试件（`extend-solid-fillet-selection`）：每个样本运行边缘半径序列 `[1, 2, 3]`（只测最后一步），以相同采样（`segments: 4`，位置种子加连通环扩展）只对一个 96 段、直径 50、高 8 的圆柱的上边缘环做圆角化，既可通过具体圆柱上的 `filletMesh` 辅助函数，也可通过计算门面。在计时之前，每次构建必须通过边缘内缩（最后一步为 3）、边界、体积（低于直圆柱）、绕序、边界（0）和非流形（0）门控，并与配对构建做不计时的交叉比较。报告记录三角形计数和布尔调用（实测计数器差值，期望为 0）。冷样本/热身样本的其余部分遵循下文的一致性协议。
- **`standard-brick`**——`example/lego.sculpt.ts` 中的标准 48 段 4×2 积木（31.8 × 15.8 × 9.6 mm 本体，8 mm 节距上八个 r = 2.4 mm 凸点、0.5 mm 重叠，1.2 mm 侧壁与 1 mm 顶板构成 29.4 × 13.4 × 8.6 mm 腔体，三个环形管由 x = −8、0、8 处的外圆柱减内圆柱构成）。每个样本运行一次 `src/integration/standard-brick-fixture.ts` 的测试件图（九操作数凸点并集、腔体减法、环减法、四操作数并集）。在解读计时之前，结果必须不超过 5,000 三角形上限、可打印且边界/非流形边为 0，并在体积（相对 5e-6）与面积（相对 1e-5）上匹配解析 48 边形参考；精确坐标二进制 STL 不得有坏边、同向边或退化三角形。冷样本/热身样本遵循下文的一致性协议。


对每个测试件，报告把 **cold** 样本（该测试件自己的基准进程中的第一次运行，DI/WASM 初始化仍在进行）与 **warmed** 重复区分开，并把每个样本拆成各阶段：`evaluateMs`/`computeMs`（构造 + CSG 计算）、`packMs`（把顶点/面数组具体化，打包/传输的代理）、`analyzeMs`（几何统计）。

## 报告模式（版本 1）

```jsonc
{
  "schemaVersion": 1,
  "generatedAt": "<ISO timestamp>",
  "environment": { "node": "...", "platform": "...", "arch": "...", "cpus": 0 },
  "backend": "ts-csg-wasm",   // first (reference) fixture's backend, kept for schema-1 compat
  "backends": ["Mesh", "ts-csg-wasm"],   // every fixture backend actually used
  "fixtures": [
    {
      "id": "coat-rack-hub-parameter-sequence",
      "description": "...",
      "parameters": { /* fixed fixture parameters */ },
      "groups": [
        {
          "kind": "cold" | "warm",
          "samples": 0,
          "totalMs": { "count": 0, "minMs": 0, "maxMs": 0, "meanMs": 0, "medianMs": 0, "p95Ms": 0 },
          "stagesMs": { "evaluateMs": { /* same summary shape */ } },
          "geometry": {
            "backend": "ts-csg-wasm",   // per-fixture label: ts-csg-wasm (reference/four-cylinder) or Mesh (direct hub)
            "vertices": 0, "triangles": 0, "volume": 0, "area": 0,
            "expectedVolume": 0, "volumeError": 0,          // four-cylinder only
            "boundaryEdges": 0, "nonManifoldEdges": 0,      // open/non-manifold edges
            "printability": "printable"
          }
        }
      ]
    }
  ]
}
```

后端/存储优化候选（VectorMap 键、批处理 ts-math WASM、拉伸回退）单独评估，附实测的采纳/拒绝决策，见[几何后端优化](geometry-backend-optimizations.md)（`npm run benchmark:backends`）。

## 预览更新延迟（Chromium，streamline-preview-updates）

交互预览计时是墙钟时间且与机器有关；把它们当作分布，而不是绝对值。EntryViewer 发出 `performance.mark`s，这样 Chromium 跟踪可以区分一次编辑的各阶段：

| Mark | 含义 |
| --- | --- |
| `tsculpt:preview-queued` | 编辑已解析并提交到每个查看器各自的队列（至多一个正在运行 + 一个等待；队列空闲时立即分发） |
| `tsculpt:preview-cog` | 延迟 100 ms 的 cog 实际出现（持续等待截止） |
| `tsculpt:preview-geometry` | worker 几何已返回并交付给 Viewer（统计在此之后延迟到单独的分析 worker 执行） |
| `tsculpt:preview-frame` | 第一帧更新已呈现（几何之后的双 rAF） |

队列时间是同一编辑下 `preview-cog`/`preview-geometry` 减去 `preview-queued`；队列空闲时，worker 时间是 queued→geometry。用 `npx playwright test --config=e2e/playwright.config.ts e2e/preview-pipeline.spec.ts` 复现（快速编辑测试断言这些 mark 存在），并在 DevTools 中检查 `performance.getEntriesByType('mark')`。

变更前基线（Chromium 中的枢轴编辑，本次工作之前观察到）：启动提交了**两次**渲染（裸全局量，然后是解析后的默认值），一次枢轴编辑中 cog 显示了 **836 ms**，两次快速编辑显示了 **1,664 ms**（每次编辑都发布自己的渲染任务，同步打包分析推迟了几何）。

变更后对小型 `export-fixture` 方块的检查（开发服务器，Chromium）：启动恰好排队**一次**渲染（从排队 mark 起 queued→geometry ≈35 ms、→frame ≈113 ms）；单次 Width 编辑 queued→geometry ≈25 ms，**没有 cog mark**（在 100 ms 延迟之前就落定了）。枢轴规模的数值取决于几何代价；上面队列/cog/帧的区分才是大条目上要比较的内容。

直接底座枢轴检查（construct-coat-rack-sole-directly，在 `/module/coat-rack` 上对 30 次热身深度/角度编辑做 Chromium 跟踪，mark 按 queued→geometry→frame 顺序配对；n=29 对配对编辑，重复运行相近）：编辑到更新帧（queued→frame）**中位数 ≈46 ms，p95 ≈57 ms**——低于中位数 50 ms 以内的目标。拆分：queued→geometry 中位数 ≈15 ms（直接枢轴的 worker 构造；先前主导此阶段的 ts-csg 方块减法已消失），geometry→frame 中位数 ≈33 ms。没有出现 cog mark。剩余延迟是帧呈现——几何交付后的双 rAF（60 fps 时 ≈2×16.7 ms）加渲染——而不是几何或布尔运算；统计已经延迟离开这条路径。计时与机器有关。

## 正确性门控

基准测试在报告之前先断言正确性，这样更快的无效结果不会被误认为改进：每个**闭合实体**测试件必须有 0 条边界（开放）边和 0 条非流形边（枢轴门控适用于序列中**每个**参数状态，不只是最后一个，对参考和直接枢轴测试件都适用），枢轴体积在每个状态下必须为正，四圆柱体积在 26 边形孔道的解析值 1 mm³ 以内，每个测试件/组必须报告其期望的后端标签——参考枢轴和四圆柱对照为 `ts-csg-wasm`（不回退到 JSCAD，且未来的加速适配器不得通过给参考改名来掩盖基线），直接枢轴为 `Mesh`（证明没有布尔运算运行）。几何计数在 cold 组和 warmed 组之间也必须完全相同。

`planar-face-direct` / `planar-face-public` 测试件豁免 0 边界门控，因为它们按设计构建**开放**平面面片：其精确门控是 8 条边界边（4 条外加 4 条孔线段）、0 条非流形边，且 `area`（在上面模式中按组报告）与解析的外减孔面积匹配，并在直接构建与公开构建之间交叉比较。

直接与参考的等价性在 `src/integration/csg.integration.test.ts` 中断言（'direct hub matches reference sole construction'）：布尔调用为零（subtract/union/intersect 间谍）、闭合有向边关联（每条有向边恰好出现一次及其相反边——与三角形顺序无关）、底平面、盲孔止挡和口沿、边界在 0.05 mm 以内、体积在 0.1% 以内。实际观察到的一致程度更紧：三个状态的体积在 2 位小数上完全相同——默认值 313,433.02 mm³、最小值 (20, 25) 时 261,582.74 mm³、最大值 (30, 35) 时 366,813.36 mm³。冻结的参考回归（'hub box truncation (reference ts-csg) is closed'）仍运行真实减法，必须报告 `CsgResultMesh` 后端。

同一运行中的代表性热身计时（与机器有关；每个样本跑完整 3 状态序列）：参考 `evaluateMs` 中位数 ≈927 ms，直接版 ≈24 ms，即方块减法主导了原始枢轴编辑的代价；直接版总计（evaluate+pack+analyze）中位数为每次 3 编辑序列 ≈50 ms。

## 平面布尔切割（accelerate-planar-boolean-cuts）

被其跨越式底座方块截断的尖枢轴可以用三种方式计算：显式带盖平面切割（`hub.cutByPlane(v3(0,0,1), v3(0,0,-flatZ))`）、`subtract3`（分类已证明的跨越方块切割，并在一次打包的 Rust `csg_reduce` 调用中完成整个减法，其中 Rust `csg_difference` 应用其平面截断封盖），以及强制的通用 ts-csg（`generalSubtract3`，冻结的参考路径）。下表计时记录于打包单次调用改写之前的仅运算分发（枢轴和切割体预先构建，WASM 已热身），是本机热身重复的中位数——与机器有关，只在同一环境内比较：

| 路径 | Node 中位数 | Chromium 中位数 |
| --- | --- | --- |
| 显式 `cutByPlane` | ≈34 ms (n=9, 26–42 ms) | ≈17 ms (n=5, 16–30 ms) |
| 加速减法分发 | ≈33 ms (n=9, 31–51 ms) | ≈24 ms (n=5, 20–37 ms) |
| 强制通用 ts-csg 减法 | ≈285 ms (n=9, 280–304 ms) | ≈786 ms (n=5, 773–788 ms) |

加速结果的拓扑/几何检查（在 `src/integration/planar-cut.integration.test.ts` 中断言）：4,126 个顶点 / 8,248 个三角形，体积 313,433.02 mm³，与强制通用 CSG 的相对误差优于 1e-6，0 条边界边，0 条非流形边，可打印，底面位于平面 `z = -flatZ`，且每个盲孔止挡都作为顶点存在。`subtract3` 始终只做一次打包的 `csg_reduce` 调用——不存在 TypeScript 平面切割捷径——`planarSubtractStats.accelerated` 统计适配器分类出的严格跨越方块证明。Rust 在同一次调用内执行平面截断并验证闭合；部分覆盖、共面/模糊接触、仿冒方块以及封盖未闭合的切割会在该调用内回退到通用内核，冻结参考基线仍绑定在 `generalSubtract3` 上。

## 标准积木布尔归并

`optimize-boolean-performance` 变更将公开布尔运算改为一次打包的 `csg_reduce` 调用，并在 Rust 中修复/简化。参考机器（Intel Core i9-12900，Linux x86_64，Node v26.13.1；wasm-pack 发布构建；图测量为一次热身后的 3 个样本，CLI 为 5 个全新进程，预览为对 Vite 开发服务器的 3 次全新无头 Chromium 运行）测得：

| 阶段 | 基线 (9b3f502) | 之后 |
| --- | ---: | ---: |
| 批量凸点并集，三角形 | 148,352 | 1,634 |
| 腔体减法，三角形 | 149,330 | 1,636 |
| 环槽减法，三角形 | 2,990 / 2,990 / 1,000 | 384 / 384 / 384 |
| 完整积木，三角形 | （清理在 6 分 41 秒后停止） | 2,836 |
| 完整积木 体积 / 面积 | 2,036.802151 mm³ / 3,480.546316 mm²（参考） | 2,036.803215 mm³ / 3,480.5527 mm² |
| 冷启动 CLI（`tsculpt compile ... -f stl`） | 6 分 41 秒超时 | 中位数 1.41 秒 |
| 含分析的预览（`/module/lego`） | — | 中位数 1.24 秒 |

六步图共 6 次打包调用（图内打包输入 129 KB，输出 131 KB），在最终并集处达到 31,527 个原始三角形的峰值，随后由 Rust 简化。2,836 三角形结果的外部 `analyzeGeometry` 校验耗时 16.8 ms。积木保持水密、流形、可打印，与解析体积的相对误差为 5.2e-7；预算为冷启动 CLI ≤ 2 秒、含分析预览 ≤ 5 秒。完整的逐步计数、字节、调用次数、内存和策略表见变更文档 `stage-profile.md`。此处的传输总量包含后续的顶点压缩。

## 一致性协议

当前衣架按查看器的交互速度验收。对已预热的整架预览编辑插孔深度和支脚角度，测量从编辑入队到对应画面显示的耗时，记录环境、样本数、中位数和 p95。中位数目标低于 50 ms，同时验证插孔尺寸、配合和可打印性。30 对历史试验中，公开枢轴三状态求值的热中位数为 149.8 ms，历史直接构造为 26.1 ms。二者几何不同，此结果仅供参考。下述配对协议适用于几何和采样相同的优化方案。

在同一台机器和同一后端上运行成对交替试验，每个工作负载至少 30 对。分别报告 cold 和 warm 的中位数与 p95，并报告三角形计数和布尔调用。目标是持平或更好。调查任何变慢；如果中位数差的成对 95% 自助法区间完全位于零以上，则阻止完成。对噪声结果用更多试验重复。把墙钟测量排除在跨机器 CI 断言之外。
