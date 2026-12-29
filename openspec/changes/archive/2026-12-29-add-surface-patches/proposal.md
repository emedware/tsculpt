# Proposal

## Why

Planar caps cannot span noncoplanar boundaries with controlled tangents.

## What Changes

- The public API will build ruled surfaces, boundary patches and smooth transitions between arbitrary contours, with optional tangent continuity to adjacent surfaces and shared edge samples.
- When two curves disagree at a common corner beyond tolerance, the operation will report the corner and gap without stretching either boundary.

## Capabilities

### New Capabilities

- `surface-patches` — Generic surface patches.

### Modified Capabilities

None.

## Impact

Affects src/core public and computed geometry APIs. Builds on add-surface-sewing. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
