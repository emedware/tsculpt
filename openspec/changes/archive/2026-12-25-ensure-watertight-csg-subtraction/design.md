## Context

The packaged CLI test already checks the fixture's extent, analytic volume and ts-csg execution. Its edge checks currently report metrics only — this change promotes them to assertions. The existing coplanar box intersection regression passes and exercises a different operation.

## Goals / Non-Goals

Preserve the reference through-hole and close its surface. General mesh repair and new modeling features are outside this change.

## Decisions

First reproduce the fixture at the native backend and compare its topology with the serialized WASM result. Identify whether the failing edges originate in clipping, cap triangulation, stitching or export before changing that stage. Fixing the originating stage protects every consumer of its output.

**Diagnosis (outcome of the reproduction).** The native fixture (box r10 − cylinder r3/h30, 38 segments) reproduced the packaged defect exactly: 2,889 faces, correct volume, open bore, zero degenerate triangles, but 351 unmatched (count-1) edges. Forcing the same subtraction through the BSP path produced the identical mesh, and every exact cylinder-ring vertex was present on each cap within 3.1e-6 — so neither the convex/BSP dispatch nor cap triangulation nor STL export originates the defect. Clipping and cap triangulation produce geometrically correct fragments; the loss is in the stitching/export stage, `polygons_to_arrays` in `crates/ts-csg/src/bsp.rs`, in three measured layers:

1. **Vertex indexing.** The single rounding-cell vertex map split coincident seam vertices (differing by a few 1e-6 from accumulated lerp rounding in independent clipping passes) into distinct ids whenever the pair straddled a cell boundary — 242 of the 351 bad edges. Fixed with a neighbor-aware weld: search the 27 neighbouring 1e-5 cells for a kept vertex within `EPSILON = 1e-5` and merge (first occurrence wins, mirroring the hull deduplication). Distinct features farther than `EPSILON` apart are never merged.
2. **Stitch candidates.** `stitch_t_junctions` only considered endpoints of unmatched edges as lying-on-edge candidates, missing interior cap-fan vertices that lie on a neighbouring fragment's diagonal (measured: 109 remaining bad edges, e.g. a 3.96-long fan diagonal passing within 0.00000 of intermediate vertices). Every vertex is now a candidate, still restricted by the existing x-range window and the `EPSILON` collinearity test.
3. **Sliver dropping.** Rim triangles whose doubled area stayed below the `EPSILON * 10` (1e-4) filter were dropped, orphaning their edges (86 remaining bad edges). Each such triangle carries a near-duplicate vertex pair — the same rim intersection computed along different clipping paths, drifting by up to ~1e-2 (shortest-edge median 1.8e-3, max 9.5e-3 over the fixture's 34 slivers). Instead of dropping, the pair is merged (`SLIVER_PAIR_MAX = 1e-2`), all incident faces are retargeted, and only faces still degenerate after merging are dropped. Post-implementation review hardened this in two ways: (a) only the **shortest eligible pair per sliver** is merged per round — merging every short edge of a narrow triangle would collapse three distinct vertices and erase real features (guarded by `subtract_narrow_wall_preserved`, a 1e-2-thick wall subtraction); rounds repeat (bounded, `MAX_SLIVER_ROUNDS = 8`) so sliver chains still converge; (b) each round ends with a stitch pass whose output is re-checked by the next round and a final area filter — stitching accepts vertices up to `EPSILON` off an edge and can itself create below-threshold children, which must never be returned directly (guarded by `polygons_to_arrays_filters_second_stitch_slivers`).

Result: 1,442v / 2,884f, degenerate=0, badEdges=0, signed volume 7437.1 vs analytic 7434.5, bore open. The fix sits in `polygons_to_arrays`, which every boolean operation (union, intersection, subtraction) and the hull share as their output stage, so all of them gain the seam welding and sliver collapsing — this is intentional: the defect mechanism (independent clipping passes producing near-coincident vertices) is common to all of them, and their existing regressions (including the coplanar-overlap fixtures) pass unchanged.

Keep the CLI regression's backend verification so a fallback result cannot mask a ts-csg defect. Check indexed adjacency in the backend fixture and match coincident positions for STL, which stores independent triangle vertices.

Note on the scenario name: the baseline "Backend output quality metrics are tracked separately" scenario keeps its title in the MODIFIED block with rewritten, enforced assertions. This OpenSpec version (2.1.1) offers no scenario-rename delta — `RENAMED` maps requirement headers only, and the validator requires MODIFIED scenario names to match the baseline — so a literal rename would fail validation and archive. The title is therefore retained and its content carries the new behavior.

## Risks / Trade-offs

- Broad vertex welding can erase small features. The weld is scoped to `EPSILON = 1e-5` (the same tolerance the clipper itself uses for classification), and the 1e-2 sliver merge only fires on the shortest eligible pair inside triangles that *already* fail the 1e-4 doubled-area filter — i.e. pairs the pipeline was previously discarding outright. A genuine small feature is a non-degenerate triangle, so it is never a merge candidate; and per-sliver shortest-pair selection (one pair per round) prevents a narrow triangle's two short edges from collapsing three distinct vertices. The only remaining risk is a real feature thinner than 1e-2 whose triangles are simultaneously degenerate at the 1e-4 scale, far below the clipper's own resolution. Keep the existing geometry regressions (including the narrow-wall and second-stitch fixtures) as the guard.
- The sliver collapse changes every boolean result, not just subtraction (it lives in the shared output stage). That is the point — seam mismatches are not subtraction-specific — but union/intersection outputs should be watched if future fixtures regress; the full native, integration and packaged suites cover all three operations.
- A topologically closed mesh can still have the wrong shape. Keep the extent and volume checks and verify that the bore remains open.

## Migration Plan

Rebuild the WASM backend and rerun native, integration and packaged CLI checks. The change requires no migration of models or configuration.
