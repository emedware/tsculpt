# Proposal

## Why

CAD models are frequently symmetric, but tsculpt has no mirror operation: users must build both halves by hand or apply a raw reflection matrix, which leaves face winding inverted on a mesh. Quick-win order 1 of 10 in the openspec/missing.md sequence.

## What Changes

- Add mesh mirroring across an arbitrary plane: `AMesh.mirror(normal, origin?)` plus `mirrorX()`, `mirrorY()`, `mirrorZ()` convenience methods.
- Restore face winding after reflection so mirrored closed solids remain outward-facing and printable.
- Add contour mirroring across an arbitrary line: `AContour.mirror(axis, origin?)`, restoring the polygon/hole winding convention.
- Expose the new methods on the computed mesh and contour facades.
- Reject degenerate mirror inputs (zero-length normal or axis, non-finite components) with descriptive errors.

## Capabilities

### New Capabilities

- `mirror`: reflect 3D meshes across a plane and 2D contours across a line while keeping the result valid for downstream modeling.

### Modified Capabilities

None.

## Impact

Affected code: `src/core/types/mesh.ts`, `src/core/types/contour.ts`, computed-method registration in the same files, and their unit tests. No new dependencies; no change to existing transform semantics.
