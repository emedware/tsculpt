# Computed architecture

The [runtime specification](../openspec/specs/computed-runtime/spec.md) defines evaluation and invalidation. The [facade specification](../openspec/specs/computed-facade/spec.md) covers construction, method exposure and result wrapping.

## Why a computation graph?

The earlier `PromiseChain` design made asynchronous geometry calls easy to chain, but a settled promise represents one evaluation. A parameter edit can make several downstream results stale while leaving unrelated geometry valid. Explicit dependencies let the runtime reuse unaffected work.

## Where to add an operation

1. Implement the operation on resolved base objects. An injected algorithm can return a value or a promise, so WASM initialization stays inside the service.
2. Mark the public method with `@computed()` or `markComputedMethod`. Use `lift` for standalone functions. Keep dependency tracking in the wrapper so the base algorithm also works outside a graph.
3. Call `compute()` at the point that needs concrete geometry, such as a renderer or exporter. When an external parameter changes, invalidate its source computation.

See the [counter tests](../src/core/computed/runtime.test.ts) for a minimal example and the [contour methods](../src/core/types/contour.ts) for geometry examples.

## Cached geometry and the geometry model

The runtime caches each node's resolved result. Because [geometry is tessellated before operations](geometry-model.md), a cached node holds concrete vertex or mesh data rather than an analytic definition, so an unchanged branch can be reused without repeating its upstream sampling or boolean work.

Caching scope is per computation node within a render. Changing a `generation` global such as `grain` invalidates a reused module-level export's dependency chain before the next render, and function exports run fresh with new parameter values. Content-addressed partial-result caching across parameter edits is not implemented yet; it is tracked in [missing.md](missing.md) and [`plans/TODO.md`](../plans/TODO.md).
