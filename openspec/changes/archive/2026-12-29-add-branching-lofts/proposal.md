# Proposal

## Why

One-to-one ring correspondence leaves branched ducts to hand triangulation.

## What Changes

- The public API will specify splits, merges and hole starts or ends explicitly, including branching ducts.
- When a branch has no assigned parent, the operation will report the event and unmatched loop before meshing.

## Capabilities

### New Capabilities

- `branching-lofts` — Loft with topology changes.

### Modified Capabilities

None.

## Impact

Affects src/core public and computed geometry APIs. Builds on extend-solid-loft-correspondence and add-surface-patches. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
