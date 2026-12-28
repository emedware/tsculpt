# Design

## Context

See [proposal.md](./proposal.md) for motivation and the [solid-booleans](./specs/solid-booleans/spec.md) and [geometry-benchmarks](./specs/geometry-benchmarks/spec.md) deltas for requirements. `booleanReduce` in `src/algorithms/ts-csg.ts` applies `csg_union`/`csg_intersect` one operand at a time, so each pass rebuilds and clips the accumulated mesh. Measured baseline on the 4×2 brick: 160,652 faces after body + eight 48-segment studs, 250,766 faces before degenerate cleanup, 240,964 STL triangles; CLI compile 8.35 s at 48 segments and 1.78 s at 24 segments. `src/algorithms/merge-coplanar.ts` is a 453-line, zero-reference post-CSG coplanar merger noted as a dead helper in `geometry-backend-optimizations.md`; `npm run benchmark` currently reports the coat-rack sequence and four-cylinder cut via `src/integration/benchmark.integration.test.ts`.

## Goals / Non-Goals

**Goals:**

- Keep boolean result face count within a small multiple of combined operand faces.
- Cut compile/preview time for multi-feature booleans (target: 48-segment brick compile ≤ 2 s and preview+analysis ≤ 5 s on the reference machine, with benchmark reporting exact numbers).
- Preserve geometry, determinism and the printable-output contract from `fix-boolean-mesh-quality`.

**Non-Goals:**

- Replacing the BSP CSG algorithm or adding GPU/parallel compute.
- Decimation or smoothing that changes intended shape.
- Changing operand tessellation policy or adding analytic/B-rep curves.
- Reworking unrelated preview transport or worker scheduling (tracked separately).

## Decisions

- **Measure per-step face counts first.** Add a diagnostic task to record faces after stud unions, cavity subtraction and ring unions (and per `booleanReduce` step) so the dominant splitter is known before changing algorithms.
- **Adopt a validated coplanar-merge pass.** Rewrite or harden the existing `merge-coplanar.ts` approach (group by exact plane with scale-aware tolerance, extract loops with holes, retriangulate reusing boundary vertices, validate closed manifold) and run it after booleans. Alternative: keep it dead and rely on BSP tuning alone — rejected because clipping inherently fragments faces. Coordinate with `fix-boolean-mesh-quality` so one cleanup/validation pipeline serves both.
- **Avoid needless CSG work in `booleanReduce`.** Evaluate (a) concatenating operands whose bounding boxes are strictly separated (no intersection), (b) grouping/balancing operand reduction instead of folding one small operand into a growing mesh, and (c) clipping only intersecting operand pairs where possible. Reject any shortcut unless geometry equivalence and closed-manifold validation pass.
- **Bound fragmentation deterministically.** After cleanup, canonicalize face ordering so repeated runs produce the same face count and topology; add regression assertions on an upper face-count bound (target ≤ 5,000 faces for the brick) rather than exact byte output.
- **Extend the existing benchmark harness, not a separate tool.** Add a brick fixture to `src/integration/benchmark.integration.test.ts` (and `scripts/benchmark.mjs` fixture list) that reports triangle counts, closed-topology metrics, bounds/volume equivalence and cold/warm timings; document it in `press/docs/benchmarks.md`.
- **Preserve existing geometry contracts.** Compare optimized vs baseline volumes/bounds within tolerance and rerun the printability/through-hole/four-cylinder regressions from `fix-boolean-mesh-quality`.

## Risks / Trade-offs

- [Coplanar merge changes triangulation and breaks existing snapshots] → assert topology, bounds, volume and counts; allow triangulation differences, keep fallback when validation fails.
- [Disjoint-bounds shortcut misclassifies touching or near-touching solids] → require strict separation by a scale-aware margin and verify closed output; default to CSG when unsure.
- [Merging cost dominates small booleans] → skip/short-circuit small inputs and measure against baseline; keep the pass optional only internally if cost exceeds savings.
- [Face-count bound varies across platforms/backends] → set generous bound for tests and report exact counts in the benchmark.
- [Conflicts with printability cleanup work] → ordered dependency: `fix-boolean-mesh-quality` first, then this change; share fixtures and validators.

## Migration Plan

No API change; results keep the same coordinates/volume with fewer triangles. Rollback is reverting the reduction/merge integration; benchmark fixtures remain useful.

## Open Questions

None blocking; exact choice among grouping, disjoint-concatenation and coplanar merging is decided by the measured per-step profiling task.
