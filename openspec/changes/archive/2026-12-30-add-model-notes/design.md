# Design

## Context

The preview worker imports a sculpt module once, then evaluates individual entries under an owned scope. It includes diagnostics in successful mesh packs and attaches diagnostics to thrown errors. The viewer already coordinates render results, failures, and displayed preview snapshots.

## Goals / Non-Goals

Support file-wide instructions and notes emitted by selected model code, including deferred helpers and failed examples. Expected behavior is author documentation. Status continues to reflect actual diagnostics, with its existing severity and failure semantics. CLI display and machine-readable assertions are outside this change.

## Decisions

- Collect during module initialization and model evaluation. Runtime collection supports interpolation and conditional helper calls, which static extraction cannot reliably infer. Store initialization notes with the loaded module and expose them through workspace metadata so they are available independently of mesh generation. Keep collection scoped to the owning evaluation, including deferred work, and make the tag harmless without a collector.
- Associate note emissions with reusable computations and replay them on cache hits. Cache hits can bypass the tag entirely, so storing only the final worker response would miss notes during partial reuse. Follow computation invalidation and dependency ownership. Pass notes through both the successful render result and the worker error boundary.
- Commit model notes with the accepted preview outcome, including failures. Reuse the viewer's render lifecycle so late results cannot replace notes from a newer selection. Invalidate note metadata with existing module and preview cache invalidation on source changes.
- Render Markdown in one panel with raw HTML disabled and safe link handling. Normalize common indentation and surrounding whitespace before deduplication, preserving internal indentation and distinct interpolated values. Place expected-behavior notes before operations that may fail.

## Risks / Trade-offs

- Cached and deferred computations can drop notes or leak them across renders. Exercise shared dependencies, cache reuse, invalidation, and overlapping preview requests.
- A render can fail before reaching a model note. Put unconditional guidance in file-wide notes and place model expectations before the relevant operation.
