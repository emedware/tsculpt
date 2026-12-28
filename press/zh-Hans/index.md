---
layout: home
title: tsculpt
hero:
  name: tsculpt
  text: TypeScript 三维网格生成
  tagline: 以细分为先的建模方式，配合 .sculpt.ts 文件的开发预览服务器与命令行工具。以下指南按建模任务编排——从第一个参数化模型到网格编辑与导出——主要操作均可在页面内直接运行。
  actions:
    - theme: brand
      text: 快速开始
      link: /zh-Hans/docs/quickstart
    - theme: alt
      text: 几何模型
      link: /zh-Hans/docs/geometry-model
features:
  - title: 参数化 sculpt 文件
    details: .sculpt.ts 文件导出一个返回网格的函数；带标签的 Decimal 与 Integer 参数同时驱动开发预览器、CLI 以及本站的演示。
  - title: 网格原生的几何
    details: 曲线与曲面基本体在构造时即被采样为顶点，后续所有运算都消费这些顶点，精度通过生成控制在事先确定。
  - title: CLI 与开发服务器
    details: 将 sculpt 编译为 STL、OBJ、AMF、DXF 或 X3D，或用 tsculpt dev 交互式预览。
---

请按侧边栏中的建模任务浏览指南（最后为内部实现）；页面与其覆盖的 OpenSpec 能力之间的追溯关系记录在仓库的能力映射表（`press/spec-map.json`）中。
