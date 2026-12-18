# Proposal

## Why

WASM initialization failures are rethrown despite a message promising JSCAD fallback.

## What Changes

- Select JSCAD when WASM initialization or loading fails, through explicit backend dispatch. Cache successful initialization and issue an actionable warning once. Do not mask geometry computation errors as initialization failures. Depend on shared registration policy.
- Add focused regression coverage and document observable behavior.

## Capabilities

### New Capabilities

- `algorithm-fallback` covers the behavior described by this change.

### Modified Capabilities

None.

## Impact

Affected areas include src/algorithms/ts-csg.ts and src/core/ts/di.ts. Dependencies and coordination include unify-algorithm-registration. Keep unrelated model and geometry changes outside scope.
