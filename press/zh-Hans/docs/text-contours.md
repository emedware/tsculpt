---
title: 文字轮廓
---

# 文字轮廓

把一行文字与调用方提供的 TTF/OTF 字体数据转为有效二维轮廓，其字形、反白（counters）与间距可像其他轮廓一样拉伸、变换与布尔运算。

## 工作原理

### 文字转轮廓

`textContour(text, options)` 为一行文字生成二维轮廓：每个字形轮廓分量一个图形，反白部分成为孔洞，按字体前进宽度加字距调整（kerning）从左到右排版，缩放使字体 em 等于 `options.size`（默认 1），基线在 `y = 0`，第一个字形的笔起于 `x = 0`（按 `align` 偏移：`'left'` 默认、`'center'`、`'right'`）。

调用 `textContour('A', { font, size: 10 })` 时，结果是 `Contour`，在基线之上有一个外图形，高度不超过 em 尺寸。

调用 `textContour('o', { font, size: 10 })` 时，图形外多边形内部有孔洞，三角剖分成功。

调用 `textContour('AB', { font, size: 10 })` 时，每个字形一个图形，第二个字形的界位于第一个字形右侧，间距等于字体前进宽度加字距调整。

当 `text` 全为空白或为空时，返回空轮廓。

使用 `align: 'center'` 或 `align: 'right'` 时，整行平移，使总前进宽度居中于 `x = 0` 或终点落在 `x = 0`。

### 字体输入验证

`options.font` 是必需的 TTF/OTF 字节（`ArrayBuffer` 或 `Uint8Array`）。字体数据缺失或无法解析、字符不在字体中、换行字符、尺寸非有限或非正、以及未知对齐方式，都抛出描述明确的错误，不返回几何。

省略 `options.font` 或其字节不是字体时，抛出指出字体输入的错误。

字符在给定字体中无字形时，抛出指出该字符与码点的错误。

当 `text` 包含换行时，错误说明只支持单行文字。

当 `size` 为 0、负数或非有限，或 `align` 不是支持的值时，抛出指出无效选项的错误。

### 字形几何为网格原生并已规范化

字形轮廓在当前采样精度下压平为折线顶点（降低 `generation.grain` 时顶点更多），并用既有的二维布尔能力规范化为互不重叠的图形：外多边形逆时针、孔洞顺时针；不保留解析曲线。

当字形轮廓含重叠或自触轮廓时，返回图形互不重叠，每个孔都位于其外多边形内部，三角剖分成功。

对 'A' 的轮廓做线性拉伸时，网格封闭，`analyze()` 报告 `printable`。

降低 `generation.grain` 后再次构建同一文字时，字形轮廓顶点更多。

### 计算式文字访问

`textContour` 通过公开 API 以计算式函数导出，其选项与结果可与其它计算式几何组合。

通过公开 API 调用 `textContour` 时，结果为计算式几何，解析后得到轮廓。

## 动手试试

用调用方提供的字体字节排版一行文字。`size` 是 em 尺寸，基线是 `y = 0`，`align` 平移整行。字形反白（`o` 中的孔）自动成为轮廓孔洞。可运行的准源文件是仓库 sculpt [`example/features/text.sculpt.ts`](https://github.com/emedware/tsculpt/blob/main/example/features/text.sculpt.ts)——它从 [`example/features/font.mjs`](https://github.com/emedware/tsculpt/blob/main/example/features/font.mjs)（base64）加载其内置字体，而不是占位路径，因此在浏览器、CLI 与 Node 中都能工作。下面是链接文件的摘录（链接文件即准源文件）：

```ts
import { type Decimal, linearExtrude, textContour } from 'tsculpt'
import base64 from './font.mjs' // bundled font, as loaded by the linked example

const font = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))

export default function lettering({
  /** Em size */
  size = 20 as Decimal<12, 32>,
  /** Depth */
  depth = 3 as Decimal<1, 6>,
  /** Alignment */
  align = 'center' as 'left' | 'center' | 'right',
} = {}) {
  return linearExtrude(textContour('BO', { font, size, align }), { height: depth })
}
```

在已检出仓库且 tsculpt 可用的情况下，从根目录运行：

```bash
npx tsculpt compile example/features/text.sculpt.ts -o lettering.stl
```

或用 `npx tsculpt dev` 预览并打开 `text` 条目。自己的项目中按同样方式提供真实 TTF/OTF 字节（打包后解码，或在 Node 脚本中读取）——换行、缺失字形与无法解析的字体数据都抛出描述明确的错误，不返回几何。

## 另见

- [快速开始](./quickstart.md)
