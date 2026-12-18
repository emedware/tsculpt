# Proposal

## Why

Vitest uses fake boolean services, extrusion tests fall back to JS, and extrusion/math crates have no native tests.

## What Changes

- Add a distinct real-backend integration configuration alongside fast facade tests. Verify backend identity and fail when required WASM is unavailable. Cover booleans, extrusion, transforms, math, and file round trips with analytic fixtures. Add native tests for extrusion and math. Reuse regressions owned by individual fixes rather than duplicating them.
- Add focused regression coverage and document observable behavior.

## Capabilities

### New Capabilities

None. Test infrastructure only, with skip_specs enabled.

### Modified Capabilities

None.

## Impact

Affected areas include vite.config.ts, src/algorithms/op3.tester.ts, crates/ts-extrude, crates/ts-math and e2e. Dependencies and coordination include coordinate with individual fixes. Keep unrelated model and geometry changes outside scope.
