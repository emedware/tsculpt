# Tasks

## 1. Core module-initialization tracking

- [ ] 1.1 Add an internal ambient module-initialization session in `src/core/diagnostics.ts`/`src/core/globals.ts` that registers managed scope entries started during module evaluation and drains them until quiescent, for both native async-context and browser-fallback hosts; verify with targeted `npx vitest run src/core/diagnostics-fallback.test.ts src/core/diagnostics.test.ts`
- [ ] 1.2 Ensure tracked init scopes preserve nested/sibling serialization, globals restoration, rejection propagation and findings/notes attribution exactly once; verify with targeted `npx vitest run src/core/diagnostics-fallback.test.ts src/core/diagnostics.test.ts src/core/notes.test.ts src/core/notes-cache.test.ts`
- [ ] 1.3 Add core tests covering synchronous and suspended module-init scopes, work spawned by awaited init callbacks, failing init work and a later independent request after failure; verify the new tests fail before the implementation and pass afterward

## 2. Worker module readiness

- [ ] 2.1 Integrate tracked module initialization into both owner-bound and metadata paths of `readModule` in `src/worker/vite.worker.ts`, awaiting init work before `parameterizedExports`, metadata/workspace responses or render export use and clearing rejected module-cache entries; verify with targeted worker/e2e diagnostics checks and `npx vitest run src/worker/workerRef.test.ts`
- [ ] 2.2 Simplify `example/worker-gate-fixture.sculpt.ts` to remove top-level `await`, the captured `initOverride`, `void` discard and throwaway return value; keep only the meaningful tracked init override coverage and update `e2e/worker-diagnostics.spec.ts` expectations; verify the worker diagnostics e2e specs pass and the fixture has no top-level `await`
- [ ] 2.3 Verify metadata and first render each receive file-wide init diagnostics/notes once and a failed module initialization can be retried independently; verify with targeted diagnostics/notes tests plus worker e2e specs

## 3. CLI module evaluation

- [ ] 3.1 Route CLI module imports in `src/cli/compiler.ts` (`compileMesh` and `importSculptModule`) through the tracked module-initialization helper so CLI awaits init work before export selection, descriptor validation and output writes; verify with targeted `npx vitest run src/cli/compiler.test.ts`
- [ ] 3.2 Add CLI tests for suspended module-init findings/notes, init rejection leaving existing output untouched and temporary module cleanup on success/failure; verify with targeted `npx vitest run src/cli/compiler.test.ts`
- [ ] 3.3 Ensure batch preflight via `importSculptModule` awaits tracked init work without duplicating compilation findings; verify with targeted `npx vitest run src/cli/compiler.test.ts` and batch/compile smoke coverage

## 4. Documentation and skills

- [ ] 4.1 Update `press/docs/model-diagnostics.md`, `press/docs/model-notes.md` and `press/docs/cli-module-evaluation.md` for tracked module initialization and no top-level-`await` requirement, update the zh-Hans counterparts in the same change or mark them `translationPending`, and keep `press/spec-map.json` entries valid; record that no new demo is needed because this changes evaluation lifecycle rather than a runnable modeling feature
- [ ] 4.2 Review and update affected repository skill guidance (`skills/tsculpt-primitives/SKILL.md`, `skills/tsculpt-parametric/SKILL.md` if their `withGlobals`/module-init wording changes); verify examples against the implemented public interface and update `agents/openai.yaml` only if discovery wording changes
- [ ] 4.3 Run `npm --prefix press run check:docs` and verify it passes with the updated English/zh-Hans pages and capability mappings

## 5. Integration verification

- [ ] 5.1 Run `npm run test:smoke` locally and verify the tier passes, including the added/changed targeted core, CLI and diagnostics tests
- [ ] 5.2 Run `npm run build -- --outDir "$(mktemp -d)"` and verify the production build succeeds with the existing Vite target (no `build.target` increase) and the simplified worker gate fixture
- [ ] 5.3 Review the final diff for Press docs, skills and stale top-level `await` usage, then verify no unrelated changes remain

## Workflow follow-up

- Archive the change after review requirements are satisfied and verify links/capability mappings with `npm --prefix press run check:docs`.
