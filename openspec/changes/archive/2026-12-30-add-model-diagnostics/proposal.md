# Proposal

## Why

A conflicting constraint can leave a plausible last valid mesh on screen, and a collision can go unnoticed until someone opens the console. Both checks already know what went wrong.

## What Changes

- Collect automatic diagnostics from constraint solves, assembly checks, explicit mesh validation and manufacturing reports. Allow individual calls to downgrade errors or suppress expected findings.
- Expose `assert`, `warn` and `info` to sculpt authors for custom checks.
- TSculpt owns each isolated evaluation through implicit resolution of returned geometry, lazy `Computed` chains, awaited operations, automatic checks and all framework-managed work. Ordinary models manage no context; helpers, geometry parameters and ordinary `withGlobals` usage stay unchanged.
- Preserve sibling isolation and worker parallelism. Use parent-bound scopes for advanced asynchronous nesting. Detached, unawaited user callbacks outliving evaluation are unsupported; this does not exempt deferred geometry or framework work.
- Show findings in viewer and Press status while retaining available geometry.
- **BREAKING** CLI compilation with error diagnostics exits 1 before writing geometry. Warnings alone allow compilation.
- Audit console reporting and migrate examples, demos and their tests.

## Capabilities

### New Capabilities

- `model-diagnostics` — Model evaluation messages, automatic reporting policies and how consumers present and enforce them.

### Modified Capabilities

None. Existing report contracts and solver outcomes remain intact.

## Impact

Touches sculpt globals and typings, core report producers, CLI compilation, worker transport, viewer and Press runners, documentation and tests. Existing models that deliberately probe failures can opt out per call. No geometry algorithm changes.
