# Proposal

## Why

Scaling a whole housing moves its mating plane.

## What Changes

- The public API will for molds, housings and mechanical parts, tilt selected walls about a neutral plane along a pull direction while preserving mating dimensions.
- When the displacement collapses a wall, the operation will identify the face and return no modified mesh.

## Capabilities

### New Capabilities

- `wall-draft` — Draft and taper.

### Modified Capabilities

None.

## Impact

Affects src/core public and computed geometry APIs. Builds on add-persistent-selection. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
