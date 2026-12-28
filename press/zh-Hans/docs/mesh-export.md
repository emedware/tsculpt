---
title: 导出格式与朝向
---

# 导出格式与朝向

在开发者查看器中使用**导出（Export）**，即可下载刚刚预览的网格。使用 `tsculpt compile` 可从脚本导出，或以指定参数重复导出。

## 选择格式

| 格式 | 开发者查看器 | CLI 标志 | 几何与典型用途 |
| --- | --- | --- | --- |
| STL | 是 | `-f stl`（默认） | 用于切片软件和三维打印的二进制三角形网格 |
| OBJ | 是 | `-f obj` | 包含顶点和面的文本网格，供网格编辑器使用 |
| AMF | 是 | `-f amf` | 供接受 AMF 的工具使用的 XML 三角形网格 |
| X3D | 是 | `-f x3d` | 供 X3D 查看器使用的索引三角形网格 |
| DXF | 否 | `-f dxf` | 供导入网格几何的 CAD 工具使用的三维面 |

CLI 接受 `svg` 格式名，但把雕刻编译为 SVG 会失败，因为该序列化器要求二维几何，而 `compile` 传给它的是三维网格。DXF 导出写入三维面。如需平面轮廓，请从[网格投影](./mesh-projection.md)开始。

## 导出快速开始中的垫圈

打开[快速开始](./quickstart.md)中的垫圈后，选择**导出 → 导出 STL（Export → Export STL）**下载预览。从项目根目录运行以下任一命令，即可导出孔径为 8 个单位的垫圈：

```bash
npx tsculpt compile src/parts/washer.sculpt.ts --params '{"Bore diameter":8}' -o washer.stl
npx tsculpt compile src/parts/washer.sculpt.ts --params '{"Bore diameter":8}' -f obj -o washer.obj
```

在切片软件或网格查看器中打开该文件。垫圈的外径为 30 个单位，厚度为 4 个单位。

## 导出朝向

STL 和 OBJ 保留网格的源坐标和三角形绕向。同一模型在浏览器和 CLI 中的导出使用相同的坐标轴。如果零件到达时被旋转或镜像，请检查接收应用的导入轴设置。
