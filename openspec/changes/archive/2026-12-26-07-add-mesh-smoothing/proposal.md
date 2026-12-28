# Proposal

## Why

Generated and imported meshes are often faceted or noisy; Laplacian smoothing is a standard post-processing step that no current operation provides. `openspec/missing.md` lists mesh smoothing as a medium-priority gap. Quick-win order 7 of 10.

## What Changes

- Add `AMesh.smooth(options?)` implementing Laplacian vertex smoothing: each iteration moves each vertex toward the average of its edge-connected neighbours by `factor`.
- Support boundary handling: boundary vertices fixed by default, or smoothed with `boundary: 'smooth'`.
- Preserve face topology and never mutate the input mesh.
- Validate `factor` (finite, 0–1) and `iterations` (non-negative integer).
- Expose `smooth` on the computed mesh facade.

## Capabilities

### New Capabilities

- `mesh-smoothing`: Laplacian mesh smoothing with configurable boundary handling.

### Modified Capabilities

None.

## Impact

Affected code: `src/core/geometry-utils.ts`, `src/core/types/mesh.ts`, tests. No dependencies. Taubin (volume-preserving) smoothing is explicitly out of scope.
