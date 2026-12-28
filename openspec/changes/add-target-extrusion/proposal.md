# Proposal

## Why

Fixed extrusion lengths become stale as nearby targets move.

## What Changes

- The public API will stop at a selected face or first intersection, with signed offset and diagnostics for missed or ambiguous targets.
- When a ray misses or multiple distinct surfaces tie, the operation will report the affected region and competing targets.

## Capabilities

### New Capabilities

- `target-extrusion` — Extrude to face / until intersection.

### Modified Capabilities

None.

## Impact

Affects src/core public and computed geometry APIs. Builds on add-persistent-selection. See [modeling and workflow backlog](../../../openspec/missing.md) for examples.
