# Design

## Context

`src/algorithms/ts-csg.ts:booleanReduce` folds raw WASM results and calls `toResultMesh` once at the end. The getters in `crates/ts-csg/src/lib.rs` clone vectors. The next call copies the accumulated mesh back into WASM. Rust already welds and repairs some slivers in `bsp/mesh.rs`. TypeScript then runs `cleanupBooleanMesh`, including two guarded coplanar merge strategies. The merger is active.

The raw triangle counts after successive studs in the example's single union are 2,200 → 8,042 → 21,455 → 38,718 → 61,362 → 89,829 → 125,330 → 160,652. Historical figures of 250,766 pre-cleanup faces, 240,964 STL triangles and 8.35 s CLI need fresh verification against the committed baseline. Eight separate public calls run cleanup eight times and measure different work.

| Box plus first stud | Committed cleanup (9b3f502) | Interrupted experiment | Body / wall / cap in experiment |
| --- | ---: | ---: | --- |
| 1 mm embedded | 2,196 | 662 | 332 / 284 / 46 |
| 0.5 mm embedded | 2,182 | 2,182 | 1,846 / 288 / 48 |

At 0.5 mm the 662-triangle candidate has four incident faces on one edge at Z=9.6. The 422-triangle alternative has 240 boundary edges and fails area and volume checks. Both are correctly rejected. These are diagnostic results, not approved reference meshes.

## Goals / Non-Goals

Preserve the piecewise planar solid at the requested tessellation. Reduce peak intermediate fragmentation, repeated topology work and boundary transfers. Meet the [benchmark requirements](specs/geometry-benchmarks/spec.md) with the [solid guarantees](specs/solid-booleans/spec.md).

Keep BSP and existing public APIs. Exclude shape-changing decimation, smoothing, lowered segment counts, brick-specific shortcuts, GPU work and preview scheduling. Profile general mesh analysis separately before proposing any wider migration of public analysis functions.

## Decisions

### Ownership and call boundary

| Current responsibility | Destination |
| --- | --- |
| TypeScript public operations, computed values, graph scheduling, cache, backend dispatch | Remain in TypeScript |
| `ameshToArrays`, result conversion, warnings and diagnostics | TypeScript adapter packs inputs once and reads each final buffer once |
| `booleanReduce` and binary subtraction execution | Rust operation dispatcher and reduction planner in `crates/ts-csg` |
| `boolean-cleanup.ts` filtering, welding, seam repair, orientation, defect analysis | Consolidated Rust cleanup using existing `bsp/mesh.rs` functionality where equivalent |
| `merge-coplanar.ts` region discovery, loop extraction and triangulation | Rust shared-boundary simplifier |
| Boolean bounds, signed volume, surface area and acceptance checks | Rust validation shared across repair and simplification |
| JSCAD fallback cleanup | Keep working without WASM. Isolate required TypeScript helpers and retain independent test oracles |

Use one compute invocation for each nontrivial resolved union, intersection or subtraction. Pack contiguous Float32 XYZ and Uint32 triangle indices with per-operand offsets and explicit index bases. Check spans, arithmetic overflow, finite coordinates and indices before indexing. Keep single-operand identity and existing empty-input behavior. Return final indexed buffers plus compact diagnostics. Read each getter once and release WASM-owned results. Avoid full-vector clones where ownership can transfer safely. Do not retain views across memory growth. Nested calls in the example remain separate operations.

Preserve raw debug exports and the general subtraction reference used by the coat-rack benchmark. Audit hull, which also calls `toResultMesh`, before splitting the adapter. Keep its behavior covered independently. JSCAD remains available on WASM initialization failure only. Propagate computation errors and retain existing unresolved-mesh warnings.

### Topology and numeric policy

Use an indexed mesh with contiguous positions and triangle triples. Build canonical undirected edge keys with directed incidences, face neighbours, vertex-to-face ranges and boundary chains. Retain all incidences on non-manifold edges. Reuse scratch capacity and topology for unchanged meshes. Invalidate affected data after edits and rebuild when incremental updates are unsafe. Traverse by stable indices and break ties deterministically.

Use f64 for predicates, plane fitting, distances, signed volume and area accumulation. Validate the exported f32 geometry too. Base tolerances on model scale and local feature separation. Keep distinct thin walls separate. Weld to deterministic existing representatives without chained drift. Preserve any unused positions required by existing callers separately from referenced topology and geometric bounds.

### Cleanup and simplification

1. Filter invalid, repeated-index, degenerate and duplicate faces. Consolidate weld and sliver handling. Repair genuine T-junctions and boundary chords using adjacency and spatial queries. Guard seam welding, incident-face removal and orientation propagation against unintended geometry changes.
2. Grow connected regions across edges. Test angle and vertex distances against a stable supporting plane, accounting for noisy skinny triangles. A quantized normal bucket alone can split one facet or join distinct planes. Prevent transitive drift and preserve creases.
3. Trace ordered loops, classify outer contours and holes, and describe each shared chain once. Remove a redundant collinear point only when every incident patch accepts the same replacement edge. Preserve corners, junctions and all 48 intended cylinder facets.
4. Project to a stable local plane, triangulate concave regions with holes, restore winding and reuse original 3D boundary coordinates. Check loop coverage and patch area. Reject ambiguous loops. Commit coupled patch changes together or retain the previous valid region.
5. Check directed edge pairing, degeneracy, components, orientation, bounds, signed volume and area. For simplification retain the existing maximum deviations of max(diagonal, 1) × 1e-9 per bound, max(abs(volume) × 1e-6, 1e-12) for volume and max(area × 1e-6, diagonal² × 1e-12) for area. Check against the same pre-simplification reference across passes. Test holes and thin features independently of aggregate metrics.
6. Prefer fewer triangles among equally valid candidates. Stop on no progress, bound retries and avoid replaying an unchanged rejected candidate. Track cumulative drops, splits, welds and net reduction separately from final defects. Record rejection reasons in profiling mode.

A direct port of repeated TypeScript retries would retain redundant scans and cannot fix mismatched shared boundaries. Preserve the last validated mesh on simplification failure. Never relax printability checks to meet a size target.

### Reduction strategy

Compute operand bounds once. For union, concatenate strictly separated components with rebased indices only when a scale-aware gap proves separation. Treat touching, near-touching, overlapping and uncertain pairs conservatively. For intersection a proven disjoint pair gives an empty intersection. Preserve subtraction order and never concatenate its operands.

Compare the sequential Rust fold with disjoint grouping, balanced union/intersection, clipping only interacting components and validated intermediate simplification. Measure peak triangles as well as final size. Grouping disconnected studs alone may still cause BSP plane splits. Select a deterministic strategy from measurements and retain conservative BSP for ambiguous cases. Compare all variants with sequential reference geometry, including disconnected and nested solids.

## Risks / Trade-offs

Scratch buffers and incidence caches increase peak memory. Measure peak usage and reuse bounded storage. Floating-point changes may alter triangulation. Compare geometry, feature preservation and exact-coordinate STL topology independently. A Rust implementation can still be slow if raw BSP growth dominates. Attribute time before tuning individual kernels.

## Migration Plan

Freeze the committed baseline separately from the interrupted patch. Introduce Rust topology and single-stud simplification first. Compare Rust and TypeScript cleanup on identical inputs in tests, then integrate batched execution and remaining repairs. Switch the production adapter only after parity and performance checks. Remove redundant production passes while retaining fallback dependencies. Roll back by restoring the previous adapter and matching WASM build together, keeping the fixtures.

## Open Questions

Profiling determines the reduction order, intermediate simplification thresholds and whether BSP splitter tuning is necessary. Record the chosen policy and rejected alternatives with the benchmark results.
