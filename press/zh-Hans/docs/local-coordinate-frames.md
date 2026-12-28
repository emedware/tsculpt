---
title: 局部坐标系
---

# 局部坐标系

作者通常要为倾斜或镜像零件手写三角函数并反转三角形。通过公共建模 API，把几何放进可复用的局部坐标系中。

## 工作原理

### 在可复用的局部坐标系中放置几何

`frame({origin,z,xHint})` 可选地接受 `xHint`，提供正交归一的放置、点与方向变换、求逆、组合、反射，以及保持绕向的网格放置。默认 X 提示为最不平行的坐标轴，平局时按 XYZ 顺序选择。已计算输入的解析语义与具体输入相同。

当父坐标系平移 (2,0,0)，子坐标系把 X 旋转到 Y 时，局部点 (1,0,0) 映射为 (2,1,0)，方向变换略去平移，求逆可恢复输入。

当对闭合的非对称零件反射两次时，每次结果都保持正的有符号体积，第二次恢复原始坐标。

当调用方提供的 Z 为零、提示轴与 Z 平行，或原点非有限时，运算会指出有问题的输入，不返回残缺几何。

## 绕任意轴旋转

要绕选定轴转动零件，请使用轴角形式 `rotate(axis)`，其中轴向量的方向就是转轴，其模长就是角度：绕 `(-1, 0, 0)` 转动角度 `a` 等同于 `rotateX(-a)`。下面的片段用轴形式把一个块体绕 -X 轴旋转 90°，再用平移坐标系放置它；命名的 `turnedByRotateX` 导出演示等价的 `rotateX` 调用。

```ts
import { box, frameBase, v3 } from 'tsculpt'

export default async function turnedBlock() {
  const block = await box({ radius: v3(1, 2, 3) }).rotate(v3(-Math.PI / 2, 0, 0)).compute()
  return frameBase({ origin: v3(2, 0, 0) }).place(block)
}

export function turnedByRotateX() {
  return box({ radius: v3(1, 2, 3) }).rotateX(-Math.PI / 2)
}
```

放置后的块体在 x 方向跨越 1 到 3，y 方向跨越 -3 到 3，z 方向跨越 -2 到 2（四分之一转时交换了 y/z 的范围）。以相反角度转动两次，或把坐标系与它的逆组合，即可恢复原始放置。

## 另见

- [快速开始](./quickstart.md)
