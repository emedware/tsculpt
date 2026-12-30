# Proposal

## Why

Module initialization currently relies on JavaScript top-level `await` whenever a sculpt file starts asynchronous scoped work at module scope (for example the worker ownership gate fixture). Vite 6's production target (`es2020` plus the default browser floor) cannot emit top-level `await`, so `npm run build` fails on that fixture even though the development server and tests work. Raising the build target would silently drop older browser support just to preserve a dependency on a syntax feature.

Instead, TSculpt should own module-initialization lifetime the same way it already owns model evaluation: scoped work started during module initialization is tracked by the framework and awaited before the module's exports, metadata or first render are used. Authors then do not need top-level `await` (or throwaway values and `void` discards) for module-scope overrides.

## What Changes

- Track scoped work started during sculpt-module initialization across browser worker and CLI hosts, and await all such work (including work spawned by awaited init scopes) before exposing exports, workspace metadata or a render.
- Apply module-initialization findings and notes from tracked work exactly once to the module's file-wide diagnostics/notes and to the first applicable render, preserving failure propagation and globals restoration.
- Keep detached, unawaited callbacks that outlive an evaluation unsupported; only work started while module initialization is active becomes framework-managed.
- Keep the production build at the existing Vite browser target; remove top-level `await` from `example/worker-gate-fixture.sculpt.ts` and simplify its init override to a plain tracked `withGlobals` call without throwaway async/return boilerplate.
- Extend unit, CLI, worker/e2e and build verification to cover synchronous and suspended tracked module-init work, rejection, metadata/render ordering, and a production build.

## Capabilities

### New Capabilities

<!-- None. -->

### Modified Capabilities

- `model-diagnostics`: module initialization joins the structured evaluation lifetime; tracked init work is awaited and attributed automatically, including suspended work and failures, without requiring top-level `await`.
- `model-notes`: notes emitted by tracked module-initialization work are file-wide and available to every export and first render.
- `cli-module-evaluation`: CLI imports await tracked module-initialization work before export selection, parameter validation and evaluation, and propagate init failures and findings.

## Impact

- Core evaluation/ownership: `src/core/globals.ts`, `src/core/diagnostics.ts` and related scope/work tracking.
- Hosts: `src/worker/vite.worker.ts`, `src/cli/compiler.ts`, plus any host importing sculpt modules or reading exports/metadata.
- Fixtures/tests: `example/worker-gate-fixture.sculpt.ts`, `e2e/worker-diagnostics.spec.ts`, `src/core/diagnostics-*.test.ts`, `src/cli/compiler.test.ts`, and build verification in CI.
- Documentation: `press/docs/model-diagnostics.md`, `press/docs/model-notes.md`, `press/docs/cli-module-evaluation.md` and affected skills guidance if public scope behavior wording changes.
- No geometry or tessellation behavior changes; no new public modeling API is required.
