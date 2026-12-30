# Proposal

## Why

Moving bodies may fuse in the first layers or trap supports.

## What Changes

- The public API will preserve separate moving bodies in hinges, sliders and captive joints. Check gaps through travel and flag inaccessible supports or fused first layers.
- When a support cannot leave the joint, the operation will flag its location and the blocked removal path.

## Capabilities

### New Capabilities

- `captive-mechanisms` — Print-in-place mechanisms.

### Modified Capabilities

None.

## Impact

Affects the optional manufacturing library and viewer diagnostics. Builds on add-assembly-checks and add-print-joints. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
