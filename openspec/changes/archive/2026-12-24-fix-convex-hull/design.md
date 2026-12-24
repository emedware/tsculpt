# Design

## Context

See proposal.md for motivation. The Rust convex_hull function in crates/ts-csg/src/bsp.rs selects four points and returns immediately. Its orientation correction can replace the fourth point with the origin. The existing cube test accepts this incomplete output. csg_hull in lib.rs exposes the result through unchanged flat vertex and index arrays. The TypeScript hull3 adapter currently runs booleanReduce before calling WASM for multiple meshes. JSCAD supplies a separate fallback implementation.

## Goals / Non-Goals

Goals include a complete hull with geometric regression checks and direct multi-mesh vertex collection. Preserve public signatures and the WASM result layout. Degenerate sets produce no solid surface, consistent with the existing small-input behavior.

Non-goals include changing boolean algorithms, implementing planar hull surfaces, defining non-finite-input behavior, and redesigning the rod hub example.

## Decisions

### Incremental hull construction in Rust

Implement an incremental 3D hull using a nondegenerate seed tetrahedron, outward face orientation, visible-face removal, ordered horizon reconstruction, and expansion until every point is enclosed. Keep a fixed interior point from the seed to orient new triangles. Face-plane distances use a stable apex ordering (the vertex with the smallest incident-edge length product) to avoid cancellation on sliver triangles, and edge-connected coplanar faces tangent to a point are flooded as one retired patch so collinear edge subdivisions and coplanar facet extensions retire cleanly. Compact referenced vertices and discard zero-area output faces. Duplicate triangles are prevented by construction (each horizon edge is unique) and asserted in tests; the compaction step additionally guards against duplicates defensively. This fits the existing dependency-free crate and allows direct native tests. A new geometry dependency would add WASM compatibility and packaging work. Enumerating all point triples would scale poorly for sampled cylinders.

### Consistent numerical predicates

Normalize finite coordinates around the bounding-box center and extent for hull predicates, using f64 arithmetic internally. Two documented relative tolerances in normalized space: deduplication (grid-bucketed with an adjacent-cell Euclidean distance check, first occurrence wins) and dimensionality (seed-line/plane extent) use `HULL_DEDUP_TOL` (1e-9), while face visibility uses `HULL_REL_TOL` (1e-12) — a point counts as outside a face only beyond that distance, which is also the production containment criterion (test assertions use their own looser tolerances). Retained points stay more than `HULL_DEDUP_TOL` apart and every created face is built from a horizon edge of a face visible beyond `HULL_REL_TOL`, so every emitted triangle has normalized cross-length above `HULL_DEDUP_TOL * HULL_REL_TOL`; the zero-area output filter is defensive and cannot open the closed surface. Preserve original coordinates when emitting f32 vertices. Update csg_hull to pass raw vertex triples into this normalization path, bypassing its current fixed 1e-5 build_deduplicated preprocessing so small-scale extreme points survive. Resolve duplicate and equal-distance choices deterministically. Treat rank below three as an empty triangle result. Test near-coplanar inputs on both sides of the documented tolerance. Exact arithmetic is deferred because this API already stores f32 geometry.

### Gather vertices directly

In src/algorithms/ts-csg.ts, concatenate transformed vertices using the existing ameshToArrays conversion and invoke csg_hull once for both single and multiple mesh paths. Preserve its faces argument for ABI compatibility, passing a correctly typed empty index array when only point data is needed. The Rust boundary already constructs the hull from vertex coordinates. Avoiding union removes an unrelated correctness dependency and unnecessary BSP work.

### Verify geometry rather than triangle order

Strengthen native tests with cube bounds and volume, point-to-face containment, edge incidence and orientation, positive triangle area, and signed volume. Cover tetrahedra with both orientations, asymmetric sets, duplicates, interior points, permutations, coordinate scales, and degenerate inputs. Add WASM adapter tests covering direct multi-mesh vertex collection, plus a real WASM integration check using transformed cylinders. Use JSCAD as a comparison for bounds and volume on selected fixtures without requiring identical triangulation.

## Risks / Trade-offs

- Floating-point predicates can create inconsistent horizons. Use normalized predicates, stable-apex face distances, coplanar flood-fill of tangent facets, topology assertions in tests, and near-degenerate fixtures; near-collinear clusters whose rounding noise exceeds the documented tolerance remain governed by the tolerance model.
- Incremental construction has quadratic worst-case cost. Exercise representative cylinder meshes and record runtime without introducing a benchmark subsystem.
- Empty coplanar outputs become explicit behavior. Tests document that this 3D API does not emit planar surfaces.
- Stale WASM artifacts can mask the fix in the browser. Regenerate the CSG package and verify the actual loaded backend.

## Migration Plan

Land Rust and adapter changes with their regressions, regenerate public/ts-csg-wasm using npm run build:wasm:csg, and validate native, TypeScript, and browser behavior. No public API migration is required. Rollback restores the source changes and matching WASM package together.
