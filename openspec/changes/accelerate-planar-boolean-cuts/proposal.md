# Proposal

## Why

A single plane can truncate a solid without a full solid Boolean. The original hub cut took roughly 298 ms in warmed Node geometry evaluation.

## What Changes

- Expose a capped plane cut and accelerate proven single-face box subtractions.
- Preserve general subtraction for ambiguous cases and benchmark both paths.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `solid-booleans` — Closed mesh clipping and equivalent box cuts.

## Impact

Mesh API, computed facade, ts-csg adapter, geometry tests and docs.
