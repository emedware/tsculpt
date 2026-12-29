# Proposal

## Why

Coincident patches with different edge samples can leak or accidentally close a designed gap.

## What Changes

- The public API will join independently generated surfaces into watertight solids without Boolean operations. Reconcile boundary subdivisions within an explicit tolerance and report gaps, overlaps and ambiguous joins. Preserve intentional clearances.
- When three panels claim one seam, the operation will return the competing edge IDs and leave the panels intact.

## Capabilities

### New Capabilities

- `surface-sewing` — Generic surface stitching and sewing.

### Modified Capabilities

None.

## Impact

Affects src/core public and computed geometry APIs. Builds on add-planar-face-with-holes. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
