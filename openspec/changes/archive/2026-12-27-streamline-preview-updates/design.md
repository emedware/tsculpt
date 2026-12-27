# Design

## Context

EntryViewer ignores late responses after WorkerManager has already posted each job. packMeshForTransfer analyzes the unpacked mesh before returning.

## Goals / Non-Goals

Bound queued work per viewer. Leave computation caching and synchronous WASM interruption separate.

## Decisions

Resolve entry metadata and saved overrides before dispatch. Keep one active job and one replaceable pending snapshot per viewer. Dispatch immediately when idle to avoid debounce latency. Settle superseded waiters explicitly and let export follow the latest revision. Tag errors and results with entry generation and revision.

Transfer geometry first. After display, schedule canonical analyzePack on a separate worker with a copy, keeping one latest pending analysis. This avoids blocking subsequent renders or detaching viewer buffers. Clear stale stats and let export await matching analysis or compute it on demand. Start one 100 ms timer per continuous wait. Keep the prior mesh visible.

## Risks / Trade-offs

Late replies after navigation → invalidate generations and clear timers on teardown. Active WASM can still delay the last edit → report queue time separately from compute and frame time.
