---
title: 装配检查
translationPending: true
---

# 装配检查

`tsculpt/manufacturing` 导出的 `checkAssemblyPath(options)` 沿插入、滑动或旋转路径测量最小有符号间隙，并定位运动零件与固定障碍之间的碰撞。仅在最终就位状态查看会漏掉运动过程中的碰撞：该检查沿路径采样位姿、细化接近接触的区间，并报告发生干涉时的位姿、障碍、间隙与见证点。不导入 `tsculpt/manufacturing` 的模型不受影响。

<<< @/demos/travel.sculpt.ts

<Demo name="travel" />

英文版见 [Assembly checks](../../docs/assembly-checks.md)。
