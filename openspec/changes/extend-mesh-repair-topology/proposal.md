# Proposal

## Why

Repair currently skips non-planar loops and reports non-manifold edges. Add explicit repair options for unambiguous cases while preserving current default behavior.

## What Changes

- Repair supported non-planar holes and non-manifold seams.
- Extend reports and document opt-in examples; run existing repair tests for default compatibility.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- mesh-repair gains requirements for opt-in repair of additional boundary topology.

## Impact

Add opt-in policies to the existing repair report and pipeline.
