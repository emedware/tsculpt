# 贡献文档

本站由 tsculpt 仓库的 `press/` 生成。各页面只描述其在 `press/spec-map.json` 中映射的能力所记录的行为；该映射表即追溯机制，因此页面无需可见地链接回规范，仅当确实能帮助读者时才保留此类链接。页面应写成说明、操作指引和故障排查——做什么、会发生什么、如何处理限制——而不是照抄规范要求或验收场景。

## 变更时同步更新页面

一个新增或修改某项能力的已应用 OpenSpec 变更，**必须**在同一次变更中更新或新增英文树（`press/docs/`）中映射到该能力的文档页面。对应的简体中文页面（`press/zh-Hans/`）应同时更新，或带有 `translationPending: true` 前置标记；在 `press/` 中运行 `npm run check:docs` 将列出所有带有该标记的页面，并对未映射的能力、缺失的映射页面或语言页面集合不一致报错。

## 新增演示

1. 新增 `press/demos/<name>.sculpt.ts`——一个自包含的 sculpt，其中带标签的 `Decimal<min, max>` / `Integer<min, max>` 参数即页面上显示的控制项。
2. 在映射到该演示所演练能力的页面上，用 `<<< @/demos/<name>.sculpt.ts` 展示源码并以 `<Demo name="<name>" />` 运行（并在该能力于 `spec-map.json` 中的条目里登记此演示）。
3. 在 `press/` 中运行 `npm run build-demos`、`npm run check:demos`（在 Node 中按默认值与每个声明的上限求值演示）与 `npm run check:docs`。

演示的编译产物只写入已被忽略的 `press/public/demos/<key>/` 与 `press/demos.gen.json`，不会提交到仓库，也不会进入 npm 包。页面显示后，共享运行时与全部 WASM 后端会被预热一次（当连接请求减少数据用量时会跳过）；演示资源使用带版本号的路径，可长期不变地缓存。

## 验证部署

部署后，打开 `https://tsculpt.emedware.dev`，确认文档可通过 HTTPS 访问。在浏览器的「网络」面板中保持缓存启用，确认 `/demos/` 和 `/assets/` 下的响应具有长期有效且包含 `immutable` 的 `Cache-Control` 标头。再次访问演示页面，确认运行时、查看器和 WASM 从缓存加载，无需重新下载响应正文。

## 检查

- `npm run check:docs`——规范覆盖、中英页面一致性、待翻译页面、已迁移旧路径的残留引用、相对链接、演示与页面一致性、清单新鲜度、`/clipper2z.wasm` 是否存在。
- `npm run test:check-docs`——`check:docs` 的自检（残缺的同级链接、旧路径、活动/主/归档规范中的迁移叙述、失效的导航目标）。
- `npm run check:demos`——在 Node 中按默认值与参数上限求值每个演示。
- `npm run build`——VitePress 构建（内部死链接会失败）。
