# Tasks

## 1. Inward offset and cavity construction

- [x] 1.1 Implement inward offset of a mesh (plane offset plus vertex miter/fallback) in a new shell helper module; verify tests on a 20×10×6 box assert inner bounds 18×8×4 and perpendicular wall thickness 1 on every face, including corners.
- [x] 1.2 Build the hollow result by appending the reversed offset faces to the outer faces using `Mesh.preservingTopology`; verify tests assert volume 624 for the box, a printable hollow cylinder, and that the source mesh is unchanged.
- [x] 1.3 Add post-offset validation (positive-area and non-reversed normals, combined mesh watertight/manifold/positive volume); verify tests reject a 2×2×2 box with thickness 2 while accepting thickness 0.5 with volume approximately 7.

## 2. Method, errors and computed access

- [x] 2.1 Add `AMesh.shell(thickness)` delegating to the helper and register it with `markComputedMethod`; verify a computed facade test resolves `box(...).shell(0.1)` to a hollow mesh.
- [x] 2.2 Validate inputs: non-positive/non-finite thickness, open or non-manifold input; verify each rejection has a test asserting the descriptive error and that no geometry is returned.
- [x] 2.3 Export the helper from the core barrel for programmatic use; verify the export is covered by a test.

## 3. Documentation and integration checks

- [x] 3.1 Update `openspec/missing.md` (replace the Shell / Hollow entry with the implemented behavior and limits) and `press/docs/geometry-model.md` (list `shell` among mesh operations and note facet-wise curved walls); verify the documented example matches a test.
- [x] 3.2 Run `npm test`, `npm run check:type` and `npm run test:integration`; verify all pass.

## Workflow follow-up

- Archive the change after review and verification pass.
