---
title: 构建体积拆分
translationPending: true
---

# 构建体积拆分

`tsculpt/manufacturing` 导出的 `splitToBuildVolume(mesh, options?)` 将超尺寸闭合实体拆分为可打印部件，并带有相对定位销/孔、装配间隙、溢胶槽和单独定向的打印导出变换。候选切割平面在构建坐标系中搜索，预留床面边距、定位销伸出、配合偏移和溢胶槽空间，并避开受保护区域。每个切口均封盖并配有匹配的销孔对；每个部件记录可逆的装配与打印变换，无法满足约束时报告阻碍约束且不输出部分部件。

<<< @/demos/split.sculpt.ts

<Demo name="split" />

评估期间，未显式提供的上下文字段来自共享打印上下文，显式余量（含零）优先；校准每次调用独立解析。每次评估独立解析坐标系与校准，测量以零件坐标系和构建坐标系同时报告，因此在旋转后的构建坐标系中仍可比较；校准不会跨调用泄漏。

英文版见 [Build-volume splitting](../../docs/build-volume-splitting.md)。
