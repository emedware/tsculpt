# Proposal

## Why

Meshes store only vertices and triangle indices; there is no way to query face or vertex normals, which shading, export, smoothing and analysis all need. `openspec/missing.md` lists normal computation as a medium-priority gap and `GeometryStats.hasNormals` is hardcoded false. Quick-win order 6 of 10.

## What Changes

- Add `AMesh.faceNormals()` returning one unit normal per face from winding (right-hand rule).
- Add `AMesh.vertexNormals()` returning one area-weighted unit normal per vertex.
- Degenerate faces, invalid indices and non-finite coordinates yield zero vectors instead of NaN or throwing.
- Expose both methods on the computed mesh facade as value-returning computations.
- Keep `analyze().hasNormals` semantics unchanged (normals are computed on demand, not stored).

## Capabilities

### New Capabilities

- `mesh-normals`: on-demand per-face and per-vertex normal computation for meshes.

### Modified Capabilities

None.

## Impact

Affected code: `src/core/geometry-utils.ts` (pure functions), `src/core/types/mesh.ts` (methods + computed registration), tests. No dependencies.
