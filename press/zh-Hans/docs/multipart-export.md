---
title: 多部件导出
translationPending: true
---

# 多部件导出

`tsculpt` 导出的 `exportMultipart(options)`（别名 `multipartExport`）可生成多部件 3MF 项目或独立的打印就绪部件文件，并附带同一份放置清单（placement manifest）。它保留独立实体、稳定的部件 ID、名称、毫米单位、实例化以及分离的装配与打印变换；`readMultipart3mf` 可独立读回包内容以进行校验。

<<< @/demos/multipart.sculpt.ts

<Demo name="multipart" />

英文版见 [Multi-part export](../../docs/multipart-export.md)。`parts`（别名 `bodies`、`definitions`）提供部件本地坐标网格与名称；接受 `Mesh`、带 `vertices` 和索引 `faces` 的 `MeshData`，也接受只有坐标三角形 `faces` 而没有 `vertices` 数组的 `MeshData`。`placements`（别名 `instances`）通过 `partId` 引用部件，并用 `assemblyTransform` 与 `printTransform` 分别记录装配和打印坐标系。`format` 支持 `'3mf'`（默认）、`'separate'` 或 `'both'`；`units` 仅支持 `'millimeter'`。3MF 包内的对象资源保存部件本地网格，构建项携带打印变换，清单以 `Metadata/placement.json` 嵌入包内，并在分离模式下写成 `placement-manifest.json`。`manifestName` 必须是不含路径分隔符的普通文件名，且不得与生成的部件文件名冲突；同时输出 3MF 包时也不得与 `multipart.3mf` 冲突。重复 ID、未解析引用、非法网格、非有限变换或文件名冲突会在写入任何文件前报错。CLI 支持 `-f 3mf` 与 `-f separate -o <目录>`；查看器导出菜单新增 3MF。
