---
title: 轮廓偏移
---

# 轮廓偏移

通过移动闭合平面轮廓的边界来创建间隙和壁型。

## 工作原理

### 有符号的偏移距离

Clipper2 偏移运算对正距离扩张闭合多边形，对负距离收缩闭合多边形，采用尖角连接（miter join），miter 限值为 2。

当一个 10×10 的正方形偏移 3 时，结果是同心的 16×16 正方形，角尖锐。

当一个 10×10 的正方形偏移 -2 时，结果是同心的 6×6 正方形。

### 计算轮廓访问

计算函数 `offset(contour, delta)` 和计算轮廓方法 `contour.offset(delta)` 在已解析轮廓上应用与 `offsetBase` 相同的运算。

当一个计算正方形从边长 10 变为边长 12 并被使其失效时，用 delta -2 重新计算任一形式都得到边长 8 的正方形。

## 动手试试

把正方形轮廓向外偏移 3（10×10 的正方形变成 16×16）或向内偏移 −2（6×6），做出间隙或壁型；正值扩张、负值收缩，连接为尖角连接。单独的轮廓没有可供查看器或 CLI 输出的内容，所以示例把偏移后的轮廓拉伸成网格（用 `offset(square({ size: 10 }), -2)` 得到 6×6 的内缩轮廓）。

```ts
import { linearExtrude, square } from 'tsculpt'

export default function outsetPlate() {
  return linearExtrude(square({ size: 10 }).offset(3), { height: 2, center: true })
}
```

把它保存为 `.sculpt.ts` 文件，在 `npx tsculpt dev` 中预览，或用 `npx tsculpt compile outset.sculpt.ts -o outset.stl` 编译，观察同心的 16×16 板。

## 另请参阅

- [快速入门](./quickstart.md)
