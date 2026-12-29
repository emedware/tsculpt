# Proposal

## Why

The path helper alone cannot constrain a changing profile against a rail.

## What Changes

- The public API will vary sections along a path with guide rails, controlled twist, stable orientation through inflections and seam closure on loops.
- When the guide crosses the path at a constrained station, the operation will identify the singular station and request a replacement direction.

## Capabilities

### New Capabilities

- `guided-sweep` — Advanced sweep.

### Modified Capabilities

None.

## Impact

Affects src/core public and computed geometry APIs. Builds on add-local-coordinate-frames. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
