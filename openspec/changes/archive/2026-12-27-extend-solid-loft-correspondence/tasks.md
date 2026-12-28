# Tasks

## 1. Geometry and validation

- [x] 1.1 After add-solid-loft archives, replace its correspondence rules. Add automatic matching, indexed mode, seam anchors and persistent hole identifiers. Preserve loft(a,b). Add type tests for concrete and computed callers.
- [x] 1.2 Implement the geometry kernel in src/core. Use index mode for equal counts by default. Otherwise choose a deterministic nearest seam in section coordinates with index tie breaks, then merge normalized perimeter events in linear time after seam selection. Advance one ring per triangle or both for a quad. Honor explicit paired anchors by splitting into spans. Match holes by ID, reverse inner walls and triangulate perforated caps. Reject missing IDs, topology changes, crossing anchors, invalid frames, duplicate placements, inconsistent winding and intersecting strips.
- [x] 1.3 Add unit regressions for every invalid-input scenario and verify failures leave source buffers unchanged.
- [x] 1.4 Verify that when a square transitions to a shifted 96-point circle through a tilted hexagon, the capped result is printable, keeps every source boundary vertex and repeated evaluations choose identical seams.
- [x] 1.5 Verify that when two bores swap list order while retaining IDs across three sections, each bore connects to its own ID and caps leave both passages open.

## 2. Public use and performance

- [x] 2.1 Export through src/core/index.ts and wire the computed facade. Change a parameter twice and check equality with eager evaluation and cache invalidation.
- [x] 2.2 Publish a runnable example for a two-channel duct reducer in press/docs/geometry-model.md. Exercise pad-to-neck transition in a coat-rack integration fixture without manual triangle loops.
- [x] 2.3 Extend npm run benchmark with paired direct and public versions at equal sampling. Check dimensions, area or volume, winding, boundary and non-manifold counts before timing. Record triangle counts and Boolean calls.
- [x] 2.4 Compare cold builds and warmed parameter edits against the direct fixture under the parity protocol in press/docs/benchmarks.md (Parity protocol). Profile and resolve regressions before acceptance. Run npm test, npm run check:type and npm run test:integration.
