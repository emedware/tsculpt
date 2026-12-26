# Proposal

## Why

The four-cylinder cut leaves open edges and varies with component order. The hub-and-box intersection also leaves open edges.

## What Changes

- Close disconnected cuts and nonconvex intersections.
- Verify CLI closure, volume and the existing Boolean suites; record face-count and time comparisons.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- solid-booleans gains requirements for deterministic closed subtraction with disconnected cutters.
- solid-intersection gains requirements for closed planar intersection of a socketed solid.

## Impact

Run after fix-solid-cut-closure and reuse its seam fix wherever it resolves these fixtures.
