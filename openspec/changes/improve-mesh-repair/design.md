# Design

## Context

Centroid fans can cross concave hole boundaries and global volume flipping does not repair individual reversed faces. Relevant implementation resides in src/core/geometry-utils.ts and geometry tests. See proposal.md for scope. Findings come from the preceding source review and targeted reproductions.

## Goals / Non-Goals

Deliver the specified regression behavior and preserve unrelated public API behavior. Avoid broader algorithm or UI redesign.

## Decisions

Orient connected triangles consistently through adjacency and triangulate simple planar hole loops after projection using the existing triangulator. Validate cap area and winding. Skip ambiguous, intersecting, or nonplanar boundaries with diagnostics instead of inventing a cap. Preserve source meshes.

Use the existing project dependencies and focused regression fixtures. A broad rewrite would expand risk without strengthening the stated acceptance criteria.

Coordinate with fix-mesh-validation. For changes touching shared modules, preserve behavior already established by earlier changes and rerun their affected tests.

## Risks / Trade-offs

- Shared implementation changes can affect other consumers. Run the affected native, TypeScript, or browser tests alongside the specific regression.
- Previously accepted faulty behavior can be relied upon accidentally. Document the corrected behavior and any compatibility change in the relevant documentation.

## Migration Plan

Implement the scoped correction and its tests together. Run the existing affected checks and record results. Revert matching implementation and test changes together if rollback is necessary.
