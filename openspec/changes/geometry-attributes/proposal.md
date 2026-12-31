# Proposal

## Why

Surface identity survives a cut, but cannot describe two UV coordinates at a shared vertex. Optional element data must follow the actual geometry through editing and transfer.

## What Changes

- Attach typed channels to vertices, faces, corners and surfaces on demand.
- Propagate values through edits and backends with explicit policies for generated geometry and seams.
- Expose decorated results to optional consumers without changing ordinary mesh calls.

## Capabilities

### New Capabilities
- `geometry-attributes` covers optional channels, propagation and transfer.

### Modified Capabilities

## Impact

Requires surfaces. Affects indexed meshes, computed facades, packed CSG, workers and caches. Independent of module discovery.
