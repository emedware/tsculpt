---
title: computed-runtime
---

# computed-runtime

Allow expensive geometry evaluations to share work and recompute only when their inputs change or a caller invalidates them. Cached node results are concrete resolved geometry (vertices and faces) produced by tessellation-first operations.

## How it works

### Lazy, shared evaluation

A computation defers its synchronous or asynchronous work until `compute()` and reuse the same promise while pending or successful until invalidated.

When two callers compute a new node before it settles, both receive the same promise and the computer runs once.

When a caller computes a previously resolved node without invalidating it, the caller receives the original fulfilled promise.

### Dependency invalidation

Invalidating a node clears its cache and notify subscribed dependents transitively without starting new work.

When two derived nodes depend on a source that is invalidated, both become stale and computing one refreshes the source and that branch only.

When an earlier run settles after invalidation and a successful second run, the earlier caller receives its own outcome and subsequent calls reuse the second promise.

### Failure and retry

The runtime propagates thrown errors and promise rejections and allow retry without explicit invalidation.

When a computer rejects on its first call and succeeds on its second, the first compute rejects with the original error and the next compute resolves successfully.

### Dependency-tree invalidation

`invalidateComputations(root)` invalidates the root and every computation reachable through its dependencies, so a cached computation that read an implicit external input such as `generation` globals recomputes from the new input. Dependents still be notified through normal invalidation.

When a cached computation reads `generation.grain`, the globals change, and its dependency tree is invalidated, the next compute returns the new grain instead of the cached value.

When a derived computation is invalidated together with its dependencies, both the dependency and the derived computation run again on the next compute.

### Parameter-driven invalidation

When generation parameters change, the renderer updates affected computations before resolving the preview. It reuses eligible resolved computations whose inputs and observed generation settings are unchanged. Function exports continue receiving the current parameters, and computations without safe reuse information is evaluated afresh as needed.

When a sculpt module exports a module-level computed mesh derived from `circle` and the render `grain` changes, the re-rendered mesh reflects the new grain.

When a sculpt module exports a function taking a parameter and the parameter value changes, re-rendering calls the function with the new value and reflects it.

When a parameter edit affects only one branch of a preview with two eligible branches, the unchanged branch is reused and the resulting geometry matches a fresh evaluation.

### Geometry results are cached as resolved vertices

Geometry computation nodes cache the concrete vertex or mesh result they resolve to, so an unchanged node is reused without repeating tessellation or boolean work. Invalidating a node clears its cached geometry.

When a geometry node with a resolved contour or mesh is computed again without invalidation, the caller receives the cached resolved geometry without rerunning its constructor or operation.

When a geometry node is invalidated, its cached geometry is cleared and the next compute produces a new result.

When a derived geometry node is invalidated directly while its upstream operand node is not, recomputing the derived node reuses the upstream node's cached resolved geometry.

## See also

- [Getting started](./quickstart.md)
