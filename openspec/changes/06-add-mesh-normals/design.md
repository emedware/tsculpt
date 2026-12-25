# Design

## Context

`AMesh` exposes `faces` (index triples) and `vectors` (`Vector3[]`); `geometry-utils.ts` already has `analyzeGeometry`, `repairMesh` and triangle-area helpers that tolerate invalid indices/non-finite data. `markComputedMethod` supports `{ returns: 'value' }`, used by `bbox` and `analyze`. `GeometryStats.hasNormals` is hardcoded false.

## Goals / Non-Goals

**Goals:**
- Pure, allocation-reasonable normal computation tolerant of invalid data.
- Stable ordering aligned with faces/vectors.
- Computed-facade exposure.

**Non-Goals:**
- No crease/smoothing-angle vertex normal splitting.
- No storage of normals on the mesh or changes to `analyze().hasNormals`.
- No export changes.

## Decisions

- **Pure functions** in `geometry-utils.ts`: `faceNormals(mesh)` and `vertexNormals(mesh)` (exported, directly testable); `AMesh` methods delegate.
- **Face normal**: `normalize(cross(v1 − v0, v2 − v0))`; zero when the cross product has zero length, when indices are invalid or when coordinates are non-finite.
- **Vertex normal**: accumulate the un-normalized cross product (magnitude = 2×area) per face onto each of its three vertices, then normalize each accumulated vector; zero-length accumulations return the zero vector. This gives area weighting without an extra area division.
- **Computed registration**: `markComputedMethod(AMesh.prototype, 'faceNormals', { returns: 'value' })` and the same for `vertexNormals`.
- **Return type**: `Vector3[]` (same type as `vectors`), enabling direct indexing and `.x/.y/.z`.

## Risks / Trade-offs

- Vertex normals average across sharp edges, so hard edges are not preserved. Mitigation: documented; crease splitting is a separate capability.
- Orientation errors in the mesh flip normal signs; computation does not attempt repair. Mitigation: callers can run `repair()` first; tests cover reversed winding.
- Large meshes allocate arrays per call; acceptable for on-demand use.
