# Tasks

## 1. Freeze the baseline before changing execution

- [x] 1.1 Capture the exact standard brick from `example/lego.sculpt.ts` in a tracked, deterministic fixture. Check dimensions, overshoots, ring subtraction, operand order and public call boundaries against the example. Retain the distinct older quality fixtures.
- [x] 1.2 Add the workload to `src/integration/benchmark.integration.test.ts` and `scripts/benchmark.mjs`. Verify `npm run benchmark` reports existing workloads plus the brick. Convert useful temporary diagnostics into assertions and retire the scratch tests after coverage is preserved.
- [x] 1.3 Measure committed 9b3f502 separately from the interrupted experiment. Record both single-stud depths, batched and sequential studs, cavity, ring construction and final union. Recheck 160,652 raw stud triangles, historical 250,766 pre-cleanup, 240,964 STL and 8.35 s CLI without treating historical numbers as required outputs.
- [x] 1.4 Add stage timings, peak and final counts, transfer bytes, invocation counts and memory measurements per the benchmark spec. Record reference hardware, builds, cold and warm methodology, independent polygonal area/volume/bounds expectations and tolerances. (`brick-stage-profile.integration.test.ts`, `stage-profile.md`.)

## 2. Establish Rust topology and single-stud correctness

- [x] 2.1 Inventory `bsp/mesh.rs`, `boolean-cleanup.ts` and `merge-coplanar.ts` by responsibility. Map existing guards, diagnostics and callers to Rust equivalents or fallback-only dependencies. Preserve raw fixtures for differential tests.
- [x] 2.2 Implement checked indexed buffers, directed edge incidences, face neighbours, vertex adjacency, reusable scratch storage and deterministic invalidation in `crates/ts-csg`. Test non-manifold edges, malformed indices, empty meshes, scale extremes and cache invalidation.
- [x] 2.3 Implement shared f64 geometric predicates and validators with f32 output checks. Test referenced bounds, volume, area, orientation, defect categories, thin features and candidate rollback against the design tolerances.
- [x] 2.4 Consolidate filtering, welding and sliver repair. Implement connected stable-plane grouping, shared chain simplification, loop classification and hole-aware retriangulation. Test noisy facets, concavities, disconnected regions, holes, creases, T-junctions and the four-incidence stud seam.
- [x] 2.5 Verify both embedding depths before optimizing multiple operands. Report body, wall and cap separately against ideal 62 / 96 / 46. Require ≤150 exposed and ≤220 total triangles, all 48 facets, geometry equivalence and exact-coordinate printable STL.

## 3. Bound intermediate growth and migrate remaining cleanup

- [x] 3.1 Implement conservative operation-specific bounds handling. Compare disjoint, touching, near-touching, nested, overlapping and disconnected cases against sequential BSP for union, intersection and subtraction.
- [x] 3.2 Benchmark sequential Rust folding, disjoint grouping, balanced reduction, interacting-component clipping and intermediate simplification. Document peak growth, timing, correctness and deterministic strategy selection. Tune BSP if profiling still identifies it as the blocker.
- [x] 3.3 Complete Rust seam and boundary-chord repair, T-junction splitting, duplicate and incident-face handling, orientation propagation and cumulative diagnostics. Verify no-progress termination, rejection reasons and last-valid fallback. Compare identical raw inputs with TypeScript and independent geometry checks.
- [x] 3.4 Run `cargo test --manifest-path crates/ts-csg/Cargo.toml` and `npm run build:wasm:csg`. Verify native and WASM results agree on reference fixtures.

## 4. Integrate and verify the WASM adapter

- [x] 4.1 Add packed multi-operand union/intersection and Rust-cleaned subtraction. Validate buffer ranges and ownership. Instrument tests for one compute call per operation, one read per final buffer, released results and no intermediate mesh transfers.
- [x] 4.2 Switch `src/algorithms/ts-csg.ts` after parity checks. Verify public identity/empty behavior, warnings, JSCAD initialization fallback, kernel error propagation, hull, raw debug exports and the coat-rack general subtraction reference. Remove redundant TypeScript work on the Rust path while retaining required fallback helpers.
- [x] 4.3 Assert deterministic batched and sequential results ≤1,700 triangles after studs and ≤5,000 for the complete example. Check intermediate printability, cavity, bores, bounds, volume, area and binary STL. Rerun brick, plate, through-hole and four-cylinder regressions.
- [x] 4.4 Run `npm run check:type`, `npm test`, `npm run test:integration` and `npm run benchmark`. Publish comparable before/after stage measurements. Verify reference-machine median cold CLI ≤2 s and preview with analysis ≤5 s. Report progress toward 3,500 and approximately 3,000 triangles separately. (`stage-profile.md`; `press/docs/benchmarks.md` + zh-Hans; CLI 1.43 s, preview with analysis 1.25 s, brick 2,836 triangles.)

## 5. Documentation and review

- [x] 5.1 Update `press/docs/benchmarks.md`, corresponding zh-Hans documentation or translationPending marker, and relevant `openspec/missing.md` and `openspec/debt.md` records with verified results. Run `npm --prefix press run check:docs`.
- [x] 5.2 Review `press/docs/solid-booleans.md`, its translation and `skills/tsculpt-csg/SKILL.md`. Update any changed author guidance or record why unchanged public behavior needs no edits. Run `npm run test:skills` and `npm --prefix press run check:docs`.
- [x] 5.3 No new capability mapping or demo row is expected because public operations are unchanged. Confirm the existing solid-booleans plate mapping with `npm --prefix press run check:demos`.

## Workflow follow-up

Archive after project review and verify the archived result.
