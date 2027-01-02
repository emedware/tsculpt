---
title: 配置加载
translationPending: true
---

# 配置加载

在支持的几何工作流及其使用者面前提供可预测的配置加载行为。

## 工作原理

### 可靠的配置加载

对于支持的输入，系统满足以下可观察行为。

当用户为带着自定义默认值选择非默认配置文件名时，所选文件提供设置，后续换用不同配置时不复用缓存的值。

## 动手试试

在项目根目录的 `tsculpt.config.json` 中为项目提供持久的默认值；非默认文件名选择另一份配置，不复用其它配置的缓存值。

```json
{
  "defaultFormat": "stl",
  "defaultParams": { "Bore diameter": 8 }
}
```

然后运行 `npx tsculpt compile src/parts/washer.sculpt.ts` 就按这些默认值导出，单次运行的 `--params` 覆盖仍然优先。各键的含义见[快速入门](./quickstart.md)。

## 另请参阅

- [快速入门](./quickstart.md)
