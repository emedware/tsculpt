# Proposal

## Why

tsculpt has no user-facing documentation site: the README is the entry point, `docs/` holds engineering notes, the normative behaviour lives in 43 OpenSpec specs no reader sees, and the README's "Documentation" link points at a third-party generated site. Readers cannot see implemented operations running next to an explanation.

## What Changes

- Add `press/`: a VitePress 2.x project built as deployment-ready output for `tsculpt.emedware.dev` (live deployment is an explicit follow-up requiring host credentials, out of scope here), owning its own `package.json`, with an English root and a `zh-Hans` translation tree.
- Move the documentation files under `docs/` into `press/docs/`, and the backlog file into `openspec/missing.md`. Update the package `files` entries, README links and `openspec/config.yaml` references that name the old paths.
- Transcribe every `openspec/specs` capability into documentation pages through an explicit spec-to-page mapping; a docs check enforces that no spec is undocumented and no mapped page is missing in either locale. Each applied change updates its mapped page(s).
- Add interactive demos from press-owned `press/demos/*.sculpt.ts` files: transpiled and bundled at docs build time with their parameter metadata, shown as source and runnable in the page with parameters and status — no dev server, no viewer app.
- Pre-warm the demo runtime and all WASM binaries after page display; serve demo assets from a versioned directory so caching treats them as immutable. Do not narrow the WASM set.
- Add docs checks (spec coverage, demo compilation in Node, link/page parity) to CI.

## Capabilities

### New Capabilities

- `press-documentation`: the documentation site — content sourced from `openspec/specs`, the spec-to-page mapping and its coverage gate, en + `zh-Hans` locales, movement of `docs/`, and the update rule for applied changes.
- `press-demos`: press-owned demo sculpt files bundled at build time, the in-page view/parameters/status component, pre-warming and caching of the runtime and all WASM backends, and their checks.

### Modified Capabilities

None.

## Impact

New `press/` npm project (VitePress 2.x alpha, its own lockfile); `package.json` `files` entries and README links that name `docs/…`; `openspec/config.yaml` context path; root `.gitignore` and `biome.json` scopes; a CI job for docs and demos. The npm package surface is otherwise unchanged; `skills/` stays untouched. No tsculpt runtime behaviour changes.
