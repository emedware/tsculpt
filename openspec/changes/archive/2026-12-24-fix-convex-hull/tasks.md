# Tasks

## 1. Complete Rust hull

- [x] 1.1 Replace the permissive cube regression with containment, volume, winding, triangle-area, and edge-incidence assertions. Verify it rejects the current tetrahedron implementation with npm run test:csg:rust.
- [x] 1.2 Implement normalized f64 predicates, deterministic deduplication, seed selection, visible-face and horizon expansion, and compact outward output. Document the relative tolerance and verify cube, asymmetric solid, and both tetrahedron orientations pass native tests.
- [x] 1.3 Add duplicate, interior, permuted, translated, scaled, empty, coincident, collinear, coplanar, and near-coplanar fixtures. Verify the complete native suite passes and lower-dimensional cases emit no faces.
- [x] 1.4 Update csg_hull to avoid fixed-epsilon preprocessing of hull points while preserving its ABI. Correct its outdated algorithm comment and verify boundary tests retain small-scale extreme vertices and accept an empty face array.

## 2. Multi-mesh adapter

- [x] 2.1 Replace booleanReduce in hull3 with direct transformed-vertex collection and one csg_hull call. Add adapter tests confirming the union function is never called and all input vertices reach WASM for single, disjoint, overlapping, and contained meshes.
- [x] 2.2 Document hull behavior and lower-dimensional outputs in the existing geometry documentation or a focused hull page. Verify examples use the unchanged public API and targeted TypeScript tests pass.

## 3. WASM integration

- [x] 3.1 Regenerate the CSG WASM package with npm run build:wasm:csg and add a real backend integration regression for a cube and transformed cylinders. Verify containment, closed topology, and positive volume from actual WASM output, comparing bounds and volume with JSCAD on selected fixtures.
- [x] 3.2 Run npm run test:csg:rust and npm test, then confirm a local browser hull example uses the regenerated CSG backend and encloses its source meshes without worker errors. Record representative cylinder input size and runtime to catch pathological behavior.
