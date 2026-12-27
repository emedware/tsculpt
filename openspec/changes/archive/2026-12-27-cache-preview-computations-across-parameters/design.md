# Design

## Context

Constant exports invalidate entire computation graphs when generation parameters change, while function exports may create fresh nodes each time.

The `withGlobals` semaphore serializes updates to the shared generation object. Record reads within that scope, including across awaits, and do not infer purity from equal function bodies.

## Goals / Non-Goals

**Goals**

- Reuse unchanged geometry across parameter edits.

**Non-Goals**

- Changes to unrelated sculpt operations or file formats.

## Decisions

Extend computed runtime and worker with worker-local bounded LRU for eligible pure nodes. Key by stable operation identity and resolved inputs plus observed generation reads and backend/source identity. Treat untracked or opaque inputs conservatively, preserve dynamic branch dependencies, and isolate pending results across renders. Start with explicit eligibility for built-in computations instead of hashing function source.

Preserve the public semantics of explicit `invalidateComputations(root)`; selective reuse applies to parameter-driven preview evaluation.

## Risks / Trade-offs

Untracked state can produce stale geometry. Prefer reevaluation when dependencies cannot be captured safely.
