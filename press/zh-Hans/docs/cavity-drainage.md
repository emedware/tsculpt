---
title: 空腔排液
translationPending: true
---

# 空腔排液

`tsculpt/manufacturing` 导出的 `drainCavities(mesh, options?)` 会在封闭实体内检测封闭空腔，按当前构建朝向为每个腔室放置低位排液口和高位排气口，通过孔特征 API 切穿壁厚，并重新检查壳壁厚度、连通性与残留空腔。源网格不会被修改。所有候选位置都不满足壁厚或禁用表面限制时，操作会保留源几何并在局部报告被困腔室。

<<< @/demos/drainage.sculpt.ts

<Demo name="drainage" />

英文版见 [Cavity drainage](../../docs/cavity-drainage.md)。

`minWallMm` 默认 `0.8`，活动打印上下文存在时采用共享验证/材料壁厚指引，显式 `materialId` 使用其目录指引；显式 `minWallMm` 优先。每次评估独立解析构建/零件坐标系、壁厚限制与材料配置；`buildFrame`（别名 `frame`）映射输入网格到构建坐标，`partFrame` 用于报告零件坐标测量。反向构建朝向会重新计算排液与排气口位置。支持 `drainDiameterMm`、`ventDiameterMm`、`openingDiameterMm`、`segments`、`minWallMm`、`maxWallMm`、`materialId`、`forbiddenFaces`、`forbiddenSurfaces` 与 `diagnostics`。结果为 `{ ok, status, mesh, report }`，`status` 为 `'drained'`、`'clear'` 或 `'trapped'`；被困时记录 `cavity-trapped` 警告并保留源几何。
