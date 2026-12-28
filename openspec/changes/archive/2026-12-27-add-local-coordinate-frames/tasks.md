# Tasks

## 1. Geometry and validation

- [x] 1.1 Expose frame({origin,z,xHint}), point, direction, inverse, compose, mirror and place(mesh). Add type tests for concrete and computed callers.
- [x] 1.2 Implement the geometry kernel in src/core. Normalize Z, project the hint onto its perpendicular plane and derive Y by cross product. Without a hint use the least aligned world basis with XYZ tie order. Reject parallel hints, zero axes and nonfinite values. Store handedness through composition. Transform each unique vertex once and swap winding once for negative determinant.
- [x] 1.3 Add unit regressions for every invalid-input scenario and verify failures leave source buffers unchanged.
- [x] 1.4 Verify that when a parent translates by (2,0,0) and its child rotates X onto Y, local (1,0,0) maps to (2,1,0), directions omit translation and inverse recovers the input.
- [x] 1.5 Verify that when a closed asymmetric part is reflected twice, each result keeps positive signed volume and the second restores original coordinates.

## 2. Public use and performance

- [x] 2.1 Export through src/core/index.ts and wire the computed facade. Change a parameter twice and check equality with eager evaluation and cache invalidation.
- [x] 2.2 Publish a runnable example for repeated angled brackets in press/docs/geometry-model.md. Exercise inclined and reflected placements in a coat-rack integration fixture without manual triangle loops.
- [x] 2.3 Extend npm run benchmark with paired direct and public versions at equal sampling. Check dimensions, area or volume, winding, boundary and non-manifold counts before timing. Record triangle counts and Boolean calls.
- [x] 2.4 Compare cold builds and warmed parameter edits against the direct fixture under the parity protocol in press/docs/benchmarks.md (Parity protocol). Profile and resolve regressions before acceptance. Run npm test, npm run check:type and npm run test:integration.
