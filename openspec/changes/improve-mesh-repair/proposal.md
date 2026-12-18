# Proposal

## Why

Centroid fans can cross concave hole boundaries and global volume flipping does not repair individual reversed faces.

## What Changes

- Orient connected triangles consistently through adjacency and triangulate simple planar hole loops after projection using the existing triangulator. Validate cap area and winding. Skip ambiguous, intersecting, or nonplanar boundaries with diagnostics instead of inventing a cap. Preserve source meshes.
- Add focused regression coverage and document observable behavior.

## Capabilities

### New Capabilities

- `mesh-repair` covers the behavior described by this change.

### Modified Capabilities

None.

## Impact

Affected areas include src/core/geometry-utils.ts and geometry tests. Dependencies and coordination include fix-mesh-validation. Keep unrelated model and geometry changes outside scope.
