---
title: 配合公差
translationPending: true
---

# 配合公差

从同一名义轮廓派生配合界面的两个零件，并使用带符号的单边余量，而不是整体缩放零件。该功能与打印机/材料目录和校准配合一同从 `tsculpt/manufacturing` 导出；从不导入该入口的模型不受影响。

建议用对象的键命名配合特征，例如 `features: { key: { points } }`。值中省略 `id`。也支持程序生成的带 ID 数组。

<<< @/demos/mating-fits.sculpt.ts

<Demo name="mating-fits" />

英文版见 [Mating fits](../../docs/mating-fits.md)。

评估期间，`resolveMatingAllowance` / `matingPair` 的打印机、材料、方向、特征类别与校准记录默认来自当前评估的共享打印上下文；关系自身传入的 `fit` 优先于共享默认值，显式 `clearance: 0` 独立于自动选择与校准并解析为零。缺失校准只报告诊断，不合成或复用记录。
