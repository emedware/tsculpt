# Design

## Context

See [proposal.md](./proposal.md) for motivation and [the mesh-preview delta](./specs/mesh-preview/spec.md) for requirements. `WorkerManager` (`src/client/lib/worker-manager.ts`) keeps a `pendingRequests` map with timeout code already present, but `requestTimeout` defaults to `Number.POSITIVE_INFINITY`. `source.ts` creates module-level render and lazy analysis managers over Vite workers, exposing `modules`, `entries`, `render`, `analyzePack`; `PreviewSession` in `preview-controller.ts` owns the latest-running/latest-pending queues and stale-result rejection, and `EntryViewer.vue` uses a 100 ms `DelayedIndicator` for the cog. A worker job cannot be interrupted while running except by terminating and replacing the worker.

## Goals / Non-Goals

**Goals:**

- Show elapsed pending time in seconds only after the existing 100 ms delay and clear it on settle, failure or navigation.
- Add a cancel action that restarts the render worker, keeps the previous displayed mesh/statistics, rejects in-flight work and lets the next edit run normally.
- Give worker requests a finite configurable default timeout (120 s) that rejects with a descriptive error and replaces the worker.
- Preserve latest-edit and stale-result semantics.

**Non-Goals:**

- Percentage progress or stage feedback from inside the kernel, streaming partial geometry, or pausing/resuming work.
- Cancelling CLI compilation.
- Changing worker protocol payloads beyond what timeout/cancel/restart requires.

## Decisions

- **Worker factory + restart.** Construct `WorkerManager` from a worker factory instead of a fixed instance so a manager can terminate and recreate its worker while keeping the same public `get`/`call` surface. Alternative: leave restart to callers — rejected because timeout/cancel recovery must be consistent for render and analysis workers.
- **Finite default timeout: 120 s, configurable.** The timeout branch already exists; set a finite default and keep per-instance overrides. On timeout: reject the request with `Worker request <type> timed out after <ms>ms`, clear pending entries and restart the worker. Alternative: 30 s default — rejected because legitimate large single-threaded renders may exceed it; 120 s matches the reported hang threshold while staying finite. `Infinity` may remain an explicit opt-out for debugging.
- **Cancel restarts the render worker and drops pending work.** Cancel is a superseding action: reject in-flight render and analysis requests with a distinguishable cancelled reason, terminate the worker(s), create fresh ones, keep `displayedPack`/`displayedStats` (previous mesh) and set a cancelled status that clears on the next render. Alternative: cancel only current and immediately run the pending edit — rejected to keep the action predictable; a new edit after cancel still renders normally.
- **Stale results cannot win.** Request ids are bound to the manager/worker generation; terminating a worker rejects its pending promises and any late message is ignored. `PreviewSession`'s existing revision/latest-edit checks stay authoritative.
- **Elapsed display in the existing delayed indicator.** Start the timer when the delayed indicator begins showing (at 100 ms), update text at ~100–250 ms intervals using the same lifecycle (settle/failure/navigation) so short renders show nothing new. Alternative: replace the cog with a progress bar — no measurable progress source exists in the single-threaded worker.
- **UI surface.** Expose a Cancel button beside the pending indicator (accessible label "Cancel render") and show a short "Render cancelled" status until the next render; add an e2e/browser test using the existing slow-render fixture and unit tests with fake workers and fake timers.

## Risks / Trade-offs

- [Terminating a worker loses initialized module/WASM state] → next request re-initializes lazily; accept a one-time cost on cancel/timeout and verify the following render succeeds.
- [Cancellation looks like an error in existing queues] → distinguish a cancelled rejection from failure in `PreviewSession` so the latest-edit queue settles without showing an error dialog.
- [Race between posted result and terminate] → reject and delete pending entries before/while terminating; ignore messages from old worker generation.
- [Timers/cog leak on navigation] → tie elapsed interval and status clearing to existing `DelayedIndicator`/`dispose` lifecycle and cover with unit tests.
- [Timeout too short for heavy models] → 120 s configurable default; performance work reduces typical waits and elapsed feedback shows progress meanwhile.

## Migration Plan

Internal client change; no modeling API change. The existing `modules/entries/render/analyzePack` call surface stays intact. Rollback is reverting the worker-manager/source/preview-controller changes.

## Open Questions

None blocking; exact refresh interval and cancel button placement are visual details validated in the browser test.
