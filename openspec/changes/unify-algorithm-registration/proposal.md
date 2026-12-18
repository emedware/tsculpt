# Proposal

## Why

Worker registration lists JSCAD before ts-csg while Vite lists ts-csg first, and registration chooses the first service.

## What Changes

- Extract one explicit runtime backend order with WASM preferred and JSCAD available as fallback. Have browser and CLI consume this policy. Keep fake test services isolated to computation unit tests. Verify duplicate initialization is idempotent without swallowing unrelated DI failures.
- Add focused regression coverage and document observable behavior.

## Capabilities

### New Capabilities

- `algorithm-selection` covers the behavior described by this change.

### Modified Capabilities

None.

## Impact

Affected areas include src/worker/vite.worker.ts, src/vite/di.ts, vite.config.ts and src/core/ts/di.ts. Dependencies and coordination include none. Keep unrelated model and geometry changes outside scope.
