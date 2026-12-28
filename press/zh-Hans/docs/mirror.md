---
title: 镜像
---

# 镜像

将二维轮廓和三维网格关于平面或直线反射，并让结果对下游布尔运算、拉伸和分析保持有效。

## 使用说明

### 网格镜像

`AMesh.mirror(normal, origin?)` 把每个顶点关于通过 `origin`（默认原点）且法线为给定 `normal` 的平面反射，保留距离和顶点/面计数，并恢复面绕序，使镜像后的封闭实体保持朝外。

用 `normal` `(1, 0, 0)` 且不指定原点镜像以原点为中心的立方体时，顶点 x 坐标取负，表面积和体积绝对值不变，有符号体积为正，`analyze()` 报告 `printable`。

用 `normal` `(1, 0, 0)` 关于通过 `(1, 0, 0)` 的平面镜像立方体时，每个顶点关于 `x = 1` 反射，结果保持可打印。

对同一镜像应用两次时，每个顶点都在数值容差内与原顶点一致。

镜像封闭实体时，面绕序相对于反射被反转，`analyze()` 报告方向一致且有符号体积为正。

当一个顶点位于 epsilon 网格上的三角形关于斜平面镜像，而两个反射后顶点落入同一个 epsilon 单元格时，镜像后的网格仍有三个顶点和它唯一的面。

### 沿坐标轴的网格镜像

`AMesh.mirrorX()`、`mirrorY()` 和 `mirrorZ()` 分别关于坐标平面 `x = 0`、`y = 0` 和 `z = 0` 镜像。

用 `mirrorX()` 和用 `mirror(v3(1, 0, 0))` 镜像同一网格时，两者的顶点和面完全一致。

### 无效的网格镜像输入

长度为零或非有限的平面法线被拒绝并抛出描述性错误，不产生 NaN 或无穷坐标。

调用 `mirror(v3(0, 0, 0))` 时抛出指明镜像法线的错误。

调用 `mirror(v3(Number.NaN, 0, 0))` 时抛出错误，不返回几何。

### 轮廓镜像

`AContour.mirror(axis, origin?)` 把每个轮廓顶点关于通过 `origin`（默认原点）、方向为 `axis` 的直线反射，保留形状和孔结构，并恢复绕序（外多边形 CCW，孔 CW）。

把正方形轮廓关于 Y 轴镜像时，x 坐标取负，外多边形保持 CCW 绕序，三角化成功。

镜像带孔轮廓时，孔仍位于外多边形内部，三角化产生的三角形数量与源相同。

对轮廓调用 `mirror(v2(0, 0))` 时抛出指明镜像轴的错误。

### 计算后镜像访问

计算后的 `Mesh` 和 `Contour` 门面提供 `mirror`（网格另有 `mirrorX()`、`mirrorY()`、`mirrorZ()`），行为与基础类相同。

对公开网格构造结果调用 `box({}).mirrorX()` 时，结果是计算几何，解析后为镜像网格。

调用 `square({ size: 2 }).mirror(v2(0, 1))` 时，结果是计算几何，解析后为镜像轮廓。

## 动手试试

关于一个平面镜像零件，得到对应的左半与右半。`mirror(normal, origin?)` 关于通过 `origin` 的平面反射；`mirrorX/Y/Z` 是坐标平面的快捷方式。镜像两次等同于恒等变换，绕序得到恢复，结果保持可打印。

```ts
import { box, union, v3 } from 'tsculpt'

export default function mirroredPair() {
  const rightHalf = box({ radius: v3(2, 1, 1), center: v3(3, 0, 0) }) // x from 1 to 5
  // Reflecting the right half across the plane x = 1 lands its copy at
  // x from -3 to 1, touching the original along x = 1. (mirrorX() alone
  // would reflect across x = 0 instead, giving x from -5 to -1.)
  const leftHalf = rightHalf.mirror(v3(1, 0, 0), v3(1, 0, 0))
  return union(rightHalf, leftHalf)
}
```

这一对关于平面 x = 1 对称：两半合起来跨越 x 从 -3 到 5，沿 x = 1 相接，并集体积等于两半体积之和。

## 另请参阅

- [快速开始](./quickstart.md)
