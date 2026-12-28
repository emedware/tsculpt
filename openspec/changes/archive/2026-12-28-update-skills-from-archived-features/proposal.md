# Proposal

## Why

Several recently shipped modeling operations are documented in Press and the OpenSpec archive, but the repository skills still guide agents through the earlier API. Updating the skills will make the new operations discoverable and correct outdated guidance where similarly named APIs coexist.

## What Changes

- Review the archive entries from the three-day audit and map each user-facing addition or changed workflow to a repository skill.
- Update the existing skill guides and their discovery descriptions where needed, using concise examples and constraints verified against current public APIs.
- Check existing coverage for adjacent user-visible changes such as mesh repair and export validation.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. This change documents behavior already shipped.

## Impact

The update affects the tsculpt skill guides and, where discovery wording needs to change, their agent metadata. Round-1 review also exported `withGlobals` from the public facade (`src/core/index.ts`, tested in `src/core/public.test.ts`) so the generation-scoping guidance in the guides is callable as documented. Round-3 recovery hardened its scoping in `src/core/globals.ts` so independent top-level scopes still serialize while nested scopes inside an active scope merge and restore, and pointed the preview worker (`src/worker/vite.worker.ts`) at the internal root-scope entry; tests cover the public surface, nested/independent serialization, and preview caching. Round-4 recovery further serializes concurrent nested siblings, makes inactive async scopes (detached callbacks) re-enter as top-level, tightens the browser fallback and covers it with forced-fallback tests, and moves the Press demo runner (`press/scripts/build-demos.mjs`, `Demo.vue`) onto the same root-scope entry. Round-5 recovery keeps root-scope browser fallback nested classification active across awaits, serializes fallback nested siblings through parent scope locks, and documents the remaining non-root browser fallback limitation for concurrent independent public scopes. Round-6 recovery fixes delayed fallback siblings by attaching post-await nested scopes to the active top-level scope's child lock and narrows the browser fallback guarantee accordingly.

Out-of-scope tree changes (recorded at review, not part of this change): the working tree also contains pre-existing modifications to `openspec/config.yaml` (Press/skills review rules), `press/docs/contributing-docs.md` and `press/zh-Hans/docs/contributing-docs.md` (deployment-check section), and `press/spec-map.json` (`press-deployment` mapping). These predate this change's implementation, were not created or relied on by it, and do not belong to its scope; they must be committed or discarded separately rather than bundled with the skills update.
