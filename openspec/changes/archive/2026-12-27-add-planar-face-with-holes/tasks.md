# Tasks

## 1. Geometry and validation

- [x] 1.1 Add planarFace({outer,holes,normal}) returning an open Mesh patch with reusable boundary vertices. Depends on add-local-coordinate-frames. Add type tests for concrete and computed callers.
- [x] 1.2 Implement the geometry kernel in src/core. Derive the plane from the outer area vector, orient by optional parallel normal and project through a frame. Validate simplicity, coplanarity and strict containment using scale-aware tolerances. Normalize hole winding, triangulate via Contour.triangulate and map indices back to original positions. Restore skipped collinear boundary splits. Reject touching or nested holes and degenerate loops with loop indices.
- [x] 1.3 Add unit regressions for every invalid-input scenario and verify failures leave source buffers unchanged.
- [x] 1.4 Verify that when a tilted concave plate has two disjoint cutouts with mixed winding, area equals outer minus cutouts, normals agree and every input boundary segment occurs once.
- [x] 1.5 Verify that when a patch with a subdivided straight edge joins matching walls and a bottom, the assembled solid has zero unmatched edges without welding or Boolean cuts.

## 2. Public use and performance

- [x] 2.1 Export through src/core/index.ts and wire the computed facade. Change a parameter twice and check equality with eager evaluation and cache invalidation.
- [x] 2.2 Publish a runnable example for a perforated electronics panel in press/docs/geometry-model.md. Exercise perforated socket facets in a coat-rack integration fixture without manual triangle loops.
- [x] 2.3 Extend npm run benchmark with paired direct and public versions at equal sampling. Check dimensions, area or volume, winding, boundary and non-manifold counts before timing. Record triangle counts and Boolean calls.
- [x] 2.4 Compare cold builds and warmed parameter edits against the direct fixture under the parity protocol in press/docs/benchmarks.md (Parity protocol). Profile and resolve regressions before acceptance. Run npm test, npm run check:type and npm run test:integration.
