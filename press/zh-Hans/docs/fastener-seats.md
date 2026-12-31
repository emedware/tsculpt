---
title: 紧固件座
translationPending: true
---

# 紧固件座

`tsculpt/manufacturing` 导出的 `fastenerSeat(options)` 依据可编辑的轴向硬件尺寸生成螺钉柱、导向孔、热熔螺母座、螺母槽和防脱紧固件腔。每个座都会报告剩余的壁厚与底厚，检查螺丝刀或侧向装入工具路径是否与相邻零件干涉，并且在旋转后的构建坐标系中仍以零件坐标系报告测量结果。

<<< @/demos/fasteners.sculpt.ts

<Demo name="fasteners" />

英文版见 [Fastener seats](../../docs/fastener-seats.md)。

评估期间，未显式提供的余量上下文字段来自共享打印上下文；显式余量覆盖（含零）独立于自动选择与校准。
