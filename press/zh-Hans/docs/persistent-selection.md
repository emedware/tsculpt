---
title: 持久选择
translationPending: true
---

# 持久的面、边和顶点选择

在 sculpt 代码中为面、边或顶点命名，并在参数编辑、放置、三角化和网格编辑后继续引用它们。`mesh.select(name, criteria, options?)` 返回 `SelectionHandle`，其中保存名称、操作谱系和所选元素快照；`resolveSelection(mesh, handle, options?)`（或 `mesh.resolveSelection(...)`）在新网格上解析它，返回 `resolved`、`ambiguous` 或 `lost`，绝不静默改选其他元素。

```ts
const rim = coarse.select('top rim', {
  kind: 'edge',
  at: v3(9.24, 3.83, 3),
  tolerance: 1,
  loop: true,
})
const result = await resolveSelection(fine, rim).compute()
```

- `tolerance` 默认 `1e-6`；用于按点命名、匹配移动后的元素，以及只在公差内用位置区分候选。
- 循环匹配优先使用闭合性、方向和形状，多个候选仍并列时位置只在 `tolerance` 内消歧；面被拆成两个不可区分的后代时 `candidates` 列出两者并返回 `ambiguous`。
- 顶点被裁剪消失时返回 `lost`，不会重定向到邻近顶点。
- 选择元数据会随 `place`、变换、镜像、`subdivide`、`decimate`、`cutByPlane`、倒角、圆角和抽壳传播，并追加操作谱系。
- 命名时无效名称、公差、越界索引/边、缺失条件或歧义选择会抛错；解析未命中只返回诊断结果。

示例：`example/features/selection.sculpt.ts`（默认导出重采样命名边缘并附着法兰；`trimmed` 导出展示丢失引用）。英文版见 [Persistent selection](../../docs/persistent-selection.md)。
