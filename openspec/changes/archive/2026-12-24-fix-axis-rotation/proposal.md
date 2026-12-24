# Proposal

## Why

Axis-aligned rotation shortcuts discard the sign of negative axes.

## What Changes

- Multiply shortcut angles by the normalized axis sign. Retain rotation-vector magnitude semantics when angle is omitted. Define zero-vector rotation as identity and test it explicitly.
- Add focused regression coverage and document observable behavior.

## Capabilities

### New Capabilities

- `axis-rotation` covers the behavior described by this change.

### Modified Capabilities

None.

## Impact

Affected areas include src/core/types/mesh.ts and its tests. Dependencies and coordination include none. Keep unrelated model and geometry changes outside scope.
