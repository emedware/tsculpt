# Proposal

## Why

The initial convex trihedral algorithm excludes ordinary rims, recesses and junctions.

## What Changes

- After add-solid-fillet-chamfer archives, replace global qualification. Extend both methods with selection by position, angle, connected chain or loop and explicit edge sets. Support all feature edges by default.
- Require a direct mesh path and benchmark it against hand-built geometry for a flanged pipe with a recessed boss.

## Capabilities

### New Capabilities



### Modified Capabilities

- `solid-fillet-chamfer` — Round or bevel selected edges on general solids.

## Impact

Core geometry, computed facade, public exports, examples and geometry benchmarks. Keep tessellated inputs and existing call forms. No new runtime dependency expected.
