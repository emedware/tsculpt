# Tasks

## 1. Worker timeout and restart

- [x] 1.1 Give `WorkerManager` a worker factory, a finite configurable default request timeout (120,000 ms) and restart behavior that terminates and replaces the worker; verify unit tests with a fake worker cover timeout rejection (request type and ms in message), configured timeout values, worker replacement and ignored late responses.
- [x] 1.2 Wire the render and analysis workers in `src/client/lib/source.ts` through factories and expose cancellation/replacement without changing the `modules`/`entries`/`render`/`analyzePack` call surface; verify existing source/worker tests and new restart tests pass.

## 2. Viewer elapsed progress and cancel

- [x] 2.1 Extend the delayed pending indicator (`DelayedIndicator` and `EntryViewer.vue`) to show updating elapsed seconds after 100 ms and clear on settle, failure or navigation; verify unit tests with fake timers cover no display before 100 ms, increasing seconds and clearing.
- [x] 2.2 Add a cancel action ("Cancel render") while a preview is pending; make cancellation supersede the running job and any queued pending edit by restarting the render worker, keep the previous displayed mesh/statistics, ignore stale results and show a cancelled status that clears on the next render; verify `PreviewSession`/controller unit tests and a browser test using the slow-render fixture, including that a subsequent edit renders with its own statistics.
- [x] 2.3 Ensure timeout or worker-error failures in the viewer leave the pending state with an error status and a fresh worker so the next edit renders; verify with unit tests for timeout recovery and the e2e preview-pipeline suite.

## 3. Documentation, skills and verification

- [x] 3.1 Update `press/docs/mesh-preview.md` (and `press/zh-Hans/docs/mesh-preview.md` or translationPending marker) with elapsed progress, cancellation/worker restart and finite timeout behavior; verify with `npm --prefix press run check:docs`.
- [x] 3.2 Review skills: viewer pending-progress/cancel UI is not described in the existing skill guides, so record that no skill update is needed and confirm `npm run test:skills` stays green.
- [x] 3.3 No new demo row is required (no new public API); verify the existing render-loop demo still passes with `npm --prefix press run check:demos`.
- [x] 3.4 Run `npm run check:type`, `npm test`, the e2e preview-pipeline spec (`npx playwright test --config=e2e/playwright.config.ts e2e/preview-pipeline.spec.ts`) and `npm run test:integration`; update `openspec/missing.md` if needed and verify with `npm --prefix press run check:docs`.

## Workflow follow-up

- [x] 4.1 Round-1 review fixes: restore export/repair session accessors after cancel; `LatestJobQueue.settle()` stale job no longer preempts a different-generation active job; unified render+analysis busy so analysis-only stalls show elapsed/Cancel (spec/docs reconciled); `WorkerManager` requires a factory (fail fast) with bare-instance timeout-recovery test; constrained spinner box stops overlay overlap; e2e crash-fixture (ErrorView/pending-clear/next-edit) and export-after-cancel coverage.

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.
