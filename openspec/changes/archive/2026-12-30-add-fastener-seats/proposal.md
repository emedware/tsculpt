# Proposal

## Why

A nominal drill diameter omits tool clearance and insert support.

## What Changes

- The public API will build screw bosses, pilot holes, nut traps, captive fastener pockets and heat-set insert seats from editable hardware dimensions. Check remaining wall thickness and tool access.
- When the driver intersects a neighboring wall, the operation will identify the blocked tool path and seat.

## Capabilities

### New Capabilities

- `fastener-seats` — Fasteners.

### Modified Capabilities

None.

## Impact

Affects the optional manufacturing library and viewer diagnostics. Builds on add-assembly-checks and add-hole-features. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
