# Proposal

## Why

The library has smoothing and primitive-specific subdivisions, but lacks general subdivision and decimation for authored meshes.

## What Changes

- Refine and simplify authored triangle meshes.
- Expose computed operations and document sizing, stopping conditions, and examples.

## Capabilities

### New Capabilities

- mesh-subdivision provides triangle mesh subdivision.
- mesh-decimation provides topology-preserving triangle reduction.

### Modified Capabilities

None.

## Impact

Use indexed adjacency and begin with Loop subdivision on triangle meshes and topology-checked edge collapse for decimation.
