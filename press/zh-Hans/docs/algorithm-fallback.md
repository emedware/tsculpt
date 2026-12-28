---
title: 算法回退
---

# 算法回退

在支持的 3D 运算中，当 WASM 加载或初始化失败时，提供可预测的回退：从首选的 CSG WASM 后端回退到 JSCAD。

## 工作原理

### 可靠的算法回退

对于 `union3`、`intersect3`、`subtract3` 和 `hull3`，系统使用首选的 CSG WASM 后端，仅当 WASM 加载或初始化失败时才回退到 JSCAD。

当用户调用 `union3`、`intersect3`、`subtract3` 或 `hull3` 中的任意一个，且首选的 CSG WASM 模块无法初始化时，该运算改用 JSCAD 执行，并发出一条标识此次回退的诊断信息。

当 CSG WASM 初始化已经失败、用户再次调用 `union3`、`intersect3`、`subtract3` 或 `hull3` 中的任意一个时，调用直接分发到 JSCAD，不再重试 WASM 初始化。

当 CSG WASM 初始化失败之后多次调用 `union3`、`intersect3`、`subtract3` 或 `hull3` 时，整个进程仅发出一条标识 JSCAD 回退的诊断信息。

当 CSG WASM 初始化成功、用户再次调用 `union3`、`intersect3`、`subtract3` 或 `hull3` 中的任意一个时，复用已有 WASM 后端，不重新初始化，也不调用 JSCAD。

当 CSG WASM 初始化成功、但 `union3`、`intersect3`、`subtract3` 或 `hull3` 中任意一个的几何计算抛出错误时，错误传播给调用方，不调用 JSCAD，也不发出回退诊断信息。

## 另请参阅

- [快速入门](./quickstart.md)
