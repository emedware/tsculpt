# Proposal

## Why

Existing B-spline contours lack rational weights and two-dimensional control nets.

## What Changes

- The public API will sample weighted spline curves and freeform surface patches into contours and meshes for industrial and organic forms.
- When knot order decreases or weight dimensions differ, the operation will reject the offending axis or weight index.

## Capabilities

### New Capabilities

- `nurbs-surfaces` — NURBS and freeform surfaces.

### Modified Capabilities

None.

## Impact

Affects src/core public and computed geometry APIs. Builds on add-surface-patches. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
