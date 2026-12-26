# Tasks

## 1. Facet analysis and qualification

- [ ] 1.1 Implement coplanar facet grouping and adjacency (edge→facets, vertex→facets, dihedral convexity) in a new module; verify unit tests cover a cube (6 facets, 12 edges, 3 facets per vertex), a prism and an L-shaped extrusion (one concave edge).
- [ ] 1.2 Implement qualification errors naming the unmet condition for curved meshes (cylinder/sphere), concave edges, open/non-manifold input and vertices with other than three facets; verify each case has a test asserting the error.

## 2. Solid chamfer

- [ ] 2.1 Implement in-plane facet inset with mitered corners, edge bands and corner triangles; verify a 10-cube chamfered by 1 yields 24 vertices, 44 triangles, smaller volume, unchanged outer bounds and `printable`.
- [ ] 2.2 Add uniform clamping to half the shortest edge, zero-distance unchanged copy, and negative/non-finite size errors; verify tests for clamping (short edge 4, distance 5 → 2), `chamfer(0)` equality with source and `chamfer(-1)` throwing.
- [ ] 2.3 Post-validate results with `analyzeGeometry` and throw on failure; verify the validation path is covered.

## 3. Solid fillet

- [ ] 3.1 Implement tangent arc strips per edge with `segments` bands and shared boundary vertices; verify a 10-cube filleted with radius 1 and `segments: 4` is `printable` with volume between `chamfer(1)` and the source.
- [ ] 3.2 Implement the spherical corner patch sharing its boundary with the three incident strips; verify the result is watertight and manifold with every edge shared by two faces.
- [ ] 3.3 Add default grain-derived segment count, uniform radius clamping, zero-radius unchanged copy and invalid `segments`/radius errors; verify tests for grain-controlled refinement, zero radius, `fillet(1, 0)` and `fillet(1, 1.5)`.

## 4. Public API, documentation and integration

- [ ] 4.1 Add `AMesh.chamfer` and `AMesh.fillet`, register them with `markComputedMethod`, and export helpers from the core barrel; verify computed facade tests resolve `box({}).chamfer(0.1)` and `box({}).fillet(0.1, 2)`.
- [ ] 4.2 Update `docs/missing.md` (replace the Tier 1 3D fillet/chamfer entry with the delivered behavior and qualification limits) and `docs/geometry-model.md` (list both operations and their domain); verify the documented example matches a test.
- [ ] 4.3 Run `npm test`, `npm run check:type` and `npm run test:integration`; verify all pass.

## Workflow follow-up

- Archive the change after review and verification pass.
