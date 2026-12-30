---
title: 模型诊断
translationPending: true
---

# 模型诊断

模型诊断在一次求值中报告发现，包含严重级别、稳定代码、来源和消息。自动生产者覆盖几何约束求解、装配检查、显式网格验证与制造补偿警告；模型可用 `assert`、`warn` 和 `info` 添加自定义发现。

## 作者辅助函数

- `assert(condition, message)` 在条件为假时记录 `error`。
- `warn(condition, message)` 在条件为假时记录 `warning`。
- `info(message, details?)` 记录 `info`。
- 辅助函数不抛出异常、不改变几何，条件为真时保持安静。
- 仅在托管求值中收集（CLI 编译、Worker 渲染、Press 演示或 `withDiagnostics`）；独立库调用保持原有报告与异常行为。

## 每次调用的模式

- `'auto'`（默认）按文档严重级别报告。
- `'warn'` 将错误降级为警告。
- `'silent'` 抑制该次调用的自动发现。

模式适用于约束求解、装配检查、`analyze()` 与制造补偿调用。

## 消费端

CLI 将所有发现打印到 stderr；存在错误时不写输出并以非零状态退出，警告和信息不阻止输出。查看器与 Press 演示显示可展开的状态详情（计数、消息、来源与代码）。

英文版见 [Model diagnostics](../../docs/model-diagnostics.md)。
