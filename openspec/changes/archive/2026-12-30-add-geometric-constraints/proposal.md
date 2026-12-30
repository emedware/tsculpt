# Proposal

## Why

Independent dimension edits can break relationships between features.

## What Changes

- The public API will maintain dimensional relationships, alignment, concentricity, tangency and perpendicularity through edits. Report conflicting and underconstrained relationships.
- When two dimensions force incompatible lengths, the operation will report the conflicting constraints and keep the last valid solution.

## Capabilities

### New Capabilities

- `geometric-constraints` — Geometric constraints.

### Modified Capabilities

None.

## Impact

Affects src/core public and computed geometry APIs. Builds on add-persistent-selection and add-parameter-buckets. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
