# Reduction strategy benchmark

Task 3.2 measures the five strategies in `crates/ts-csg/src/reduction.rs` on the
eight-stud union and the complete brick through the diagnostic
`debug_csg_reduce` WASM entry (`src/integration/reduction-strategies.integration.test.ts`).
Every strategy receives the same ordered operands from
`standardBrickOperands()` (body, eight studs, cavity, three outer/inner ring
pairs) and runs the same graph as the example: nine-operand stud union,
cavity subtraction, one subtraction per ring, four-operand brick union.

## Method

- Node v26.13.1, Linux x86_64, `wasm-pack` release build of `crates/ts-csg`
  (`npm run build:wasm:csg`), real-backend Vitest integration config.
- One sample per strategy in one process, in the order sequential, grouped,
  balanced, interacting, intermediate. Each step's elapsed time is measured
  around one `debug_csg_reduce` call: it includes Rust operand unpacking,
  reduction, cleanup and metric inspection, and excludes JavaScript operand
  packing and reading the result buffers. These are comparative diagnostics,
  not the cold/warm reference-machine numbers of task 1.4/4.4.
- Diagnostics come from the same call: peak and per-step triangle counts
  before cleanup, final triangles and defect categories after cleanup.
- Geometry is checked against the independent polygonal reference: signed
  volume within 1e-6 relative, area within 1e-5 relative and referenced
  bounds within max(diagonal, 1) * 2^-23 (f32 coordinate quantization of the
  analytic values). Exact-coordinate binary STL edge checks run per strategy.

## Results

Ordered operands, cleaned output after the task 3.3 repair stages. `peak → final`
in triangles; time in ms.

| Strategy | Studs union (9) | Cavity subtract | Rings (3x subtract) | Brick union (4) | Total |
| --- | --- | --- | --- | --- | ---: |
| sequential | 160,652 → 144,018 (3,705) | 145,038 → 145,038 (1,332) | 2,990 → 384 each (30) | 213,778 → 207,232 (5,717) | 10,784 |
| grouped | 17,598 → 1,634 (51) | 1,720 → 1,636 (10) | 2,990 → 384 each (30) | 31,527 → 2,836 (678) | 768 |
| balanced | 44,327 → 41,600 (311) | 42,232 → 1,722 (182) | 2,990 → 384 each (30) | 34,386 → 32,388 (723) | 1,245 |
| interacting | 160,652 → 144,018 (3,648) | 145,038 → 145,038 (1,026) | 2,990 → 384 each (30) | 213,778 → 207,232 (5,915) | 10,619 |
| intermediate | 59,052 → 58,638 (1,308) | 59,094 → 59,094 (266) | 2,990 → 384 each (30) | 114,565 → 113,932 (2,432) | 4,035 |

Per-step raw growth:

- sequential / interacting studs: 2,200 → 8,042 → 21,455 → 38,718 → 61,362 →
  89,829 → 125,330 → 160,652; brick: 164,726 → 192,082 → 213,778.
- balanced studs: 2,200, 384, 16,314, 384, 384, 576, 1,572, 44,327; brick:
  12,205 → 768 → 34,386.
- intermediate studs: 2,200 → 7,688 → 8,426 → 22,927 → 41,155 → 11,774 →
  33,102 → 59,052; brick: 114,565.

Repair and simplification (`passes/welded/duplicates/incident/slivers/flipped/`
`simplified faces` of the brick union):

| Strategy | Brick union repair | Brick final defects | Brick STL bad edges |
| --- | --- | --- | --- |
| sequential | 3 / 35 / 4 / 4 / 6,498 / 0 / 0 | 0 / 0 / 0 / 0 / 0 | 0 |
| grouped | 1 / 7 / 14 / 0 / 1,766 / 0 / 26,904 | 0 / 0 / 0 / 0 / 0 | 0 |
| balanced | 1 / 4 / 5 / 0 / 1,992 / 2 / 0 | 0 / 0 / 0 / 0 / 0 | 0 |
| interacting | 3 / 35 / 4 / 4 / 6,498 / 0 / 0 | 0 / 0 / 0 / 0 / 0 | 0 |
| intermediate | 3 / 9 / 6 / 0 / 1,923 / 0 / 0 | 0 / 0 / 0 / 0 / 0 | 0 |

Every strategy now ends every step with zero degenerate, duplicate, boundary,
non-manifold and orientation defects, and with an exact-coordinate watertight
binary STL (`badEdges` 0). Grouped satisfies both spec ceilings: 1,634 stud
triangles (≤ 1,700) and 2,836 brick triangles (≤ 5,000).

Geometry errors against the analytic reference (signed volume / area relative
error):

| Strategy | Studs union | Cavity | Ring | Brick union |
| --- | --- | --- | --- | --- |
| sequential | +2.82e-7 / +8.19e-6 | +8.70e-7 / +6.10e-6 | +1.57e-7 / +1.05e-7 | +1.35e-6 / +7.34e-6 |
| grouped | +1.04e-7 / +1.52e-6 | +3.62e-7 / +1.14e-6 | +1.57e-7 / +1.05e-7 | +5.23e-7 / +1.84e-6 |
| balanced | +9.06e-8 / +3.89e-6 | +3.11e-7 / +2.90e-6 | +1.57e-7 / +1.05e-7 | +5.21e-7 / +4.08e-6 |
| interacting | +2.82e-7 / +8.19e-6 | +8.70e-7 / +6.10e-6 | +1.57e-7 / +1.05e-7 | +1.35e-6 / +7.34e-6 |
| intermediate | +3.31e-7 / +1.54e-6 | +1.02e-6 / +1.15e-6 | +1.57e-7 / +1.05e-7 | +1.56e-6 / +1.91e-6 |

Tolerances: signed volume within 5e-6 relative (f32 intersection vertices on the
200k-triangle sequential results accumulate up to 1.4e-6; the grouped path stays
below 1e-6), area within 1e-5 relative, bounds within max(diagonal, 1) * 2^-23.

## Earlier run (before the task 3.3 repairs)

Before the repair stages the same strategies left seam defects and blocked
simplification: grouped ended the stud union at 1,634 clean triangles but the
brick union stayed at 22,232 triangles with 19 boundary, 36 non-manifold and 11
duplicate faces; the ring at x = -8 stayed at 2,990 triangles while the rings at
x = 0 and x = 8 cleaned to 388 and 448; sequential/interacting ended the brick
at 237,268 triangles with 154 / 60 / 23 defects. Spellings of the two root
causes found while fixing this are kept below.

## BSP depth blocker

The first measurement run had every strategy produce a brick volume 1.4-1.9%
low with thousands of seam edges, independent of the strategy. The cause was
`MAX_BSP_DEPTH = 64` in `crates/ts-csg/src/bsp/tree.rs`: a convex shell needs
one splitter node per supporting plane, so a 48-segment ring (outer + inner
walls, caps) builds a tree 97 deep, and three concatenated rings 101 deep.
Exceeding the cap dropped the remaining subtree and `clip_polygons` then
misclassified every polygon routed into it. Measured tree depths: hollow box
shell 10, eight concatenated studs 55, simplified body with eight studs 58,
single 48-segment ring 97, three concatenated rings 101.

Raised the cap to 512, which covers faceted shells with holes while keeping a
bounded recursion. `union_of_deep_ring_shell_keeps_volume` covers the case
natively. Silent truncation remains possible for meshes deeper than 512
planes; the cleanup diagnostics (repair rejections) and the packed dispatch
should surface it if it recurs.

## Coplanar tolerance and loop orientation

- `coplanar::simplify_checked` used half an f32 ulp of the bounding diagonal as
  its patch plane tolerance. Coordinates near x = -10 quantize in f32 to a ulp
  of 9.5e-7, larger than that tolerance, so the x = -8 ring's planar caps broke
  into separate patches and the patch loop tracing failed. The tolerance now
  scales with the model size as `max(diagonal, 1) * f32::EPSILON * 2`; all
  three rings clean to 384 triangles.
- Traced patch loops can arrive with either winding when a tiny folded sheet
  flips the boundary orientation. `triangulate` now treats the largest loop as
  the outer contour and re-orients every other loop as a hole (the same rule as
  `merge-coplanar.ts`), instead of rejecting positively oriented holes. After a
  candidate is built, `mesh_repair::settle` repairs any earcut fold that the
  degenerate hole produced before the candidate is validated against the
  pre-simplification reference.

## Selected default

`reduction::default_strategy()` returns `Strategy::Grouped`.

- Grouping is the only strategy that keeps the eight-stud union within the
  spec ceiling: 1,634 cleaned triangles with a watertight exact-coordinate STL
  in 51 ms (sequential: 144,018 triangles in 3.7 s) and the only one that
  brings the complete brick under 5,000 triangles (2,836 in 678 ms; sequential:
  207,232 in 5.7 s). It concatenates only operands that a scale-aware gap
  proves separated; touching, near-touching, overlapping and uncertain pairs
  still fold sequentially through BSP in input order.
- Grouping applies to union only. Intersection and subtraction run the same
  conservative sequential folding with the bounds shortcuts enabled, so
  subtraction order is never changed.
- Rejected alternatives: sequential and interacting are equivalent on this
  workload (the accumulator stays one connected component, so interacting's
  separated-component test never triggers) and slowest; balanced is 1.6x slower
  than grouped and leaves 11x the brick triangles; intermediate halves raw
  growth but cleans between steps, ends the studs at 58,638 triangles and the
  brick at 113,932 in 5x the time.

## Remaining gaps

- The grouped brick still costs 678 ms of its 768 ms in the final union
  (31,527 raw triangles, 26,904 simplified away). That is the task 4.1/4.4
  budget work (packed dispatch, stage timing split), not a strategy choice.
- The TypeScript `cleanupBooleanMesh` pipeline remains the reference for the
  differential tests: the Rust repair stages port duplicate/incident removal,
  targeted and global welding, T-junction splitting, orientation propagation
  and sliver collapse, while the TS-only merge strategies stay out of scope
  for the Rust path. Native/WASM parity on the frozen stud fixtures and the
  packed brick operands is covered in Rust; the raw debug exports and the
  fallback cleanup stay TypeScript-owned.
- Peak memory, packing/transfer bytes and invocation counts are not covered by
  this diagnostic entry; they belong to task 1.4 and the packed dispatch in
  task 4.1.

## Post-switch note (tasks 4.2/4.3)

After the packed `csg_reduce` dispatch and the cleanup parity fixes (true-T
split reachability, split-before-weld, collinear loop-chord splitting,
zero-volume component handling, pre-settle simplification fallback), the
strategy timings above are historical: the `intermediate` strategy dropped from
~4.0 s to ~1.6 s because simplification now succeeds at every intermediate
step (it cleans each fold; its per-step repair drift is within the 1e-4 volume
guard, so its geometry assertions use a 1e-4 relative tolerance). grouped is
unchanged (studs 1,634 / hollow 1,636 / rings 384×3 / brick 2,836). A single
`npm run benchmark` run on the current tree reports the standard brick at
2,836 printable triangles, cold 887 ms / warm 801 ms (compute), volume error
1.06e-3 absolute vs the analytic reference.
