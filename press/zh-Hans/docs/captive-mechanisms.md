---
title: 自锁机构
translationPending: true
---

# 自锁机构

`tsculpt/manufacturing` 导出的 `captiveMechanism(options)` 生成可打印的一体化铰链、滑块和带头自锁销。活动件与固定件保持为独立封闭实体，行程区间内的间隙扫描覆盖完整运动范围，同时检查构建平面首层融合与牺牲支撑的移出通道。测量结果在旋转后的构建坐标系下仍以零件坐标系报告，补偿只在构建坐标系中应用一次，校准按次解析。

<<< @/demos/print-in-place.sculpt.ts

<Demo name="print-in-place" />

英文版见 [Captive mechanisms](../../docs/captive-mechanisms.md)。
