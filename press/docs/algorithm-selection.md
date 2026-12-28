---
title: algorithm-selection
---

# algorithm-selection

Provide one explicit geometry-backend preference shared by the browser, worker
and CLI entry points, with predictable DI registration semantics underneath it.

## How it works

### Single runtime backend order

All geometry entry points register algorithm backends by iterating one
documented preference order (`RUNTIME_ALGORITHMS` in
`src/core/ts/algorithmPolicy.ts`): `ecmaPoly`, `earcut`, `ts-csg`, `clipper2`,
`ts-extrude`, `jscad`. Runtime entry points do not hand-list backends; the
test-only Vite injection below is the sole exception.

When a capability is provided by both `ts-csg` and `jscad` (for example `union3`), `ts-csg` is the registered provider, because it precedes `jscad` in the order.

When the worker or the bundled CLI compiler registers the runtime backends, it iterates `RUNTIME_ALGORITHMS` over a module registry keyed by name, and a name in the order that has no module raises a `DIError`.

When the module registry (`src/algorithms/registry.ts`) is compared with the runtime order, both name sets are identical.

### First-wins, idempotent DI registration

`register()` lets the first service providing a capability win and treats repeated initialization as a no-op.

When `register()` is called again while a registration is pending or after it completed, the call returns without throwing and the first registration keeps serving.

When the first registration fails (a factory throws, a service is not an object, or an async service rejects), the error reaches the caller (synchronously for a throw, through a pending capability call for an async rejection), no dependency from the failed attempt is committed, and a corrected registration succeeds.

When a capability is called while registration is pending and that registration rejects, the call rejects with the same error rather than hanging or reporting a missing registration.

### Test fakes are not runtime backends

Fake services used by computation unit tests (`TEST_ALGORITHMS`: `op3.tester`,
`op2.tester`) do not appear in the runtime order.

When the Vite DI plugin is configured for the test environment, it injects the polygon and triangulation backends plus the fakes, and the runtime order contains none of the fakes.

### Backend selection happens only at registration

A backend that fails at call time surfaces its error to the caller. A later
backend in the order is not used as a runtime fallback, with one exception:
when the `ts-csg` WASM module cannot load or initialize, the 3D operations
(`union3`, `intersect3`, `subtract3`, `hull3`) dispatch to JSCAD under the
`algorithm-fallback` capability, implemented inside the ts-csg service rather
than by DI re-selection.

When `ts-csg` WASM fails to initialize at call time, the operation executes using JSCAD with a single diagnostic identifying the fallback.

## See also

- [Getting started](./quickstart.md)
