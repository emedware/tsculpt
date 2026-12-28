# 贡献文档

本站由 tsculpt 仓库的 `press/` 生成。各页面只描述其在 `press/spec-map.json` 中映射的能力所记录的行为；该映射表即追溯机制，因此页面无需可见地链接回规范，仅当确实能帮助读者时才保留此类链接。页面应写成说明、操作指引和故障排查，而不是照抄规范要求或验收场景。

## 变更时同步更新页面

一个新增或修改某项能力的已应用 OpenSpec 变更，**必须**在同一次变更中更新或新增英文树（`press/docs/`）中映射到该能力的文档页面。对应的简体中文页面（`press/zh-Hans/`）应同时更新，或带有 `translationPending: true` 前置标记；在 `press/` 中运行 `npm run check:docs` 将列出所有带有该标记的页面，并对未映射的能力、缺失的映射页面或语言页面集合不一致报错。

## 新增演示

1. 新增 `press/demos/<name>.sculpt.ts`，其中带标签的 `Decimal<min, max>` / `Integer<min, max>` 参数即页面上显示的控制项。
2. 在映射到该演示能力的页面上，用 `<<< @/demos/<name>.sculpt.ts` 展示源码并以 `<Demo name="<name>" />` 运行（并在 `spec-map.json` 中登记）。
3. 在 `press/` 中运行 `npm run build-demos`、`npm run check:demos` 与 `npm run check:docs`。

演示的编译产物只写入已被忽略的 `press/public/demos/<key>/` 与 `press/demos.gen.json`，不会提交到仓库，也不会进入 npm 包。页面显示后，共享运行时与全部 WASM 后端会被预热一次（当连接请求减少数据用量时会跳过）；演示资源使用带版本号的路径，可长期不变地缓存。
