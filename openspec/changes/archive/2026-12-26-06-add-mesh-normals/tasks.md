# Tasks

## 1. Face normals

- [x] 1.1 Add `faceNormals` pure function and `AMesh.faceNormals()`; verify unit tests cover cube axis normals, reversed winding sign flip and zero vectors for degenerate/invalid faces.
- [x] 1.2 Verify normals are finite and aligned with face order.

## 2. Vertex normals

- [x] 2.1 Add `vertexNormals` pure function and `AMesh.vertexNormals()` with area-weighted accumulation; verify tests cover cube corner diagonals, flat-plane normals and isolated vertices.
- [x] 2.2 Verify invalid indices and non-finite coordinates do not produce NaN.

## 3. Computed facade and integration

- [x] 3.1 Register both methods with `markComputedMethod(..., { returns: 'value' })` and verify computed facade tests resolve normal arrays.
- [x] 3.2 Update `openspec/missing.md` (mark normal computation as done) and run `npm test` and `npm run check:type`.
