---
title: 可打印螺纹
translationPending: true
---

# 可打印螺纹

`tsculpt/manufacturing` 导出的 `printThread(options)` 根据单一螺距、梯形螺纹牙型、旋向、头数、接合长度、导入和牙侧间隙生成匹配的外螺纹（公）和内螺纹（母）套筒。两个零件在匹配角度上采样同一条螺旋相位网格，因此导程为 `pitch * starts`，各头绕一个导程均匀分布，右旋与左旋的角向推进方向相反。

<<< @/demos/threads.sculpt.ts

<Demo name="threads" />

英文版见 [Printable threads](../../docs/printable-threads.md)。

评估期间，未显式提供的打印机、材料、方向与校准字段来自共享打印上下文；`featureClass` 默认使用 `'thread'`（或显式选项），不使用共享 Feature class 控件。螺纹自身的 `fit` 意图覆盖共享默认值，且共享上下文提供 fit 时无需本地 fit/校准参数即可解析。
