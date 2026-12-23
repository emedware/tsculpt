# algorithm-selection Specification

## Purpose

Provide one explicit geometry-backend preference shared by the browser, worker
and CLI entry points, with predictable DI registration semantics underneath it.

## Requirements

### Requirement: Single runtime backend order

All geometry entry points SHALL register algorithm backends by iterating one
documented preference order (`RUNTIME_ALGORITHMS` in
`src/core/ts/algorithmPolicy.ts`): `ecmaPoly`, `earcut`, `ts-csg`, `clipper2`,
`ts-extrude`, `jscad`. Runtime entry points SHALL NOT hand-list backends; the
test-only Vite injection below is the sole exception.

#### Scenario: 3D booleans prefer the WASM backend

- **WHEN** a capability is provided by both `ts-csg` and `jscad` (for example `union3`)
- **THEN** `ts-csg` is the registered provider, because it precedes `jscad` in the order

#### Scenario: Entry points consume the order instead of copying it

- **WHEN** the worker or the bundled CLI compiler registers the runtime backends
- **THEN** it iterates `RUNTIME_ALGORITHMS` over a module registry keyed by name, and a name in the order that has no module raises a `DIError`

#### Scenario: The module registry matches the order

- **WHEN** the module registry (`src/algorithms/registry.ts`) is compared with the runtime order
- **THEN** both name sets are identical

### Requirement: First-wins, idempotent DI registration

`register()` SHALL let the first service providing a capability win and SHALL
treat repeated initialization as a no-op.

#### Scenario: Duplicate initialization keeps the first winner

- **WHEN** `register()` is called again while a registration is pending or after it completed
- **THEN** the call returns without throwing and the first registration keeps serving

#### Scenario: A failed first registration commits nothing and is retryable

- **WHEN** the first registration fails (a factory throws, a service is not an object, or an async service rejects)
- **THEN** the error reaches the caller (synchronously for a throw, through a pending capability call for an async rejection), no dependency from the failed attempt is committed, and a corrected registration succeeds

#### Scenario: Pending callers observe async failures

- **WHEN** a capability is called while registration is pending and that registration rejects
- **THEN** the call rejects with the same error rather than hanging or reporting a missing registration

### Requirement: Test fakes are not runtime backends

Fake services used by computation unit tests (`TEST_ALGORITHMS`: `op3.tester`,
`op2.tester`) SHALL NOT appear in the runtime order.

#### Scenario: Test DI injection

- **WHEN** the Vite DI plugin is configured for the test environment
- **THEN** it injects the polygon and triangulation backends plus the fakes, and the runtime order contains none of the fakes

### Requirement: Backend selection happens only at registration

A backend that fails at call time SHALL surface its error to the caller. A later
backend in the order SHALL NOT be used as a runtime fallback, with one exception:
when the `ts-csg` WASM module cannot load or initialize, the 3D operations
(`union3`, `intersect3`, `subtract3`, `hull3`) dispatch to JSCAD under the
`algorithm-fallback` capability, implemented inside the ts-csg service rather
than by DI re-selection.

#### Scenario: ts-csg WASM initialization failure

- **WHEN** `ts-csg` WASM fails to initialize at call time
- **THEN** the operation executes using JSCAD per the `algorithm-fallback` capability, with a single diagnostic identifying the fallback
