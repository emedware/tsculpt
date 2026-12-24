# Proposal

## Why

The Rust convex hull stops after choosing an initial tetrahedron, discarding other extreme points and sometimes duplicating a vertex. This makes the WASM hull backend unsuitable for ordinary shapes such as cubes and multi-socket hubs.

## What Changes

- Compute the complete three-dimensional convex hull of all supplied vertices.
- Return outward-facing, closed triangulated surfaces for full-dimensional inputs and no triangles for lower-dimensional inputs.
- Gather vertices directly for multiple meshes without running a boolean union first.
- Replace permissive hull tests with geometric correctness and WASM integration regressions.

## Capabilities

### New Capabilities

- `convex-hull` defines complete, robust 3D hull behavior for single and multiple mesh inputs.

### Modified Capabilities

None.

## Impact

Changes affect crates/ts-csg/src/bsp.rs, its tests, the csg_hull WASM boundary, and src/algorithms/ts-csg.ts. Public hull signatures remain unchanged. The WASM package must be regenerated for browser validation. The rod hub example and unrelated boolean operations are outside scope.
