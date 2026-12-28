# Tasks

## 1. Mesh mirroring

- [x] 1.1 Add `mirror(normal, origin?)`, `mirrorX()`, `mirrorY()` and `mirrorZ()` to `AMesh`, reflecting vertices and reversing face winding; verify unit tests cover cube volume/area preservation, positive signed volume, double-mirror identity, offset planes and zero/non-finite normals throwing.
- [x] 1.2 Register the new methods with `markComputedMethod` and verify the computed `Mesh` facade test resolves a mirrored mesh.

## 2. Contour mirroring

- [x] 2.1 Add `AContour.mirror(axis, origin?)` restoring outer/hole winding and copying source arrays; verify tests cover a mirrored square, a shape with a hole (containment and triangulation), source immutability and zero/non-finite axes throwing.
- [x] 2.2 Register `AContour.mirror` with `markComputedMethod` and verify the computed `Contour` facade test resolves a mirrored contour.

## 3. Integration

- [x] 3.1 Update the Mirror entry in `openspec/missing.md` and run `npm test` and `npm run check:type` to verify the suite and types pass.
