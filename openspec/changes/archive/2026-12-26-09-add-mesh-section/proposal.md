# Proposal

## Why

Users need cross-sections of 3D solids — for 2D profiles, slicing and analysis — and no mesh–plane intersection exists. `openspec/missing.md` lists Section/Slice as a medium-priority gap. Quick-win order 9 of 10.

## What Changes

- Add `AMesh.section(normal, origin?)` intersecting a mesh with a plane and returning the closed loops as a 2D `Contour` in a deterministic plane frame.
- Map nested loops to holes of the enclosing shape (outer CCW, holes CW) and disjoint loops to separate shapes.
- Ignore coplanar faces; omit open chains from non-watertight meshes without throwing; reject degenerate normals.
- Expose `section` on the computed mesh facade.

## Capabilities

### New Capabilities

- `mesh-section`: planar cross-sections of meshes as 2D contours.

### Modified Capabilities

None.

## Impact

Affected code: new section helper (e.g. `src/core/section.ts` or `src/core/geometry-utils.ts`), `src/core/types/mesh.ts`, tests, docs. No dependencies.
