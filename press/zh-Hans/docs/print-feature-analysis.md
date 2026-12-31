---
title: 打印特征分析
translationPending: true
---

# 打印特征分析

`tsculpt/manufacturing` 导出的 `analyzePrintFeatures(mesh, options?)` 在构建坐标系中测量薄壁、弱销截面、窄槽以及尺寸不足的凸起或凹陷细节，将每项测量与所选工艺配置的分特征下限比较，并报告测量值、零件坐标系中的位置、边界、缺口和采样不确定度。网格有效性单独报告，因此即使网格开放或不水密，薄壁仍会被标出。槽宽小于或等于采样分辨率时会返回未解析测量及所需细化分辨率。

<<< @/demos/print-feature-gauge.sculpt.ts

<Demo name="print-feature-gauge" />

英文版见 [Print feature analysis](../../docs/print-feature-analysis.md)。

在活动的查看器/命令行打印上下文中，未显式设置的壁厚与槽/细节阈值默认采用共享验证指引（`Minimum wall`/材料指引与 `Minimum feature size`），再回退到内置默认值。销截面采样沿各网格组件由表面积协方差计算出的主轴方向切片，因此任意旋转的构建坐标系下测量保持稳定。
