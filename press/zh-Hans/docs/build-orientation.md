---
title: 构建朝向与支撑
translationPending: true
---

# 构建朝向与支撑

`tsculpt/manufacturing` 导出的 `analyzeBuildOrientation(mesh, options?)` 将同一零件转换到多个候选构建方向，在不修改源几何的前提下比较逐层轮廓，报告床接触面积、悬垂、桥接跨度、无支撑孤岛、受影响配合面与可选支撑体积，并按显式权重排名。`generateBuildSupports` 生成独立的可拆卸支撑体；当支撑会阻挡受保护的配合面时，会在生成任何几何之前返回冲突标记。`selfSupportingHoleProfile` 单独提供自支撑水滴形或菱形孔轮廓，源几何保持不变。

<<< @/demos/orientation.sculpt.ts

<Demo name="orientation" />

英文版见 [Build orientation and supports](../../docs/build-orientation.md)。每次评估独立解析坐标系、权重与支撑计划，测量以零件坐标系同时报告，因此在旋转后的构建坐标系中仍可比较；校准与状态不会跨调用泄漏。
