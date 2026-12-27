# Tasks

## 1. press/ scaffold and repository moves

- [ ] 1.1 Create the `press/` npm project: `private: true`, `type: module`, exact-pinned VitePress 2.x alpha, `three`, dev/build/preview scripts on a port distinct from 5473 and 5573, committed lockfile. Verify: `npm install` then `npm run build` in `press/` emits a static site.
- [ ] 1.2 Configure the site: `base: '/'`, title/description, `sitemap.hostname` = `https://tsculpt.emedware.dev`, `en` root and `zh-Hans` locale, per-locale nav/sidebar/search, logo from `public/tsculpt.svg`. Verify: the build emits a sitemap naming the host and routes under both locales.
- [ ] 1.3 Theme skeleton with the `Demo` component registered, light/dark, code styling; root `biome.json` ignores `press/`; `press/tsconfig.json` + `vue-tsc`. Verify: `vue-tsc` passes and `npx biome check` at the root does not scan `press/`.
- [ ] 1.4 Move `docs/*` except `missing.md` to `press/docs/` and `missing.md` to `openspec/`; update `package.json:files`, README links to `docs/…`, `openspec/config.yaml:context`; add `press/.vitepress/cache`, `press/.vitepress/dist`, demo output and manifest paths to `.gitignore`. Verify: `npm pack` contains the documentation at its new paths, no tracked file references the old `docs/` paths, `openspec validate` passes.

## 2. Demo pipeline and in-page component

- [ ] 2.1 Write `press/scripts/build-demos.mjs`: run `paramMetadataInjector().transform` on each `press/demos/*.sculpt.ts`, transpile with `ts.transpileModule`, bundle per-demo entries plus a `boot` entry importing the full algorithm registry via esbuild (`splitting`, `format: 'esm'`, `platform: 'browser'`, `external: ['node:*']`, aliases to `src/core`), emit into `press/public/demos/<key>/`, write `demos.gen.json` (name, entry, parameter metadata, source hash, asset dir). Verify: one demo builds, a shared chunk plus per-demo chunk are emitted, and the manifest lists its parameters.
- [ ] 2.2 Copy and resolve WASM: `ts_csg_bg.wasm` and `ts_extrude_bg.wasm` beside the emitted chunks, `clipper2z.wasm` at the site root, `key` derived from the tsculpt version plus a hash of demo sources and build config. Verify: serving the built site loads every demo and no WASM request 404s; changing a demo or the version changes the asset directory.
- [ ] 2.3 Add `Demo.vue`: server-rendered placeholder, status line and parameter controls from the manifest; on mount, pre-warm after display (`requestIdleCallback`, skipped under `saveData`) by dynamically importing `boot` and `three`; import the demo entry on intersection; evaluate via `parameterizedExports` + `withGlobals` + `resolveComputable`; render with a press-owned three.js viewer (OrbitControls, edges); status idle/computing/rendered/error, keeping the previous mesh while recomputing, re-running on parameter change. Verify: dev page renders a demo, the pre-rendered HTML contains source and controls, a parameter change updates the mesh, and a forced throw shows its error in place.
- [ ] 2.4 Display each demo's own source with `<<< @/demos/<name>.sculpt.ts` and verify in `check-docs` that every `press/demos/*.sculpt.ts` is referenced, every reference resolves, and the manifest source hash matches. Verify: a page referencing a removed demo fails the check, and editing a demo without rebuilding fails the hash comparison.
- [ ] 2.5 Add the first defining demo (a plate with holes and an axle, labeled `@group` parameters with `Decimal<min,max>` ranges) and record measured sizes (runtime chunk, three chunk, WASM, per-demo chunk) and pre-warm timing in the change notes. Verify: the Node check evaluates it at defaults and range limits, the browser renders it, and the measurements are recorded; if the pre-warm blocks the main thread, delay it to the first demo intersection without narrowing the WASM set.

## 3. Spec-mapped documentation (English)

- [ ] 3.1 Write `press/spec-map.json` mapping every `openspec/specs/<capability>` to at least one page and create the page skeleton with navigation. Verify: `check:docs` passes coverage for all 43 capabilities and fails when one mapping is removed.
- [ ] 3.2 Transcribe the concepts and modeling capabilities into pages (geometry representation and patterns, computed runtime, algorithm selection and fallback, parameters, primitives, booleans, extrusions, mesh operations, export, preview). Each page explains the behaviour, shows a runnable example, and links its OpenSpec capability. Verify: every mapped page builds, its spec link resolves, and any example shown is a shipped demo or a compiled snippet.
- [ ] 3.3 Transcribe the CLI, configuration and benchmark capabilities and write the getting-started pages from the README; point the README documentation link at the site. Verify: pages build with no dead links and the README link resolves to `https://tsculpt.emedware.dev`.
- [ ] 3.4 Add demos for the main documented operations and place them on their mapped pages. Verify: every demo is referenced by a page mapped to its own capability, and `check:demos` passes.
- [ ] 3.5 Write `press/scripts/check-docs.mjs`: spec coverage, `en`/`zh-Hans` page parity, pending-translation list, stale references to moved `docs/` paths, demo/page parity, manifest hash, `/clipper2z.wasm` presence. Verify: each deliberate failure produces a nonzero exit naming the offending item.

## 4. Simplified Chinese tree

- [ ] 4.1 Add the `zh-Hans` tree: locale label, `html` language attribute, translated navigation and controls, and a `zh-Hans` counterpart for every page; untranslated pages carry `translationPending: true` front matter. Verify: the parity check passes for the page set, the language switch opens the counterpart page, and `check:docs` lists the pending markers.
- [ ] 4.2 Translate every page and clear its pending marker. Verify: `check:docs` reports no pending pages and a spot-check of three pages reads correctly against their English source.

## 5. Checks, CI and deployment

- [ ] 5.1 Implement `check:demos`: evaluate every demo in Node at defaults and at its declared parameter limits using the same metadata and runtime registration as the site. Verify: a deliberately broken demo fails the check naming the demo and the error.
- [ ] 5.2 Add a browser smoke check (Playwright, reusing the `e2e/` harness) that opens a built demo page and observes rendered geometry, its controls and a status line. Verify: the smoke passes against the built site and fails when the demo script is withheld.
- [ ] 5.3 Add the docs CI job: build WASM, install and build `press/`, typecheck, `check:docs`, `check:demos`, build the site, run the smoke. Verify: the workflow passes on a pull request and fails on a broken demo or missing mapping.
- [ ] 5.4 Record the update rule in `openspec/config.yaml` apply guidance and on a documentation-contributing page: a change updates its mapped English page(s) and either updates or marks `zh-Hans`, and a new demo follows the `press/demos` workflow. Verify: applying a sample change with the guidance updates the page as described.
- [ ] 5.5 Deploy the built site to `tsculpt.emedware.dev` with a long-lived immutable cache rule for `/demos/*`. Verify: a second visit serves runtime, viewer and WASM from cache without downloading bodies, and a rebuilt site publishes new asset paths.

## Workflow follow-up

- Archive the change after review, keeping the mapped documentation pages and the specs in step.
