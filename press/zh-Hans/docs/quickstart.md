---
title: 快速开始
---

# 快速开始

一个完整的第一个模型：安装 tsculpt、编写参数化 sculpt 文件、预览、修改参数，再导出同一模型。预计需要约十分钟，不假设已有 tsculpt 使用经验。

## 1. 安装与脚手架

使用 Node.js 22.12 或更高版本。在含有 `package.json` 的项目中运行这些命令；目录为空时，先运行 `npm init -y`。tsculpt 支持 `moduleResolution` 为 `"bundler"` 或 `"NodeNext"` 的 TypeScript 项目。

```bash
npm install tsculpt
npx tsculpt init
npm run dev
```

`init` 生成一个脚手架项目，其 `dev` 脚本运行 tsculpt 查看器，因此 `npm run dev` 即可启动它。项目没有 `dev` 脚本——或其 `dev` 脚本运行的是其他命令——时，直接用 `npx tsculpt dev` 启动查看器。打开打印出的 URL（默认端口为 5573），从 `src/**/*.sculpt.ts` 中挑选一个模型。npm 包包含 WASM 后端，无需额外的原生环境配置。

## 2. 编写参数化垫圈

把下面内容保存为 `src/parts/washer.sculpt.ts`。两个圆定义平面轮廓，减法切出中心孔，拉伸给出垫圈厚度。字面属性名 `'Bore diameter'` 同时用作查看器标签与 CLI 参数键。

```ts
import { type Decimal, circle, contour, linearExtrude } from 'tsculpt'

export default function washer({
  'Bore diameter': bore = 8 as Decimal<2, 16>,
} = {}) {
  const profile = contour`${circle({ radius: 15, segments: 48 })} - ${circle({ radius: bore / 2, segments: 48 })}`
  return linearExtrude(profile, { height: 4, center: true })
}
```

## 3. 预览并修改参数

在开发查看器中打开 **parts → washer**。拖动 **Bore diameter**（或输入新值）：预览重新计算，中心孔变宽或变窄，外缘保持不变。由于轮廓在构造时一次性采样（见下文），提高上面的分段数能让外缘更圆，但三角形也会更多。

## 4. 导出同一模型

在查看器中选择 **Export → Export STL** 下载当前显示的模型，或在命令行按指定参数值导出：

```bash
npx tsculpt compile src/parts/washer.sculpt.ts --params '{"Bore diameter":8}' -o washer.stl
```

`compile` 默认导出 STL；用 `-f obj` 改为写出 OBJ。参见[导出格式与朝向](./mesh-export.md)与 [DSL 参考](./dsl.md)。

## 网格原生几何（概要）

tsculpt 是**细分优先**的：曲线与曲面基本体在构造时就采样为顶点，之后每个操作——布尔运算、拉伸、修复、导出——都作用于这些顶点。因此精度在运算开始前就已确定，结果继承操作数的近似程度；没有保留解析曲线供后续细化。详细模型见[几何表示](./geometry-representation.md)，最后一节[内部实现](./algorithm-selection.md)说明后端选择与缓存。

## 配置

项目根目录的 `tsculpt.config.json` 可设置 `defaultExport`、`defaultFormat`、`outputDir`、`sculptDir`、`port`、`host` 与 `defaultParams`。发现规则与优先级见[配置加载](./configuration-loading.md)。

## Agent 技能

在已安装 tsculpt 的项目中运行 `npx tsculpt skills install`，可把内置技能复制到 `.agents/skills/`。先从仓库 `skills/` 目录里的建模技能开始。
