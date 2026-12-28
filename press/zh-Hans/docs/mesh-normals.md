---
title: 网格法线
---

# 网格法线

公开由网格几何导出的逐面与逐顶点单位法线，供使用者为网格着色、导出、平滑和分析。

## 使用说明

### 面法线

`AMesh.faceNormals()` 每个面返回一个单位法线，顺序与面顺序一致，方向由面的绕序决定；退化面返回零向量，不产生 NaN 或非有限值。

用 `faceNormals()` 分析单位立方体时，结果每个面一项，每个非零法线的长度均为 1，法线与立方体的六个轴向一致。

当单个面的顶点顺序反转时，该面的法线相对于原法线取负。

当网格包含零面积的面或索引超出范围的面时，该面的法线为零向量，方法不抛出错误，也不返回 NaN。

### 顶点法线

`AMesh.vertexNormals()` 每个顶点返回一个单位法线，等于与该顶点关联的面法线按面积加权求和后归一化的结果；没有关联面或净法线为零的顶点返回零向量。

计算立方体的 `vertexNormals()` 时，每个角顶点的法线为单位长度，沿角的对角线向外指向。

当两个三角形构成一个平面时，所有顶点法线都等于该平面的法线。

当某个顶点不被任何面引用时，其法线为零向量。

### 计算后网格的法线访问

计算后网格门面提供 `faceNormals()` 与 `vertexNormals()`，返回值与基础网格相同。

调用 `box({}).faceNormals()` 时，结果是一个计算值，解析后得到每个面一个单位法线。

## 动手试试

向网格索取使用者着色和分析所需的法线：每个面一个单位法线（绕序决定符号，退化面得到零向量），每个顶点一个按面积加权的单位法线。公开的 `box(...)` 是一个计算门面，其 `faceNormals()`/`vertexNormals()` 返回计算值，因此先解析网格，再打印具体的数组。

```ts
import { box } from 'tsculpt'

const cube = await box({ radius: 1 }).compute()
const faceNormals = cube.faceNormals() // one per face, axis-aligned for a cube
const vertexNormals = cube.vertexNormals() // corner vertices point along diagonals
console.log(
  'face normals:', faceNormals.length, faceNormals[0],
  'vertex normals:', vertexNormals.length, vertexNormals[0],
)
```

把它作为脚本运行（例如 `npx tsx normals.ts`）：立方体有 12 个面法线和 8 个顶点法线，每个都是单位长度。

## 另请参阅

- [快速开始](./quickstart.md)
