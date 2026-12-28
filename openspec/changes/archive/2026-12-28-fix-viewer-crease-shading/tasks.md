# Tasks

## 1. Preview normals

- [x] 1.1 Reproduce the 48-segment stud regression in a viewer unit test. Assert axial normals at every cap corner and continuous radial normals around the wall.
- [x] 1.2 Implement indexed crease splitting and angle-weighted normals in src/client/lib. Test below, at and above 30°, disconnected surfaces, degenerate triangles, index widening and unchanged input arrays.
- [x] 1.3 Integrate preparation into Viewer.vue on source replacement and verify reuse, lazy overlays and disposal.

## 2. Verification

- [x] 2.1 Run the unit tests and e2e/preview-pipeline.spec.ts with coverage for mode switches, stable statistics and unchanged exported triangles.
- [x] 2.2 Inspect the joined stud in both shaded modes and compare dense mesh preparation time and memory with the current viewer. Record results.
  - Recorded 2026-12-28 (see design.md "Measurements"): dense indexed sphere (131,841 verts / 262,144 faces, Node median of 5): preparation 329 ms vs 8 ms for the old unweighted-normal loop; transient heap ~145–167 MB during preparation (dominated by the shared-edge map; typed scratch ≈ 12 MB); persistent extras ≈ 1.5 MB normals (+ 3 MB private index copy only when splits occur). Earlier stud spot-check: ~205–221 ms vs ~13 ms.
  - Round-1 review fixes additionally verified: real-sliver angle-weighting test, Uint16→Uint32 widening from exactly 65,536 source vertices, transitive-bridged crease regression, e2e STL export before/after mode cycling (count + vertices identical), and bounding-box-based camera framing.
  - Round-2 review fix: camera framing sphere is now `computeBoundingSphere()` (bounding-box center + maximum distance from that center over positions) instead of the box half-diagonal, which inflated the radius up to √3 on rounded/symmetric meshes; the box-center choice (stable under crease-split duplication) is retained at both geometry creation and `resetCamera`. No automated camera-framing assertion was added: there is no component/e2e harness exposing the viewer's camera state (`getCameraState` is only reachable via the internal component ref, and the e2e debug dataset carries counts only).

## 3. Documentation

- [x] 3.1 Explain the cutoff and coarse curves in press/docs/mesh-preview.md and its zh-Hans counterpart. Verify both against the viewer and run npm --prefix press run check:docs. The existing mapping covers both pages and no new demo is needed.
- [x] 3.2 Review skills/ against the result. No guide change is expected because modeling APIs, commands and user workflows stay unchanged.
