# Design

## Context

See `proposal.md` for motivation. Current state that shapes the approach:

- `README.md` is the only user-facing entry and links to `press/docs/dsl.md`, `press/docs/geometry-model.md` and `skills/*/SKILL.md`; `package.json:files` ships `press/docs/dsl.md` and `press/docs/geometry-model.md`; `openspec/config.yaml:context` names `press/docs/geometry-model.md`.
- 43 capability specs live under `openspec/specs/` (~2,450 lines, English, requirement/scenario form). `openspec/demos.md` is the example-demo backlog and `specs/feature-demos` covers `example/features/*`; neither is documentation.
- The browser runtime today is the CLI dev viewer: Vite plugins (`src/vite/sculptModules.ts`, `paramMetadata.ts`, `mesh.ts`, `di.ts`), a worker (`src/worker/vite.worker.ts`), a PrimeVue/three client (`src/client/**`) and `public/ts-*-wasm`. The packaged exports are only `.` and `./core` — the algorithm registry and `withGlobals` are not exported.
- A `.sculpt.ts` module is evaluated by `withGlobals(() => …, parameters)` then `resolveComputable`; parameter sliders come from `tsculptMetadata`, appended to the source at build time by `paramMetadataInjector().transform`.
- Backends initialize eagerly: `ts-csg` calls `ensureInitialized()` at module load (`src/algorithms/ts-csg.ts:694`), `ts-extrude` at module load (`ts-extrude.ts:389`), and `clipper2` is an async factory that `register()` calls immediately (`src/core/ts/di.ts:78`), fetching `/clipper2z.wasm` from an absolute root path (`clipper2.ts:415`).
- Nothing in `src/` or `crates/` uses `SharedArrayBuffer`/`crossOriginIsolated`; there are no wasm threads, so the dev server's COOP/COEP headers are not required by demos.
- The repo is a single npm package (no workspaces); root has `vite@6`, `vue@3.5`, `esbuild` and `biome` with tabs/single-quote/no-semicolon style.

## Goals / Non-Goals

**Goals:** a self-contained `press/` site with spec-traceable, bilingual pages; press-owned demos that run in-page with parameters and status; runtime/WASM pre-warmed after display and cached across deployments; docs/demo checks in CI; no change to tsculpt's public API or runtime behaviour.

**Non-Goals:** editing sculpt code in the page; HMR; worker-parallel geometry in demos; versioned docs; placing demos in iframes; publishing `openspec/` content; altering `skills/`; adding a documented browser export to the npm package (recorded as an open question).

## Decisions

**Site and packaging.** VitePress 2.x alpha in `press/` with its own `package.json` and lockfile, exact-pinned, `base: '/'`, `sitemap.hostname: 'https://tsculpt.emedware.dev'`. Own VitePress rather than extending the root Vite app: the site must build without the root's Vite/Vue dependency versions and must be excluded from the npm tarball, which `package.json:files` (a whitelist) already does. Dev port distinct from 5473 (root) and 5573 (CLI viewer). Root `biome.json` ignores `press/`; `press/tsconfig.json` + `vue-tsc` typechecks config and theme.

**Content source of truth.** `press/spec-map.json` maps each `openspec/specs/<capability>` to one or more pages. Pages are prose written from the capability (what it does, API, runnable example, options, limits) and link back to the spec; specs stay normative. `press/scripts/check-docs.mjs` fails when a spec has no mapping, when a mapping names a missing page, when `en`/`zh-Hans` page sets differ, and reports pages carrying `translationPending: true` front matter. Applied changes update the mapped page(s): the rule goes into `openspec/config.yaml` `operations.apply.guidance`, the only place an applying agent reads.

**Locales.** English at the root (`press/docs/**`), `zh-Hans` mirrored under `press/zh/**`, wired through VitePress `locales` (nav/sidebar/search per locale). Translation-pending marker is page front matter so the check is mechanical and the backlog is visible. No versioning.

**Docs move.** Everything under `docs/` except the backlog moves to `press/docs/` and is published as-is (published assumption recorded below); the backlog moves to `openspec/missing.md`. Same change updates `package.json:files`, README links (lines 24/95), `openspec/config.yaml:context`. `check-docs.mjs` scans tracked files for references to moved old paths and resolves relative Markdown links in moved and root Markdown files.

**Demo pipeline (build time, no Vite).** `press/demos/*.sculpt.ts` are the demos. `press/scripts/build-demos.mjs` runs on `predev`/`prebuild`:
1. call `paramMetadataInjector().transform(source, id)` (ts-morph; plugin object used directly, no refactor) to append `tsculptMetadata`;
2. transpile with `ts.transpileModule` (same recipe as `src/cli/compiler.ts`);
3. esbuild `buildSync`: `bundle`, `format: 'esm'`, `splitting: true`, `platform: 'browser'`, `target: 'es2022'`, `external: ['node:*']` (guarded Node-only dynamic imports in the wasm helpers), aliases `tsculpt`/`@tsculpt`/`@meta` → `src/core`, `src/core/*`, `src/meta.ts` — one DI instance, mirroring `vite.config.ts`;
4. entries: one per demo plus `boot.ts` (a generated module that imports `algorithmModules` from `src/algorithms/registry.ts` and calls `registerRuntimeAlgorithms`, the same call the worker and CLI make). esbuild code splitting emits one shared runtime chunk that every entry imports statically — the browser module map evaluates it once;
5. copy `ts_csg_bg.wasm`, `ts_extrude_bg.wasm` beside the emitted chunks (glue resolves via `new URL(…, import.meta.url)`), copy `clipper2z.wasm` to `press/public/clipper2z.wasm` (root-absolute `locateFile`);
6. write `press/demos.gen.json`: name, entry, parameter metadata, source hash, asset directory.

**WASM set is not narrowed.** `boot.ts` registers the full `RUNTIME_ALGORITHMS` list (with `@jscad/modeling` as the fallback). Because the runtime initializes backends at import/registration, importing `boot` downloads all three wasm binaries — which is exactly what the pre-warm needs and why the page needs no explicit fetch code. No tsculpt change is made for laziness.

**Pre-warm and caching.** On a page that contains at least one demo, after first paint (`requestIdleCallback`, `setTimeout` fallback) the theme dynamically imports the `boot` entry and `three` (VitePress's own Vite splits three into a lazily fetched chunk; `three` becomes a `press/` dependency). Because `boot` imports the registry, that import downloads the shared chunk plus all wasm. `<Demo>` then imports its own entry chunk and computes. Dynamic `import()` is used rather than `prefetch`/`fetch` so the later demo import is a module-map hit with zero requests; `prefetch` would leave a revalidation round-trip and modulepreload of the glue would not fetch the `.wasm`. When `navigator.connection.saveData` is true the pre-warm is skipped and the intersection trigger imports on demand. Demo output goes to `press/public/demos/<key>/` (gitignored) where `key` combines the tsculpt version with a hash of demo sources and build config, so a rebuild changes URLs; the host gets one rule declaring `/demos/*` immutable. `clipper2z.wasm` stays at `/clipper2z.wasm` (hard-coded by tsculpt) and relies on revalidation. Nothing needs COOP/COEP, so the host only has to allow a cache header.

**Component.** `press/.vitepress/theme/components/Demo.vue` (globally registered), props `name`. Server render emits the placeholder, status line and the parameter controls built from `demos.gen.json` metadata; no tsculpt or three import exists at module scope, so SSR is safe. On mount: pre-warm as above; an `IntersectionObserver` triggers the page's demo entry `import()`. Evaluation mirrors the worker: read `params` through `parameterizedExports` (`src/meta.ts`), merge `defaultGlobals` + config defaults, run the export under `withGlobals(fn, parameters)` and `resolveComputable` (`src/core/globals.ts:178`, `src/core/ts/async.ts`), convert `mesh.vectors`/`mesh.faces` to typed arrays and hand them to a small three.js renderer (OrbitControls, edges) owned by press — not `src/client/components/Viewer.vue`, which drags PrimeVue and the viewer menus. Status: idle / computing / rendered (time, triangle count) / error message; a parameter change re-runs and keeps the previous mesh on screen until the new one resolves (same rule as `EntryViewer`). No worker: paint the computing status, then compute on the main thread. Demo boot imports repo internals (`register`, `withGlobals`, `resolveComputable`, the registry) because the package does not export them; that is acceptable inside the repo.

**Source display.** Markdown uses VitePress `<<< @/demos/<name>.sculpt.ts`, so the highlighted block and the compiled module come from one file. `check-docs.mjs` asserts every `press/demos/*.sculpt.ts` is referenced by a page, every reference resolves, and the manifest's source hash matches the file.

**Checks.** `check:docs` (links are already a VitePress build failure): spec coverage, page parity and pending translations, stale references to moved docs, demo/page reference parity, manifest freshness, `/clipper2z.wasm` present. `check:demos` evaluates every demo in Node at defaults and at declared parameter limits (param metadata + transpile + import with the runtime registry) so a broken demo fails the PR, mirroring `src/cli/compiler.ts`. A Playwright smoke on the built site opens a demo page, waits for a rendered status and asserts controls exist; the existing `e2e/` Playwright setup is reused. CI: one docs job that builds wasm (needed by demos), runs the demo build, `vue-tsc`, `check:docs`, `check:demos`, the VitePress build, and the smoke.

## Risks / Trade-offs

- [VitePress 2 alpha churn] → exact-pin in `press/package-lock.json`; keep theme config minimal; no third-party VitePress plugins.
- [Main-thread cost of the pre-warm: `@jscad/modeling` (5.2 MB on disk) plus three evaluation] → `requestIdleCallback`; measure in the spike; if slow, delay the pre-warm to the first demo intersection (still not narrowed).
- [wasm-pack glue resolves its binary via `import.meta.url`] → build script copies binaries next to chunks and `check:demos`/manifest asserts presence; a relocated or renamed glue breaks visibly in the browser smoke.
- [clipper2 `locateFile` returns `/clipper2z.wasm`, only valid at `base: '/'`] → documented; check asserts the file exists and config asserts `base: '/'`.
- [`register()` invokes async factories immediately; a clipper2 init failure resets registration] → the demo status shows the error; the Node check and browser smoke catch it before deploy.
- [Docs drift from specs and demos rot as the API changes] → mapping coverage gate, `check:demos` at range limits, openspec apply guidance.
- [Translation backlog] → `translationPending` front matter, reported by `check:docs`; page-set parity is enforced, content parity is reviewed.
- [Moving `docs/` changes shipped files] → `package.json:files` updated in the same change; assert with `npm pack` in CI.
- [SSR build touching browser APIs] → components import three/tsculpt only inside `onMounted`; the VitePress build fails on violations.

## Migration Plan

1. Scaffold `press/` (package, VitePress config, theme, logo), move `docs/` → `press/docs/` and `missing.md` → `openspec/`, fix `package.json:files`, README links, `openspec/config.yaml`, `.gitignore`, `biome.json`.
2. Demo spike: build script + minimal `Demo.vue` with one defining demo; verify bundling, wasm resolution, pre-warm behaviour, sizes and timings.
3. Write `spec-map.json` and the page skeleton; transcribe specs into English pages (in capability order).
4. Mirror the `zh-Hans` tree; mark pages translated as they are written.
5. Add `check:docs`, `check:demos`, browser smoke, CI job.
6. Deploy to `tsculpt.emedware.dev` with the `/demos/*` cache rule; verify a second visit reuses cached assets.

Rollback: the site is additive; removing the CI job and `press/` restores the prior state. The docs move is reversible by moving the files back and reverting the three references.

## Open Questions

- Deploy provider (Vercel as with the linq docs site, Cloudflare Pages, or GitHub Pages): only affects whether the immutable `/demos/*` header is configurable; the versioned asset path keeps every host correct without it.
- Whether some moved `docs/` files (`builders.md`, `benchmarks.md`, `geometry-backend-optimizations.md`) should be published or kept internal — assumed published because the whole `docs/` tree moves to `press/docs`.
- Whether tsculpt should later export a documented browser entry (registry + `registerRuntimeAlgorithms` + `withGlobals`) so demo bundles stop importing internals; not needed while demos live in this repo.
- Algolia DocSearch after launch; VitePress local search until then, per-locale from day one.
