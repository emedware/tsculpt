# Contributing documentation

This site is generated from `press/` in the tsculpt repository. Pages here describe only behaviour recorded in the capability they are mapped to in `press/spec-map.json`; that map is the traceability mechanism, so pages do not need visible spec links. Keep such a link only when it genuinely helps the reader. Write pages as explanations, instructions and troubleshooting guidance — what to do, what happens, and how to handle limits — not as copied requirements or acceptance scenarios.

## Updating pages with a change

An applied OpenSpec change that adds or modifies a capability **must** update or add the documentation page(s) mapped to that capability in the English tree (`press/docs/`) in the same change. The corresponding `zh-Hans` page (`press/zh-Hans/`) is either updated in the same change or carries `translationPending: true` front matter; `npm run check:docs` in `press/` lists every page carrying that marker and fails on unmapped capabilities, missing mapped pages, or locale page-set drift.

## Adding a demo

1. Add `press/demos/<name>.sculpt.ts` — a self-contained sculpt whose labeled `Decimal<min, max>` / `Integer<min, max>` parameters are the controls shown on the page.
2. Display its source with `<<< @/demos/<name>.sculpt.ts` and run it with `<Demo name="<name>" />` on the page mapped to the capability the demo exercises (register the demo in that capability's `spec-map.json` entry).
3. Run `npm run build-demos`, `npm run check:demos` (evaluates the demo in Node at defaults and at every declared limit) and `npm run check:docs` in `press/`.

Demo bundles are build artifacts: they are written to the gitignored `press/public/demos/<key>/` directory and `press/demos.gen.json`, and are never committed or shipped in the npm package. After a page is displayed, the shared runtime and all WASM backends are pre-warmed once (skipped when the connection requests reduced data use); demo assets are served from a versioned path so they can be cached immutably.

## Checking a deployment

After deploying, open `https://tsculpt.emedware.dev` and check that it serves the documentation over HTTPS. In your browser’s Network panel, keep caching enabled and confirm that responses under `/demos/` and `/assets/` have a long-lived `Cache-Control` header with `immutable`. Revisit a demo page and check that the runtime, viewer and WASM load from cache without downloading their response bodies again.

## Checks

- `npm run check:docs` — spec coverage, en/zh-Hans page parity, pending translations, stale references to moved `docs/` paths, relative links, demo/page parity, manifest freshness, `/clipper2z.wasm` presence.
- `npm run test:check-docs` — self-tests for `check:docs` (broken sibling links, stale paths, relocation prose in active/main/archived specs, stale nav targets).
- `npm run check:demos` — every demo evaluated in Node at defaults and parameter limits.
- `npm run build` — the VitePress build (fails on dead internal links).
