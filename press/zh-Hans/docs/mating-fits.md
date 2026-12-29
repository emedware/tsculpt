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
