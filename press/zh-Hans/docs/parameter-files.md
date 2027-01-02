---
title: 参数文件
translationPending: true
---

# 参数文件

将完整配置或单个参数桶保存为可移植的第 1 版 YAML/JSON 文档，并在查看器或命令行中原样重现。非活动值（属于其他导出函数的标签）得以保留；嵌套参数按导出函数重构；库设置按包命名空间隔离。

## 格式

```yaml
version: 1
model:
  rodDiameter: 19
  board:
    length: 60
    width: 40
generation:
  grain: 0.25
libraries:
  gear-lib:
    Tooth count: 12
```

- `version` 必填且必须为 `1`。
- `model` 是以区分大小写的输入属性路径为键的嵌套对象（如 `rodDiameter`、`board.length`），与分组和导出无关，每个字段一个值。键必须是安全标识符片段，不能写字面点号键。
- `generation` 以控件名为键（如 `grain`、`tolerance`）。
- `libraries` 先按包、再按标签分组。缺少 `libraries` 桶的旧文档仍按原样加载；共享打印参数在存在时通过该桶提供。旧打印文档若只设 `Input allowance per side: 0` 而未设 `Input allowance mode`，仍表示自动解析；要显式请求零余量，将模式设为 `explicit`。
- 值是参数声明单位下的裸数值（如 `mm`）；带单位的 `{value: 19, unit: mm}` 仅在单位与声明一致时接受并归一化为裸值，单位不一致、无声明单位却带单位、或 `"19mm"` 形式的字符串均被拒绝。`grain` 为指数型，范围约为 `0.05..20`。
- 参数桶可以省略；部分文档只提供列出的值，其余保留当前（声明或更早层）的值。JSON 形式编码相同文档。

## 分层与优先级

从低到高依次覆盖：声明默认值、项目 `defaultParams`、有序配置概要、文档值、显式 `--params`。解析结果公开每个属性路径的获胜来源；`--save-params` 写出有效归一化快照。未提供文档时，`--config`、`--export` 与旧版 `--params` 行为不变。

## 加载、保存与失败行为

两端共用同一严格纯数据解码器：重复键、未知键/属性路径、不兼容版本、无效类型/单位/界限、自定义 YAML 标签、非有限数、不安全键、锚点/别名与合并键均在任何状态变更或输出写入之前被拒绝，错误消息包含文档路径。加载是原子的：查看器保留先前设置，命令行以失败退出且不改动已有输出文件。几何与设置写往不同路径，各自原子写入。

查看器中点 **Save…** 下载当前配置（YAML 或 JSON），**Load…** 打开文档；旁边的范围选择可保存/应用完整文档或单个桶（`model`/`generation`/`libraries`）；加载要么完全生效，要么报告错误并保留上次有效值。模型标识是输入属性路径，不提供旧标题别名迁移。命令行：

```sh
tsculpt compile example/coat-rack.sculpt.ts -e hub --params-file rack.yaml -o hub.stl
```

## 试一试

在 `npx tsculpt dev` 中打开 `example/coat-rack.sculpt.ts`，将 **Rod diameter** 设为 19 并开启 **Show rods**，然后 **Save…**。重新加载文件、切换到 `foot` 导出（仍收到直径但不含 `Show rods`），再无头编译：

```sh
tsculpt compile example/coat-rack.sculpt.ts --params-file rack.yaml -e foot -o foot.stl
```

JSON 等价文档生成完全相同的几何。
