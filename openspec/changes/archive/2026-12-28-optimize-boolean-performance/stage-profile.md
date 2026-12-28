# Standard brick stage profile (tasks 1.4 / 4.4)

Measurements for the packed boolean pipeline after tasks 4.1–4.3. The
workload is the standard 48-segment 4×2 brick graph from
`standardBrickOperands()` (body, eight studs, cavity, three outer/inner ring
pairs) and the example entry points `brickStandard()` / `plate()`.

## Environment and method

- Machine: Intel Core i9-12900 (24 logical CPUs), Linux x86_64 (kernel
  7.0.0-56-generic), Node v26.13.1. This is the reference machine recorded in
  `baseline.md`.
- Builds: `npm run build:wasm:csg` (wasm-pack release build of `crates/ts-csg`,
  copied to the gitignored `public/ts-csg-wasm`), `npm run build:lib` (TypeScript
  `dist/` + esbuild CLI bundle) for the CLI runs, and the Vite 6.4.6 dev server
  for the preview runs.
- Stage profile (`src/integration/brick-stage-profile.integration.test.ts`):
  one fresh WASM instance, one warm-up run of the six graph steps through the
  production `csg_reduce` entry, then 3 measured runs in one process. Reported
  times are the median of the 3 samples; counts, bytes and invocation counts
  are deterministic and asserted. `packMs` is the JavaScript operand packing,
  `computeMs` is one `csg_reduce` call (Rust operand unpacking, BSP reduction,
  repair, coplanar simplification and the final diagnostics validation),
  `readMs` is `take_diagnostics` + `take_vertices` + `take_faces` + `free()`
  (one read per buffer), and `analyzeMs` is the external
  `analyzeGeometry(mesh)` validation. `transferPackMs`/`previewAnalyzeMs` are
  the preview worker's canonical pack + unpack/analyze path
  (`packMeshForTransfer({ analyze: false })` then `analyzePack`).
- Strategies (`src/integration/reduction-strategies.integration.test.ts`): one
  sample per strategy in one process through `debug_csg_reduce`; times include
  Rust unpacking/reduction/cleanup/diagnostics and exclude JS packing and
  buffer reads (comparative, not cold-start numbers).
- CLI: `node bin/tsculpt.cjs compile example/lego.sculpt.ts -f stl` in 5 fresh
  Node processes (cold process, one sample per process, OS caches warm);
  median reported. Output STL verified at exact float32 coordinates.
- Preview: 3 independent headless Chromium runs (Playwright 1.66.1, fresh
  browser + context per run) against `npm run dev`, opening `/module/lego`;
  time from `page.goto` until `tsculpt:preview-frame` (geometry displayed) and
  until the analyzed statistics table shows the brick (`faces = 2836`,
  printability); median of 3 reported. The dev server module transform is warm
  after the first run; the first run is the cold-server sample.
- External validation of the exported f32 mesh uses the polygonal analytic
  reference in `baseline.md` (`standardBrickReference()`): volume
  2,036.802151 mm³, area 3,480.546316 mm², bounds `[-15.9, -7.9, 0]` to
  `[15.9, 7.9, 11.4]`. Tolerances: signed volume 5e-6 relative, area 1e-5
  relative, bounds `max(diagonal, 1) * 2^-23`, exact-coordinate binary STL
  with zero bad edges and zero degenerate triangles.

## Before / after

Baseline numbers are the isolated single-sample diagnostics in `baseline.md`
(commit 9b3f502, TypeScript cleanup pipeline). After numbers are the public
API with the packed Rust pipeline.

| Stage | Baseline (9b3f502) | After |
| --- | ---: | ---: |
| Single stud cleaned triangles | 2,182 / 2,196 (0.5 / 1 mm) | 204 (both) |
| Sequential studs, final triangles | 148,524 | 1,618 (≤ 1,700 ceiling) |
| Batched studs, final triangles | 148,352 | 1,634 (≤ 1,700 ceiling) |
| Cavity subtraction, cleaned triangles | 149,330 | 1,636 |
| Ring subtraction, triangles | 2,990 / 2,990 / 1,000 | 384 / 384 / 384 |
| Complete brick, final triangles | (CLI cleanup stopped at 6 m 41 s) | 2,836 (≤ 5,000 ceiling; below the ~3,000 goal) |
| Complete brick volume / area | 2,036.802151 mm³ / 3,480.546316 mm² (reference) | 2,036.803215 mm³ / 3,480.5465 mm² (benchmark report) |
| Cold CLI compile | stopped after 6 m 41 s (no STL) | 1.41 s median (5 runs: 1.42, 1.44, 1.41, 1.39, 1.38; one fresh process each) |
| Preview geometry | (baseline not recorded for the brick) | 1.22 s median (1.87, 1.20, 1.22 s; first run cold server) |
| Preview with analysis | — | 1.24 s median (1.97, 1.24, 1.24 s; first run cold server) |

Budget checks (task 4.4): cold CLI 1.41 s ≤ 2 s, preview with analysis 1.24 s
≤ 5 s, both medians of ≥ 3 independent runs on the reference machine. CLI
output: 2,836 triangles, 141,884 bytes, 371–375 MB peak RSS, clean
exact-coordinate STL. Preview statistics match the analytic reference
(vertices 14,873, faces 2,836, watertight, manifold, printable, dimensions
31.80 × 15.80 × 11.40, volume 2,036.80, area 3,480.55). Triangle milestones:
the 3,500 ceiling and ~3,000 aspiration are both met by the brick (2,836);
the batched/sequential stud ceilings (1,700) are met at 1,634 / 1,618.

Public benchmark report (`npm run benchmark`, fresh process per fixture, one
cold sample then three warm samples, standard-brick fixture): cold total
829 ms (compute 805 ms, analyze 14.9 ms); warm median total 758 ms (compute
737 ms, analyze 11.5 ms, STL write 0.3 ms, STL validation 5.6 ms); 2,836
printable triangles, volume 2,036.803215 mm³, area 3,480.5527 mm². The stage
profile's warm compute total (724 ms) agrees with the benchmark's warm compute
median (737 ms).

## Per-step profile (grouped, production `csg_reduce`)

Median of 3 measured samples after one warm-up run. All six steps report
`invocations = 1`, `rejectedStages = 0`, `bspTruncations = 0`, defect-free
outputs and zero live results after `free()`.

| Step | Operands | pack ms | compute ms | read ms | input bytes | output bytes | peak → final triangles | repair/simplify |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| studs union | 9 | 0.025 | 47.52 | 0.085 | 28,120 | 125,220 | 17,598 → 1,634 | 0 passes, 15,964 simplified |
| cavity subtract | 2 | 0.048 | 10.01 | 0.033 | 125,472 | 29,976 | 1,720 → 1,636 | 0 passes, 84 simplified |
| ring −8 subtract | 2 | 0.009 | 9.47 | 0.023 | 6,972 | 22,548 | 2,990 → 384 | 0 passes, 2,606 simplified |
| ring 0 subtract | 2 | 0.008 | 9.46 | 0.026 | 6,972 | 22,548 | 2,990 → 384 | 0 passes, 2,606 simplified |
| ring 8 subtract | 2 | 0.008 | 9.31 | 0.029 | 6,972 | 22,548 | 2,990 → 384 | 0 passes, 2,606 simplified |
| brick union | 4 | 0.059 | 638.34 | 0.106 | 97,640 | 212,496 | 31,527 → 2,836 | 1 pass, 26,904 simplified, 7 welded, 1 split |
| **Total** | **6 steps** | **0.157** | **724.12** | **0.301** | **272,148** | **435,336** | **peak 31,527** | 6 compute invocations |

- Packing and result conversion are negligible against compute (0.16 ms +
  0.30 ms vs 724 ms across the graph): one packed call per operation with one
  buffer read per result (see `brick-stage-profile`).
- Compute dominates in the final union (638 ms, 31,527 raw triangles, 26,904
  simplified away) — the same attribution as task 3.2. Rust-internal
  BSP/topology/cleanup/simplification/validation substage wall times are not
  separately instrumented (no clock inside the WASM build); the timing split
  is JS packing → one Rust compute call → JS result conversion → external
  validation, and the `repair` counters attribute counts per stage.
- External validation: `analyzeGeometry` 16.8 ms; preview pack 1.8 ms and
  preview worker analysis 23.1 ms (brick result).
- Memory (process deltas per measured graph run, after warm-up; V8/Node):
  RSS +0.4–4.7 MB, heap +37–59 KB, external and arrayBuffers +707 KB per run
  (WASM linear-memory growth). Baseline RSS before the graph ≈ 210 MB.
  Peak WASM-owned geometry is bounded by the 31,527-triangle intermediate at
  the brick union (pack buffers ~98 KB input, ~212 KB output); no intermediate
  mesh crosses the JS boundary.

## Strategy comparison (grouped selected)

One sample per strategy through `debug_csg_reduce` on the same ordered
operands (WASM release, after tasks 4.2/4.3; geometry checked against the
analytic reference in `reduction-strategies.integration.test.ts`).

| Strategy | Brick union peak → final | Brick union ms | Total ms | Volume error vs reference (brick) |
| --- | --- | ---: | ---: | --- |
| sequential | 213,570 → 210,866 | 5,429 | 13,373 | 1.35e-6 relative (≤ 5e-6) |
| **grouped** | **31,527 → 2,836** | **697** | **791** | **5.23e-7 relative (≤ 5e-6)** |
| balanced | 34,398 → 2,928 | 812 | 1,169 | 5.14e-7 relative (≤ 5e-6) |
| interacting | 213,570 → 210,866 | 5,524 | 11,264 | 1.35e-6 relative (≤ 5e-6) |
| intermediate | 16,208 → 2,840 | 724 | 1,078 | 1.10e-6 relative (≤ 5e-6) |

Grouped is the default: it is the fastest and produces the smallest final
mesh. Sequential/interacting leave 210k-triangle results and hit the BSP depth
cap (`bspTruncations = 4`); balanced simplifies to 2,928 triangles; intermediate
cleans at every fold and now simplifies to 2,840 triangles in 1,078 ms (the
BSP sliver pruning stops the earlier sliver-chain growth). All strategies
return defect-free, printable geometry and clean exact-coordinate STL.

## Reproduce

```sh
cargo test --manifest-path crates/ts-csg/Cargo.toml
npm run build:wasm:csg && npm run build:lib
npm test && npm run check:type
npm run test:integration                    # includes brick-stage-profile + strategies + quality
npm run benchmark                           # report: benchmark-report.json (standard-brick fixture)
node bin/tsculpt.cjs compile example/lego.sculpt.ts -f stl -o /tmp/brick.stl
REDUCTION_STRATEGIES=grouped npm run test:integration -- src/integration/reduction-strategies.integration.test.ts
```

