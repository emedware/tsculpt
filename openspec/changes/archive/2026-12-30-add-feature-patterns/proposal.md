# Proposal

## Why

Copying completed solids cannot replay a cut on changing host faces.

## What Changes

- The public API will extend linear, grid and circular arrays to repeat operations along curves, across faces and at arbitrary frames with orientation and exclusions.
- When a site leaves the host surface, the operation will report that site without committing a partial pattern.

## Capabilities

### New Capabilities

- `feature-patterns` — Generic feature patterns.

### Modified Capabilities

None.

## Impact

Affects src/core public and computed geometry APIs. Builds on add-persistent-selection and add-local-coordinate-frames. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
