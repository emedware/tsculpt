---
title: 打印连接
translationPending: true
---

# 打印连接

`tsculpt/manufacturing` 导出的 `printJoint(options)` 生成匹配的装配连接公母件：圆销、键槽、燕尾、企口和悬臂卡扣。两个零件由同一个带键截面和同一个公共插入坐标系生成，因此接合长度、止挡间隙、导入、根部让位和卡扣特征在编辑后保持匹配。

<<< @/demos/joints.sculpt.ts

<Demo name="joints" />

英文版见 [Print joints](../../docs/print-joints.md)。

评估期间，未显式提供的打印机、材料、方向、特征类别与校准字段来自当前共享打印上下文；连接自身的 `fit` 意图仍优先，显式余量（含零）独立于自动选择。
