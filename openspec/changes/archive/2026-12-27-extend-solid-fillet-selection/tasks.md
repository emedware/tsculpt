# Tasks

## 1. Geometry and validation

- [x] 1.1 Replace the archived base rejection threshold with default feature selection and retain post-validation. Extend both methods with selection by position, angle, connected chain or loop and explicit edge sets. Support all feature edges by default. Add type tests for concrete and computed callers.
- [x] 1.2 Implement the geometry kernel in src/core. Build half-edge adjacency once. Suppress coplanar diagonals and smooth tessellation seams by local normal continuity with a configurable crease threshold and explicit overrides. Trace selected chains, offset neighboring sampled surfaces, trim locally and join rails by ruled bands or sampled tangent arcs. Stitch endpoints and arbitrary-valence junctions via shared trim loops. Reverse offset sense at reentrant edges. Check collisions spatially and report offending edges atomically. Keep the existing simple convex path, avoid clamping rim radii to tessellation chord length.
- [x] 1.3 Add unit regressions for every invalid-input scenario and verify failures leave source buffers unchanged.
- [x] 1.4 Verify that when a radius 3 fillet or distance 3 bevel targets only the upper loop of a 96-sided diameter 50 cylinder of height 8, the lower rim stays sharp, the upper setback is 3 within sampling tolerance and the solid remains printable.
- [x] 1.5 Verify that when both operations run separately on an L recess and a four-edge pyramid apex, concave bands add material where appropriate, junctions close and no internal triangulation diagonal becomes a crease.

## 2. Public use and performance

- [x] 2.1 Export through src/core/index.ts and wire the computed facade. Change a parameter twice and check equality with eager evaluation and cache invalidation.
- [x] 2.2 Publish a runnable example for a flanged pipe with a recessed boss in press/docs/geometry-model.md. Exercise rounded pad rims in a coat-rack integration fixture without manual triangle loops. (Closed by the archived amendment: the rim/recessed demos, the docs selection section (with its flanged-pipe selection sketch) and the coat-rack pad-rim test are shipped; a runnable flanged-pipe example is explicitly scoped out in this change's proposal and design — CSG/loft constructions do not yield a watertight-enough input for the kernel, confirmed again by the later CSG probes.)
- [x] 2.3 Extend npm run benchmark with paired direct and public versions at equal sampling. Check dimensions, area or volume, winding, boundary and non-manifold counts before timing. Record triangle counts and Boolean calls. (Shipped as the `solid-fillet-rim-direct`/`solid-fillet-rim-public` selected-rim fixtures; no flanged-pipe fixture — scoped out with 2.2.)
- [x] 2.4 Compare cold builds and warmed parameter edits against the direct fixture under the parity protocol in press/docs/benchmarks.md (Parity protocol). Profile and resolve regressions before acceptance. Run npm test, npm run check:type and npm run test:integration.

## 3. Demo

- [x] 3.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
