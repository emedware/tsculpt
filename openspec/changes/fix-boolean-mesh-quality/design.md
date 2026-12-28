# Design

## Context

See [proposal.md](./proposal.md) for motivation and [the solid-booleans delta](./specs/solid-booleans/spec.md) for the requirements. Booleans run through the ts-csg WASM BSP kernel (JSCAD fallback on init failure) and currently only drop degenerate/invalid faces in `withoutDegenerateFaces` (`src/algorithms/ts-csg.ts`). Measured on the reported 4×2 brick with exact-coordinate STL edge checking:

- 48 segments: 240,964 triangles, 1,739 boundary edges, 850 non-manifold edges, 2 degenerate triangles; `analyze()` reports non-watertight/non-manifold.
- 24 segments: 60,727 triangles, 3 boundary edges, 0 non-manifold, 1 degenerate.
- Body plus studs alone: 66 bad edges, 2 degenerate.

Bad edges are boundary (single-face) and non-manifold (more-than-two-face) seams, with no reversed traversal; counts grow with segment count. Existing `analyzeGeometry`/`repairMesh` observe these; `src/algorithms/merge-coplanar.ts` is an unreferenced post-CSG helper.

## Goals / Non-Goals

**Goals:**

- Default boolean output is closed, manifold, consistently oriented, degenerate-free and passes exact-coordinate STL edge incidence.
- Preserve bounds, volume within tolerance, determinism and existing closure scenarios.
- Keep diagnostics for results that still cannot be cleaned.

**Non-Goals:**

- Repairing arbitrary open or malformed input meshes; users keep using `repair()` for that.
- Changing operand tessellation, geometry representation or decimation/smoothing.
- Changing the public repair API defaults or adding new user-facing operations.

## Decisions

- **Fix in the boolean post-processing path, not in user code.** Add a deterministic cleanup pass after each ts-csg boolean result (and validate closure before returning). Alternative: require `repair()` opt-in — rejected because out-of-the-box models must be printable without extra calls.
- **Cleanup order: drop invalid/degenerate faces → weld coincident vertices with a scale-aware tolerance → remove T-junctions/split edges by retriangulating faces against existing vertices → merge coplanar connected fragments and retriangulate with boundary vertices preserved → re-check orientation/closure.** Alternative: blanket `repairMesh` — rejected because it masks upstream failures, does not eliminate T-junctions, and can drop geometry. Keep the existing degenerate test as the first stage.
- **Reuse exact vertex coordinates, never snap them.** Splitting an edge at an existing neighbouring vertex uses that vertex's exact coordinate; coplanar retriangulation reuses boundary vertices; STL export therefore writes identical float32 coordinates for shared edges. Alternative: tolerance-quantized export — rejected because it alters geometry and can collapse small features.
- **Diagnose, don't throw.** If counts remain after cleanup, log unresolved boundary/non-manifold/orientation/degenerate counts and return the mesh (same style as the existing OOB diagnostic), so callers can inspect `analyze()`. Alternative: throw — rejected because it turns a repairable model into a failed compile.
- **Root-cause the segment-dependent seams first.** Instrument which operation (stud union, cavity subtraction or ring union) introduces the 48-segment boundary/non-manifold seams and verify whether a seam weld/tolerance or T-junction pass closes them; the post-pass guarantees stay even if the upstream kernel improves. Alternative: tune only BSP tolerances — rejected as the sole fix because T-junctions can still be emitted.
- **Regression fixtures live in test support.** Build the brick/plate geometry from the same public primitives (box, 48-segment cylinders, cavity, ring unions) in unit/integration coverage and parse exported STL with an exact-coordinate edge checker; assert `analyze()` stats and STL bad/degenerate counts, alongside existing through-hole and four-cylinder tests.

## Risks / Trade-offs

- [Coplanar merge breaks holes or concave faces] → preserve boundary loops with holes, validate closed manifold output after retriangulation, and fall back to the unmerged (still cleaned) mesh if validation fails.
- [Tolerance welding merges distinct vertices in very small models] → make tolerances scale-aware relative to the mesh diagonal, like existing seam/stitch tolerances, and add small-scale fixtures.
- [Cleanup cost offsets boolean performance] → keep the pass linear-ish (spatial grouping) and verify in `optimize-boolean-performance`.
- [Output triangulation changes, so stored STL bytes differ] → assert bounds, volume within tolerance, closed topology and printable classification instead of byte identity; existing closure scenarios cover geometry preservation.
- [Silently hiding a dirty result] → keep explicit unresolved-count diagnostics and tests for the non-closed-operand path.

## Migration Plan

No public API migration. Boolean outputs become printable by default; existing models keep working and may report different triangulation. Rollback is reverting the cleanup integration.

## Open Questions

None blocking; the exact failing seam tolerance is determined by the first diagnostic task without changing the approach or requirements.
