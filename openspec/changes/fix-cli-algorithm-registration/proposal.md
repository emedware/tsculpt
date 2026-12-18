# Proposal

## Why

CLI boolean compilation fails with No registration done/pending.

## What Changes

- Initialize the packaged CLI geometry services once before evaluating sculpt exports, using a shared initializer after unify-algorithm-registration. Keep primitive compilation working and avoid duplicate-registration failures.
- Add focused regression coverage and document observable behavior.

## Capabilities

### New Capabilities

- `cli-geometry-compilation` covers the behavior described by this change.

### Modified Capabilities

None.

## Impact

Affected areas include src/cli/compiler.ts and src/core/ts/di.ts. Dependencies and coordination include unify-algorithm-registration. Keep unrelated model and geometry changes outside scope.
