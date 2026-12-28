# Proposal

## Why

Boolean results can contain split edges, non-manifold seams and zero-area triangles that survive into the viewer and exports: the 48-segment 4×2 brick reports 1,739 boundary edges, 850 non-manifold edges and 2 degenerate triangles and is classified not printable. Models should be printable out of the box without manual inspection and repair.

## What Changes

- Boolean results over closed solids will be closed, manifold and consistently oriented by default, with shared vertices matching at exact coordinates after STL export.
- Add a post-boolean seam and cleanup pass (weld coincident vertices, eliminate T-junctions/split edges, merge coplanar fragments and retriangulate, drop degenerate faces) and validate closure before returning; report an explicit diagnostic when a result cannot be closed instead of silently returning a dirty mesh.
- Extend regression coverage with the 48-segment brick, plate and body-plus-studs workloads, checking both `analyze()` printability and exact-coordinate STL edge incidence alongside the existing through-hole and four-cylinder fixtures.
- Update the validation and CSG skill guidance and Press boolean documentation for the new default output guarantees.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `solid-booleans`: Boolean results must be printable out of the box — closed, manifold, consistently oriented, degenerate-free, and edge-consistent at exact coordinates after STL export.

## Impact

Affects the ts-csg adapter and post-boolean cleanup (`src/algorithms/ts-csg.ts`, coplanar merge/repair helpers), CLI and viewer boolean output, benchmarks and validation docs. Builds on the existing degenerate-face cleanup and closure regressions; geometry, volume and deterministic behavior must be preserved.
