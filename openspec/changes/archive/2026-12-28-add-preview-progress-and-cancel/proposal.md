# Proposal

## Why

A slow or stuck preview shows only an indefinite cog: the worker manager defaults `requestTimeout` to infinity, so a request that never returns never rejects and the user cannot cancel it. Long renders should show elapsed progress and be cancellable without leaving the viewer stuck.

## What Changes

- Show elapsed-time progress in the viewer while a render or analysis remains pending past the existing 100 ms delayed indicator.
- Add a cancel action that restarts the render worker, discards in-flight work and preserves the previous displayed mesh and latest-edit semantics; a cancelled render is reported to the user.
- Give `WorkerManager` a finite, configurable default request timeout; on timeout reject the request with a descriptive error, restart the worker and leave the viewer able to render the next edit.
- Cover the delayed indicator, cancel/restart and timeout recovery paths with unit and browser tests, and update Press preview documentation and skills.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `mesh-preview`: Pending previews must show elapsed progress, support cancellation through worker restart, and fail with a descriptive error instead of pending forever when a worker request times out.

## Impact

Affects `src/client/lib/worker-manager.ts`, `src/client/lib/source.ts`, `src/client/lib/preview-controller.ts`, `EntryViewer.vue` and their tests; no public modeling API change. Independent of boolean changes, but keeps any remaining slow model responsive.
