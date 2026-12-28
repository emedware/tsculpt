# Tasks

## 1. Translate pending pages

- [ ] 1.1 Translate every page listed as `translationPending` by `npm --prefix press run check:docs` from its English counterpart, preserving headings, links, code blocks, demo source references and `<Demo>` components, and remove `translationPending: true` after translating. Verify: `check:docs` lists no pending pages and the `en`/`zh-Hans` page sets remain equal.
- [ ] 1.2 Proofread a spot-check of at least three translated pages (quickstart, solid-booleans, benchmarks) against their English sources and verify `npm --prefix press run build` succeeds.

## Workflow follow-up

- Archive after translation and review using `openspec archive translate-press-zh-hans`.
