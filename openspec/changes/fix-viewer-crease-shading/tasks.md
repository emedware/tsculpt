# Tasks

## 1. Preview normals

- [x] 1.1 Reproduce the 48-segment stud regression in a viewer unit test. Assert axial normals at every cap corner and continuous radial normals around the wall.
- [x] 1.2 Implement indexed crease splitting and angle-weighted normals in src/client/lib. Test below, at and above 30°, disconnected surfaces, degenerate triangles, index widening and unchanged input arrays.
- [x] 1.3 Integrate preparation into Viewer.vue on source replacement and verify reuse, lazy overlays and disposal.

## 2. Verification

- [x] 2.1 Run the unit tests and e2e/preview-pipeline.spec.ts with coverage for mode switches, stable statistics and unchanged exported triangles.
- [x] 2.2 Inspect the joined stud in both shaded modes and compare dense mesh preparation time and memory with the current viewer. Record results.

## 3. Documentation

- [x] 3.1 Explain the cutoff and coarse curves in press/docs/mesh-preview.md and its zh-Hans counterpart. Verify both against the viewer and run npm --prefix press run check:docs. The existing mapping covers both pages and no new demo is needed.
- [x] 3.2 Review skills/ against the result. No guide change is expected because modeling APIs, commands and user workflows stay unchanged.
