# Boolean cleanup migration inventory

| Existing code | Responsibilities and guards | Destination |
| --- | --- | --- |
| `bsp/mesh.rs` polygon conversion | Triangulates BSP polygons, welds to first matching vertices in neighbouring bins, filters slivers, closes short boundary seams, and stitches T-junctions. | Keep the raw BSP conversion available to debug and reference callers. Reuse its repair behavior in the consolidated Rust cleanup and compare both paths on the same fixtures. |
| `bsp/mesh.rs` closed-cap check | Checks duplicate triangles and opposite directed edge pairing after welding and stitching. Rejected derived caps use the general clipping route. | Shared Rust edge incidence and validation. Preserve the cap fallback when the validator rejects a candidate. |
| `boolean-cleanup.ts` filtering and metrics | Rejects invalid indices, repeated vertices, degenerate faces and duplicates. Measures referenced bounds, area, signed volume, and each edge defect category. | Checked Rust buffers and f64 predicates over exported f32 coordinates. Preserve the reference mesh and reject regressions per category. |
| `boolean-cleanup.ts` welding and repair | Global and targeted seam welding, T-junction and boundary-chord splitting, incident-face and duplicate removal, sliver collapse, and orientation propagation. Acceptance considers defect categories, volume, and triangle growth. Closing repair limits retries, with last-valid rollback. | Rust adjacency and deterministic repair using the same acceptance categories. Keep TypeScript cleanup for JSCAD and direct reference tests. |
| `merge-coplanar.ts` original and stitch strategies | Discovers planar regions, traces boundary loops, projects to local axes, triangulates holes and concavities, and checks orientation and patch coverage. The stitch variant coordinates shared boundaries. | Rust connected stable-plane grouping and shared chains, followed by coupled retriangulation. Check bounds, signed volume, surface area, and topology against the pre-simplification mesh. |
| `ts-csg.ts` WASM adapter | Packs indexed operands, dispatches reduction and subtraction, presents counts, and materializes result meshes. Hull shares conversion but uses only its degeneracy filter. | Switch solid booleans after parity. Keep hull's conversion behavior and independent tests. |
| `ts-csg.ts` backend fallback and diagnostics | JSCAD initialization fallback, unresolved result warnings, raw debug exports, and explicit general subtraction used by the coat-rack reference. | Retain JSCAD's TypeScript cleanup. Keep the warning categories and diagnostic counters, with Rust supplying cumulative accepted repairs and rejection reasons. Preserve raw debug and the coat-rack reference. |

The raw WASM entry points and `rawUnionCounts` remain available for the standard single-stud and rotated-cylinder fixtures. The existing boolean quality suite retains the distinct cavity brick, plate, and through-hole fixtures. The packed adapter must be tested separately from these raw inputs so the cleanup can be compared on identical tessellation.

## Status after tasks 3.2 and 3.3

Rust (`crates/ts-csg/src/mesh_repair.rs`, `coplanar.rs`, `bsp/tree.rs`) now owns
checked indexed buffers and topology, exact welding and degenerate filtering,
guarded duplicate-face removal (keep-first or drop-all of a repeated group, scored
from edge incidences), targeted bad-edge seam welding, leader-cluster global
welding, bad-edge sliver dropping, boundary-chord/T-junction splitting,
greedy incident-face removal, BFS orientation propagation, sliver collapse with
area-capped escalation, and shared-chain coplanar simplification with explicit
loop orientation. Every stage is guarded per defect category against the
accepted mesh with 1e-4 relative volume tolerance and reporting through
`RepairStats` (accepted counts and `(stage, Rejection)` reasons), surfaced by
`debug_csg_reduce` diagnostics and in `ReductionStats`.

Still TypeScript-owned by design: `cleanupBooleanMesh` and its merge strategies
remain the differential oracle and the JSCAD fallback cleanup; `ts-csg.ts`'s
spanning-box subtraction accelerator, the coat-rack general subtraction route,
hull filtering and raw debug exports are unchanged until the adapter switch
task 4.2. The TypeScript `splitBoundaryLoopChords` and true-T `splitTJunctions`
variants are not ported verbatim; the Rust chord splitter is guarded by boundary
reduction, a 2x face cap and `validate_repair`, and the brick/stud fixtures
reach zero defects without them.
