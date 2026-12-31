# Tasks

## 1. Identity and construction

- [ ] 1.1 Add immutable region, boundary and surface lookups to evaluated contour and mesh APIs. Test empty inputs, raw defaults, duplicate labels and out-of-range references.
- [ ] 1.2 Implement uniform and indexed membership with explicit result finalization. Test welded, filtered, reordered and typed faces plus a missing-assignment error.
- [ ] 1.3 Carry handles through computed evaluation and caches. Test repeated reads and independent equal geometries against persistent selection regressions.
- [ ] 1.4 Document identity lifetime and lookup in Press geometry-model and the modeling skill. Run the example and verify the capability mapping with the docs checker.

## 2. Primitives and profiles

- [ ] 2.1 Label 2D primitives and sampled paths including closing segments. Test rectangles, circles, compound rings and changed grain.
- [ ] 2.2 Label 3D primitive emission. Assert side and cap membership by position on cylinders and group counts on boxes, spheres, cones and tori.
- [ ] 2.3 Preserve boundaries through 2D transforms, offsets, patterns, smoothing, simplification and corner edits. Test reversed rings and generated joins.
- [ ] 2.4 Map clipped spans and triangulated interiors through 2D backends. Test collinear breaks, holes, fused regions and split descendants.
- [ ] 2.5 Label extrusion samples and caps across backend paths. Assert seven surfaces on the perforated plate and check targeted extrusion with holes.
- [ ] 2.6 Propagate profile groups through revolution, sweep and loft. Verify partial revolution caps, closed sweeps and branching joins.
- [ ] 2.7 Update primitives and profiles skill examples and Press geometry examples. Execute examples and check documented groups against fixtures.

## 3. Shared mesh operations

- [ ] 3.1 Preserve IDs through map, mirror, deformation, smoothing, projection, draft, merge and patterns. Test reordered corners and independent source handles.
- [ ] 3.2 Track subdivision parents and guard decimation seams. Test child identities, boundary preservation and reported target shortfall.
- [ ] 3.3 Carry assignments through repair, sewing and local edits. Test removed faces, filled holes and untouched neighbors.
- [ ] 3.4 Label plane cuts, section boundaries, hulls, shell and thickening. Test cap, inner wall, rim and generated facet roles.
- [ ] 3.5 Label fillets, chamfers, patches and feature generators. Test distinct generated strips and surviving adjacent groups. Document generated roles in Press and verify examples.

## 4. Boolean backends

- [ ] 4.1 Propagate operand face keys through Rust splitting, reversal, coplanar handling and triangulation. Add Rust tests for coincident precedence and disconnected fragments.
- [ ] 4.2 Extend packed reduction and rebuild WASM with its adapter. Update packed boolean integration tests for aligned outputs, single dispatch and buffer release.
- [ ] 4.3 Preserve assignments through cleanup, optimized subtraction and fallback paths. Run real backend tube, box cut and multi-operand union and intersection fixtures with topology assertions.
- [ ] 4.4 Update CSG skill and Press boolean guidance. Run the through-hole example and verify all four surviving identities.

## 5. Inspection

- [ ] 5.1 Transfer membership through preview workers and caches. Test superseded results, reused buffers and unchanged statistics.
- [ ] 5.2 Add surface coloring in Viewer.vue. Browser-test shared edges, disconnected fragments, toggling, regular shading and unchanged STL output.
- [ ] 5.3 Update Press mesh-preview and a tube demo. Verify the demo renders and shows the bore separately from caps.

## 6. Integration

- [ ] 6.1 Check public contour and mesh operations against an attribution fixture matrix. Close uncovered paths and verify both membership and geometric invariants for every family.
- [ ] 6.2 Compare dense and uniform memory and transfer costs with existing geometry benchmarks and record results.
- [ ] 6.3 Run targeted tests for each changed area and `npm run test:smoke` locally during implementation and review fixes. Resolve regressions and repeat affected checks.
- [ ] 6.4 Run `npm --prefix press run check:docs` and verify capability links and examples across updated guides.

## 7. Extension boundary
- [ ] 7.1 Test external Map lookup after splitting, independent rebuilds and receiver-local slot binding with duplicate names. Assert no optional channel buffers in identity-only allocations or transfers.
- [ ] 7.2 Document split, reversal and merge decisions before ancestry is discarded. Check the operation matrix against a future seam inside one surface without implementing attribute storage.
