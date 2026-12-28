---
title: 几何后端优化
---

# 几何后端优化评估

`evaluate-geometry-backend-optimizations` 变更中的实测决策。复现命令：

```sh
node scripts/benchmark-backend-optimizations.mjs            # full, ~131k-point corpus
node scripts/benchmark-backend-optimizations.mjs --quick    # smoke run
npm run benchmark:backends -- --out /tmp/backend-opt.json   # same, via npm
```

计时以真实时钟计且取决于机器（报告环境为 Node v26.13.1、linux x64、24 个 CPU）；等价性结果是精确的。测试台测量整个操作，包括编组与调用开销——逐调用 WASM 行包含 JS→WASM 跨边界和结果分配；VectorMap 行包含键构造和映射插入。每项基准以固定次数计时，不设隐藏预热：第一次计时作为 `firstRunMs` 报告（它带有该工作负载的 JIT 成本，但进程此前已经运行过其他负载，因此**不是**进程冷启动样本，也不作冷启动结论），并纳入统计（`count` 始终等于计时次数）。任一等价性检查失败（变换容差 1e-4、归一化 1e-5、拉伸体积 1e-3 与包围范围 1e-6——见 §2–3），或**存在**的 WASM 构建产物导入/实例化失败时，测试台以非零状态退出。真正缺失的构建产物记为 `availability: "absent"`，不视为致命错误。

## 1. VectorMap 键——采用嵌套数值键

当前（变更前）：字符串键 `` `${qx},${qy},${qz}` ``，作用于量化坐标 `Math.round(c / 1e-6)`。原型在 131,075 个点的语料上（107,875 个唯一向量；含重复、同格/相邻格邻居、负数、-0 和大坐标）与之对比，并断言索引与已存向量相同：

| 候选方案 | 中位数毫秒（最后一次运行） | 相比字符串键 |
| --- | --- | --- |
| 字符串（变更前基线） | 41.1 | — |
| 嵌套数值 `Map<qx, Map<qy, Map<qz, i>>>`（已采用） | 36.6 | 各次运行约快 10–25% |
| 单数值打包（每轴 17 位）+ 字符串回退 | 42.9 | 约等于 |

**决策：**在 `src/core/optimizations.ts` 中采用嵌套数值映射（语义相同：`Map` 的 SameValueZero 像字符串键一样合并 -0/0；只要 `q = round(c/1e-6)` 保持有限，就没有打包范围限制。超过 |coord| ≳ 1.8e302 时， `c/epsilon` 溢出为 ±Infinity，不同坐标会塌缩到 Infinity 键上——与已退场的字符串键在该处的行为相同）。打包原型遭到拒绝：三轴共 51 个可用位在 epsilon 1e-6 下只剩 ±0.066 单位的快速范围，实际坐标几乎必然走字符串回退。等价性由 `src/core/optimizations.test.ts` 中的单元测试（格合并、-0/0、大坐标区分）以及测试台的语料检查共同锁定。

**内存权衡。**嵌套索引为每个不同的 `qx` 和每对不同的 `(qx, qy)` 增加一个映射。在 Node 26.13.1 的一次完整运行中，嵌套原型每个唯一向量保留约 483 字节，两种替代方案均为 165 字节。这些数字包含原型的向量数组。共享前缀更多的网格可能占用更少索引空间。

运行 `node --expose-gc scripts/benchmark-backend-optimizations.mjs` 可填充 `vectorMap.heap`。该探针在保持填充后的映射存活时，测量强制回收之间堆用量的变化。`gcMs` 测量整个进程的第二次回收耗时。两项指标各次运行有差异，与吞吐样本分开采集。

## 2. 批量 Math WASM——不集成（逐调用或切片批量）

对 100,000 个顶点使用真实的 ts-math WASM（`public/ts-math-wasm`）。测试台现在以等价性为*门槛*（否则使运行失败）：变换最大绝对差 7.6e-6，容差 1e-4（抽样 1,024 个顶点）；归一化最大绝对差约 9.8e-8，容差 1e-5（同样本另加零向量，Rust 与 JS 均返回 [0,0,0]）。

| 工作负载 | JS 循环中位数 | WASM 逐调用（当前 API）中位数 |
| --- | --- | --- |
| 4×4 变换 | 0.23 ms | 10.6 ms（约慢 46×） |
| 归一化 | 2.19 ms | 6.57 ms（约慢 3×） |

一个临时的批量 Rust 原型（`transform_vectors(&[f32], &[f32])`，构建到临时目录、测量后撤销——不交付）每 100k 个顶点耗时 2.68 ms（含 JS 端对输出的归约），不含归约时为 0.66 ms：仍慢于 0.23 ms 的 JS 循环，因为 wasm-bindgen 的切片参数/结果要把整个缓冲区拷入拷出。**决策：**不把 ts-math 接入变换、法线和平滑。在所有实测规模下，纯 JS 整循环更快，因此保留现有的 JS 路径。只有采用零拷贝设计（导出内存/原始指针），且性能剖析显示这些循环成为热点时才再考虑——端到端基准（`npm run benchmark`）未显示此类热点。若构建产物中将来出现真实的批量导出，测试台会自动重新测量；在那之前，JS 循环一行就是批量计算的下限（代理值），并在 JSON 报告中如此标注。

## 3. 拉伸的 JS 回退——保留

2,000 个采样点的方形扫掠。测试台在两条路径上构建真实几何——WASM 经 `extrude_wasm`，JS 经镜像 `src/core/types/extrusion.ts` 且使用**已采用**的嵌套数值 VectorMap 的扫掠——并以等价性为门槛（计数、有符号体积、包围范围）：两者均产生 8,000 个顶点 / 15,996 个面，有符号体积 1.0，包围范围相同（±0.5, ±0.5, [0,1]）。容差比较使用**未舍入**的统计（舍入到 3 位小数仅用于报告副本）：未舍入体积差 ≈1.4e-13，包围范围差 0，远在 1e-3 / 1e-6 容差之内。

| 路径 | 中位数（最后一次运行） |
| --- | --- |
| ts-extrude WASM（真实、原始扫掠） | 0.85 ms |
| JS 回退等价实现（完整几何） | 0.76 ms |

在这一规模两者持平（此前约 2× 的 WASM 优势是在已退场字符串键下对比仅计数的 JS 扫掠得出的，已被取代）。保留理由是可用性而非速度：`src/core/types/extrusion.ts` 中的 JS 回退是 WASM 模块不可用时唯一的路径（产物缺失、worker/浏览器加载失败）——移除它会把降级编译变成失败编译。**决策：保留**，保留其可见诊断信息（`console.warn('WASM extrusion failed, falling back to JS:', error)`）。快速测试套件每次运行都会由 `src/core/types/extrusion.test.ts`（“WASM 拉伸器不可用时回退到 JS 扫掠”）覆盖失败路径，该测试断言警告与精确的单位立方体结果；集成套件则断言构建产物存在时走 WASM 路径且从不静默回退。

## 4. 无用辅助代码

- `src/client/lib/shared-memory.ts`——**已移除**。在 src、脚本和构建配置中零引用；已被预览流水线工作中 worker 所有权的传输缓冲区取代，且 SharedArrayBuffer 需要应用本身不要求 COOP/COEP 标头。
- `src/algorithms/merge-coplanar.ts`（453 行，零引用）——有效的 CSG 后共面合并器，但当前无消费者。

## 验证命令

```sh
node scripts/benchmark-backend-optimizations.mjs --out /tmp/backend-opt.json
npx vitest run src/core/optimizations.test.ts src/core/types/extrusion.test.ts
npm test                      # fast facade suite (no WASM needed)
npm run test:integration -- src/integration/extrusion.integration.test.ts src/integration/math.integration.test.ts
```

见[几何基准](./benchmarks.md)，可运行标准工作负载套件并解读其报告。
