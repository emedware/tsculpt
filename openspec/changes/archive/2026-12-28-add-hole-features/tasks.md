# Tasks

## 1. Geometry and validation

- [x] 1.1 Add mesh.hole(spec) and mesh.holes(specs) with entry frame, diameter, blind depth or through extent, optional end diameter, counterbore or countersink. Depends on frames and planar faces. Add type tests for concrete and computed callers.
- [x] 1.2 Implement the geometry kernel in src/core. Measure depth from entry along inward local Z. Define counterbore by diameter and depth, countersink by diameter and included angle. Compute through length to last solid exit. Group disjoint planar openings by face, triangulate once, bridge sampled rings and cap blind ends. Prove clearance using spatial queries. Route interacting cuts and curved entries through existing Boolean subtraction with validated output. Reject nonpositive dimensions, impossible shoulders, blind breakout and missed targets with feature index.
- [x] 1.3 Add unit regressions for every invalid-input scenario and verify failures leave source buffers unchanged.
- [x] 1.4 Verify that when an inclined planar entry specifies diameter 18, end diameter 17 and depth 25, the flat stop lies 25 along the axis, both diameters match and no Boolean operation runs for a clear isolated bore.
- [x] 1.5 Verify that when a plate receives a counterbore and a 90 degree countersink on separate through holes, both exits are open, shoulders match dimensions and the shared entry face is rebuilt once.

## 2. Public use and performance

- [x] 2.1 Export through src/core/index.ts and wire the computed facade. Change a parameter twice and check equality with eager evaluation and cache invalidation.
- [x] 2.2 Publish a runnable example for a multi-hole mounting plate in press/docs/geometry-model.md. Exercise blind sockets and rod preview in a coat-rack integration fixture without manual triangle loops.
- [x] 2.3 Extend npm run benchmark with paired direct and public versions at equal sampling. Check dimensions, area or volume, winding, boundary and non-manifold counts before timing. Record triangle counts and Boolean calls.
- [x] 2.4 Compare cold builds and warmed parameter edits against the direct fixture under the parity protocol in press/docs/benchmarks.md (Parity protocol). Profile and resolve regressions before acceptance. Run npm test, npm run check:type and npm run test:integration.

## 3. Demo

- [x] 3.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
