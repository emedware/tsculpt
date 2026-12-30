---
title: local-mesh-edits
---

# 局部网格编辑

`localMeshEdit(options)`（计算门面）、`localMeshEditBase(options)`（具体异步形式）和 `mesh.localEdit(options)` 只重建受特征编辑影响的区域。依赖面确定初始脏面集合；区域沿面邻接扩展，直到替换补丁保留所有锁定边界边，再缝合回原网格。未触及的面、顶点和持久选择都会保留。

```ts
const edited = host.select('edited pocket', {
  kind: 'face',
  predicate: (face) => face.centroid[0] < 0,
})

const { mesh, report } = await localMeshEdit({
  host,
  dependencies: edited,
  edit: (context) => buildEditedPatch(context),
}).compute()
```

## 选项与默认值

- `host` 为网格；`dependencies` 可接受面索引、持久面选择句柄，或包含 `faces`、`selection`、`predicate` 的对象。
- `tolerance` 默认 `max(1e-6, 包围盒对角线 × 1e-7)`，用于锁定边界匹配与缝合；非正或非有限值会抛出错误。
- `maxExpansion` 默认无限扩展直到整个网格；负数或非整数会抛出错误。
- `rebuild` 是可选的显式验证后的整体重建回调；`validate` 默认 `true`。
- `edit(context)` 接收局部 `patch`、原始面索引、锁定 `boundary`/`boundaryEdges`、`expansions`、`scope` 等，并返回替换补丁网格或 `{ mesh }`。

## 报告与失败行为

`report` 包含 `ok`、`status`（`applied`、`rebuilt`、`invalid`、`unresolved`）、`scope`（`local`、`expanded`、`full-mesh`）、`fallback`（`{ scope, reason }` 或 `null`）、脏面/保留面数量、扩展次数与 `message`。

- 补丁未保持锁定边界边时，按邻接面逐环扩展并重新调用 `edit`；成功时报告 `scope: 'expanded'`。
- 扩展到整个网格或超过 `maxExpansion` 仍无法保持边界时，显式回退到验证后的整体重建，并记录 `fallback.scope`（`validated-rebuild` 或 `full-mesh`）与原因。
- 依赖丢失、歧义或为空导致无法证明局部性时，同样报告回退范围与原因；无效输出返回 `ok: false` 且不返回部分网格。

完整示例见 `example/features/local-edits.sculpt.ts`：它修改分格板上一个凹槽的直径，只重建该格上下环面与槽壁，并与 `fullRebuild` 导出对比。英文文档见 [Local mesh edits](/docs/local-mesh-edits)。
