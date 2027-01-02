# Geometry benchmarks

Repeatable measurements for the fixed geometry workloads, so optimization
work can be judged against a baseline instead of estimates. Timings are
wall-clock and machine-dependent (informational only — compare only within
the same environment and report distributions, not single numbers); the
geometry counts and topology metrics in the report are exact.

For comparisons of specific backend candidates, see the [backend optimization evaluation](./geometry-backend-optimizations.md).

## Running

```sh
npm run benchmark
# machine-readable JSON written to ./benchmark-report.json and printed to stdout
# (prefix with --silent, or run `node scripts/benchmark.mjs`, for stdout that is
# JSON only, without the npm banner)
npm run benchmark -- --out /tmp/baseline.json --warm 5
```

Options: `--out <path>` (default `benchmark-report.json`, gitignored),
`--warm <n>` (warmed samples per fixture, default 3), `--cold <n>` (cold
samples, default 1; only `1` is accepted — repeats in the same process are
warmed samples, so `--cold > 1` is rejected rather than mislabelled; use
`--warm` for repeats). The command runs
[src/integration/benchmark.integration.test.ts](https://github.com/emedware/tsculpt/blob/main/src/integration/benchmark.integration.test.ts)
under the real-backend integration config (`npm run test:integration`,
i.e. the real ts-csg WASM backend), via
[scripts/benchmark.mjs](https://github.com/emedware/tsculpt/blob/main/scripts/benchmark.mjs) — once per fixture in a
fresh process (so each fixture's cold group is genuinely process-cold),
then merges the partial reports. It exits non-zero if a run or the
report schema/backend check fails, forwarding the child's stdout/stderr
to stderr in that case. Running the integration file directly instead
runs all fixtures in one process (diagnostic mode only).

## Fixtures

- **`coat-rack-hub-parameter-sequence`** — the **reference** (original)
 hub workload, kept under its original ID: the original pointed hub in
 `src/integration/coat-rack-reference.ts` flattened by the explicit ts-csg
 box subtraction at the sole plane (backend `ts-csg-wasm`), at the fixed
 parameter sequence `{'Socket depth', 'Foot angle from vertical'}` =
 (20, 25), (25, 32), (30, 35). One sample runs the whole sequence.
- **`coat-rack-hub-direct-parameter-sequence`** — the **direct** hub
 workload, now the recast public construction in
 `example/coat-rack.sculpt.ts` (public contours/lofts/frames + shared
 mating-fit resolution; backend `Mesh`) at the same fixed parameter sequence
 as the reference fixture. Each sample times the recast build in
 `evaluateMs`/`packMs`/`analyzeMs` and the paired direct reference hub in
 `baselineEvaluateMs`/`baselinePackMs`/`baselineAnalyzeMs`; the reference baseline is
 verified against its recorded `COAT_RACK_DIRECT_BASELINE` metrics while the
 recast build has independent closed/printable/volume/bounds gates. The
 direct reference source remains benchmark-only comparator material. Reporting
 both fixtures side by side separates the paired constructions for the same
 inputs.
- **`four-cylinder-cut`** — an 80×60×3 plate minus the union of four
 disconnected through-cylinders (r=2, h=3.2, 26 segments at (±30, ±20));
 the ts-csg control fixture.
- **`angled-brackets-direct`** / **`angled-brackets-frame`** — a paired
 direct/public fixture (`add-local-coordinate-frames`): each sample runs
 the tilt-step parameter sequence `[0.3, 0.5, 0.7]` (parameter edits
 within the sample; the final step is measured), placing 12 copies of
 the same 12-triangle bracket at equal sampling per step, either by
 hand-built rotation/translation matrices or through
 `frame({ origin, z, xHint }).place(mesh)`. Before timing is interpreted,
 each build must pass the bounds/volume/winding/topology gates, and it
 is cross-compared (untimed, cached) against the paired build's actual
 geometry — vertex positions, bounds, volume and triangle counts — not
 only against constants. Cold and warmed repeats rerun the identical
 sequence, so their reported geometry must match exactly; this fixture
 does **not** measure preview-cache reuse across slider edits (that
 parity — changing a parameter twice and matching eager evaluation — is
 covered by the unit suite). The report records triangle counts (12 per
 bracket, 144 total) and `booleanCalls` as the *measured* delta of the
 Boolean-subtraction counters (`generalSubtractStats` +
 `planarSubtractStats`) around the timed build, expected 0 for both
 versions. Cold/warmed samples otherwise follow the parity protocol
 below.

- **`planar-face-direct`** / **`planar-face-public`** — a paired
 direct/public fixture (`add-planar-face-with-holes`): each sample runs the
 tilt sequence `[0.3, 0.5, 0.7]` for a 20×12 panel with a 4×4 cutout on the
 plane `z = tilt·x` (a perforated electronics panel). The direct version
 hand-decomposes the panel into 4 strip quads (8 triangles); the public
 version builds the same loops through `planarFace({ outer, holes })` at
 equal sampling. Before timing is interpreted, each build must pass the
 dimensions/area (`224·√(1+tilt²)`), winding (face normals agree with the
 plane normal), boundary (exactly the 8 input segments, open patch) and
 non-manifold gates, and is cross-compared (untimed, cached) against the
 paired build's area, bounds, triangle/vertex counts and boundary-segment
 set by coordinates. The report records triangle counts (8) and
 `booleanCalls` as the *measured* delta of the Boolean-subtraction counters,
 expected 0. These fixtures are intentionally open patches, so they are
 exempt from the blanket `printable` report gate below (their exact
 boundary is 8 edges). Cold/warmed samples follow the parity protocol
 below.

- **`solid-loft-duct-direct`** / **`solid-loft-duct-public`** — a paired
 direct/public fixture (`extend-solid-loft-correspondence`): each sample runs
 the hole-size sequence `[0.8, 1, 1.2]` for a two-channel duct reducer (outer
 square tapering 20 → 16 → 12 sampled at 8 boundary points, two persistent
 square bores). The direct version hand-builds index strips (outer outward,
 bores reversed) and perforated caps via `planarFaceBase`; the public version
 builds the same sections through computed `loftSolid` with bore ids listed
 in swapped order on later sections, at equal sampling. Before timing is
 interpreted, each build must pass the dimensions/volume (analytic frustum
 volume net of both bores), winding (`printable`), boundary (0) and
 non-manifold (0) gates, and is cross-compared (untimed, cached) against the
 paired build's volume, bounds and triangle count. The report records
 triangle counts and `booleanCalls` as the *measured* delta of the
 Boolean-subtraction counters, expected 0 for both. Cold/warmed samples
 follow the parity protocol below.

- **`solid-fillet-rim-direct`** / **`solid-fillet-rim-public`** — a paired direct/public fixture (`extend-solid-fillet-selection`): each sample runs the rim-radius sequence `[1, 2, 3]` (final step measured), filleting only the upper rim loop of a 96-segment diameter-50, height-8 cylinder at equal sampling (`segments: 4`, position seed plus connected-loop expansion), either through the `filletMesh` helper on a concrete cylinder or through the computed facade. Before timing, each build must pass the rim-setback (3 at the final step), bounds, volume (below the straight cylinder), winding, boundary (0) and non-manifold (0) gates, and is cross-compared untimed against the paired build. The report records triangle counts and Boolean calls (measured counter deltas, expected 0). Cold/warmed samples otherwise follow the parity protocol below.

- **`variable-fillet-direct`** / **`variable-fillet-public`** — a paired direct/public fixture (`add-variable-fillets`): each sample runs the tip-radius sequence `[2, 3, 4]` (final step measured) for a 10 × 10 × 10 cube with one vertical feature edge selected and radius stations at distance 0 (radius 1) and distance 10 (tip radius), sampled with `segments: 4`, either through the `filletMesh` helper on a concrete cube or through the computed `Mesh` facade. Before timing, each build must pass the bounds (`-5..5`), endpoint tangent radii (base 1, tip 4), volume (positive and below the source cube), winding, boundary (0) and non-manifold (0) gates, and is cross-compared untimed against the paired build's volume, bounds and counts. The report records triangle counts and Boolean calls (measured counter deltas, expected 0). Cold/warmed samples otherwise follow the parity protocol below.

- **`surface-sewing-direct`** / **`surface-sewing-public`** — a paired direct/public fixture (`add-surface-sewing`): each sample runs the parameter sequence `{side, lidSegments}` = `[{8, 2}, {10, 3}, {12, 4}]` for a cube whose lid edge is subdivided into `lidSegments` segments while the matching front edge stays a single long edge (final step measured). The direct version hand-triangulates the closed cube at equal sampling (`2·lidSegments + 10` triangles, `lidSegments + 7` vertices); the public version builds six independent computed `planarFace` panels and sews them with the computed `sewSurfaces` facade at tolerance `1e-6`, splitting the long front edge and reusing one ordered lid/front seam. Before timing is interpreted, each build must pass the dimensions, volume (`side³`), area (`6·side²`), winding, printability, boundary (0), non-manifold (0) and vertex/triangle-count gates, and is cross-compared untimed against the paired build's volume, area, bounds and counts. The report records triangle counts and `booleanCalls` as the *measured* delta of the Boolean-subtraction counters, expected 0 for both. Cold/warmed samples follow the parity protocol below.

- **`persistent-selection-direct`** / **`persistent-selection-public`** — a paired direct/public fixture (`add-persistent-selection`): an 8-segment cylinder names its upper rim once, then each sample runs the segment sequence `[8, 12, 16]` (final step measured) and resolves that handle on a cylinder constructed at the current sampling, either through `nameSelectionBase`/`resolveSelectionBase` on concrete meshes or through the computed `Mesh` facade (`cylinder(...).select(...)`, `resolveSelection`). Before timing is interpreted, each build must pass the dimensions (radius 20, height 8), boundary (0), non-manifold (0), winding, volume (regular-polygon prism at the final 16-gon), resolved rim edge count (16) and Boolean-call (0) gates, and is cross-compared untimed against the paired build. Cold/warmed samples follow the parity protocol below.

- **`guided-sweep-direct`** / **`guided-sweep-public`** — a paired direct/public fixture (`add-guided-sweep`): each sample runs the twist/taper parameter sequence `{taper, twist}` = `[{0.75, π/3}, {1, π/6}, {1.25, 0}]` for a tapered rectangular profile swept along a 12-unit straight path with a guide rail offset 4 toward +X and anchor `[2, 0]` (6 segments, final step measured). The direct version hand-places the profile rings and triangulates the strips/caps at equal sampling; the public version builds the same sweep through the computed `guidedSweep` facade with parallel transport, projected guide-anchor alignment and interpolated profile/twist stations. Before timing is interpreted, each build must pass the final dimensions (5 × 2 × 12), volume (108), surface area (174.04165 = 126 + 4√(12² + 0.5²)), winding, printability, boundary (0), non-manifold (0) and vertex/triangle-count gates, and is cross-compared untimed against the paired build's volume, area, bounds and counts. The report records triangle counts and `booleanCalls` as the *measured* delta of the Boolean-subtraction counters, expected 0 for both. Cold/warmed samples follow the parity protocol below.

- **`surface-patch-direct`** / **`surface-patch-public`** — a paired direct/public fixture (`add-surface-patches`): each sample runs the lift sequence `[2, 4, 6]` (final step measured) for a four-boundary patch whose 10 × 8 boundary network forms the tilted plane `z = lift·y/8`, sampled on a 4 × 4 grid (25 vertices, 32 triangles). The direct version hand-builds the equal-sampling transfinite grid and diagonal pattern; the public version builds the same named boundary network through the computed `surfacePatch` facade with locked boundary samples. Before timing is interpreted, each build must pass the final dimensions (10 × 8 × 6), surface area (100 = 10·√(8² + 6²)), winding (face normals agree with the plane normal), boundary incidence (16 open-patch edges), non-manifold (0) and vertex/triangle-count gates, and is cross-compared untimed against the paired build's area, bounds, counts and boundary segments by coordinates. The report records triangle counts and `booleanCalls` as the *measured* delta of the Boolean-subtraction counters, expected 0 for both. These fixtures are intentionally open patches, so they are exempt from the blanket `printable` report gate (their exact boundary is 16 edges). Cold/warmed samples follow the parity protocol below.
- **`nurbs-surface-direct`** / **`nurbs-surface-public`** — a paired direct/public fixture (`add-nurbs-surfaces`): each sample runs the lift sequence `[2, 4, 6]` (final step measured) for a rational quadratic quarter circle (controls `(1, 0)`, `(1, 1)`, `(0, 1)`, middle weight `√0.5`) swept vertically over a linear v span, sampled at equal 8 × 4 stations (45 vertices, 64 triangles). The direct version hand-evaluates the homogeneous rational quadratic formula and linear z sweep; the public version builds the same control net, knots, weights and explicit segments through the computed `nurbsSurface` facade. Before timing is interpreted, each build must pass the final dimensions (1 × 1 × 6), unit sampled radii, outward face winding, boundary incidence (24 open-patch edges), non-manifold (0) and vertex/triangle-count gates, and is cross-compared untimed against the paired build's area, bounds, counts and boundary segments by coordinates. The report records triangle counts and `booleanCalls` as the *measured* delta of the Boolean-subtraction counters, expected 0 for both. These fixtures are intentionally open patches, so they are exempt from the blanket `printable` report gate (their exact boundary is 24 edges). Cold/warmed samples follow the parity protocol below.

- **`wall-draft-direct`** / **`wall-draft-public`** — a paired direct/public fixture (`add-wall-draft`): each sample runs the draft-angle sequence `[3, 5, 7]` degrees (final step measured) for a 20 × 20 × 20 box (`z` in `[0, 20]`) whose selected `+x` wall tilts about the bottom neutral plane `z = 0` along `+z`, moving the `+x` top edge inward by `20·tan(angle)`. The direct version hand-builds the equal-sampling 8-vertex/12-triangle closed box with the moved top edge; the public version selects the `+x` wall face through the computed `Mesh` facade and calls the computed `draftWalls` facade. Before timing is interpreted, each build must pass the final dimensions (20 × 20 × 20 with the neutral edge fixed at `x = 10` and opposite edge at `x = 10 − 20·tan(7°)`), trapezoid volume, boundary (0), non-manifold (0), winding, printability and vertex/triangle-count (8/12) gates, and is cross-compared untimed against the paired build's volume, bounds and counts. The report records triangle counts and `booleanCalls` as the *measured* delta of the Boolean-subtraction counters, expected 0 for both. Cold/warmed samples follow the parity protocol below.

- **`solid-deformation-direct`** / **`solid-deformation-public`** — a paired direct/public fixture (`add-solid-deformation`): each sample runs the custom-map taper sequence `[0.25, 0.375, 0.5]` (final step measured) for an 8 × 4 × 20 closed bar (`x` in `[−4, 4]`, `y` in `[−2, 2]`, `z` in `[0, 20]`) whose width tapers linearly with the active axial parameter (`x · (1 − taper · z/20)`). The direct version hand-builds the equal-sampling 8-vertex/12-triangle closed bar with the tapered top corners; the public version builds the same box through the computed `box` facade and applies the custom map through the computed `deformSolid` facade. Before timing is interpreted, each build must pass the final dimensions (8 × 4 × 20 bounds with top width 4, fixed base corners and top corners at `x = ±2`), analytic volume (`480`), boundary incidence (0), non-manifold (0), winding, printability and vertex/triangle-count (8/12) gates, and is cross-compared untimed against the paired build's volume, bounds and counts. The report records triangle counts and `booleanCalls` as the *measured* delta of the Boolean-subtraction counters, expected 0 for both. Cold/warmed samples follow the parity protocol below.

- **`geometric-constraints-direct`** / **`geometric-constraints-public`** — a paired direct/public fixture (`add-geometric-constraints`): each sample runs the shaft diameter sequence `[8, 10, 14]` (final step measured) for a 32-segment shaft (height 20) inside a concentric sleeve tube (height 12, inner radius `shaftR + 2`, outer radius `inner + 3`). The direct version constructs the concrete `tube` and `cylinder` at equal sampling directly from the diameter sequence; the public version evaluates the same sequence through the computed `solveConstraints` facade (center alignment, concentricity, diameter, radial gap and wall constraints) and builds the meshes through the computed `tube` and `cylinder` facades. Before timing is interpreted, each build must pass the final dimensions (shaft radius 7, bore 9, outer 12, bounds `x/y` in `[−12, 12]`, `z` in `[−10, 10]`), analytic 32-gon volume, boundary incidence (0), non-manifold (0), winding, printability and vertex/triangle-count (194/384) gates, and is cross-compared untimed against the paired build's volume, bounds and counts. The report records triangle counts and `booleanCalls` as the *measured* delta of the Boolean-subtraction counters, expected 0 for both. Cold/warmed samples follow the parity protocol below.

- **`target-extrusion-direct`** / **`target-extrusion-public`** — a paired direct/public fixture (`add-target-extrusion`): each sample runs the height sequence `[10, 12, 14]` (final step measured) for an 8 × 8 square profile at `z = 0` extruded along `+z` toward the inclined reference plane `z = height + 0.25·x` with a signed `-2` mm setback. The direct version hand-builds the equal-sampling 8-vertex/12-triangle closed prism with cap corners at `z = height ± 1 − 2`; the public version builds a small inclined `planarFace` owner, selects its face through the computed `Mesh` facade and calls the computed `extrudeToTarget` facade with the infinite supporting plane. Before timing is interpreted, each build must pass the final dimensions (`8 × 8 × 13` with cap corners at `z = 11` and `z = 13`), volume (`768`), boundary (0), non-manifold (0), winding, printability and vertex/triangle-count (8/12) gates, and is cross-compared untimed against the paired build's volume, bounds and counts. The report records triangle counts and `booleanCalls` as the *measured* delta of the Boolean-subtraction counters, expected 0 for both. Cold/warmed samples follow the parity protocol below.

- **`local-mesh-edit-direct`** / **`local-mesh-edit-public`** — a paired direct/public fixture (`add-local-mesh-edits`): a 30 × 8 × 2 plate split into three 10 × 8 tiles with one square through-pocket each; each sample runs the edited tile-0 pocket-size sequence `[3, 4, 5]` (final step measured) while the two remote pockets stay size `2`. The direct version hand-builds the full plate at equal sampling for each step; the public version builds a base plate once, selects tile 0 with a computed persistent face selection and calls the computed `localMeshEdit` facade to replace only that tile's top/bottom annuli and pocket wall against locked outer boundary edges, asserting a local scope and preserved remote selection. Before timing is interpreted, each build must pass the final dimensions (30 × 8 × 2), analytic volume (`414`, from `30·8·2 − (5² + 2·2²)·2`), winding, printability, boundary (0), non-manifold (0), vertex/triangle-count and local-region gates, and is cross-compared untimed against the paired build's volume, bounds, counts and topology. The public build first runs a deterministic scaling gate that doubles the remote tile count (3 → 6) and asserts the measured local edit work (dirty faces, patch faces, dependency faces, edit calls, expansion count and scope) stays unchanged while unrelated host faces grow. The report records triangle counts and `booleanCalls` as the *measured* delta of the Boolean-subtraction counters, expected 0 for both. Cold/warmed samples follow the parity protocol below.

- **`feature-pattern-direct`** / **`feature-pattern-public`** — a paired direct/public fixture (`add-feature-patterns`): each sample runs the hole-diameter sequence `[2, 2.5, 3]` (final step measured) for a 40 × 20 × 4 plate with six hole sites along a top-face curve, site three excluded before validation and five 24-segment through holes cut inward along the top normal. The direct version builds explicit inward frames on the curve and calls `holesMesh`; the public version uses the computed `featurePattern` facade with curve arc-length sampling, stable site ids and `exclude: ['site-3']`. Before timing is interpreted, each build must pass the final dimensions (40 × 20 × 4), analytic 24-gon volume (`3060.2377`, from `40·20·4 − 5·area₂₄(d₃)·4`), winding, printability, boundary (0), non-manifold (0), vertex/triangle-count (248/512), and stable `site-1,site-2,site-4,site-5,site-6` order gates, and is cross-compared untimed against the paired build's volume, bounds, counts and topology. The report records triangle counts and `booleanCalls` as the *measured* delta of the Boolean-subtraction counters, expected 0 for both (independent planar cuts take the batched direct path). Cold/warmed samples follow the parity protocol below.

- **`branching-loft-direct`** / **`branching-loft-public`** — a paired direct/public fixture (`add-branching-lofts`): each sample runs the cavity-diameter sequence `[2, 4, 6]` (final step measured) for a 20 × 20 × 24 solid with two `d×d×4` interior cavities (final `6×6×4`) started at z = 4/16 and stopped at z = 8/20, using explicit `hole-start`/`hole-stop` events keyed by loop ids. The direct version hand-builds the equal-sampling walls and caps (44 vertices, 76 triangles); the public version builds the same sections through the computed `loftSolid` facade. Before timing is interpreted, each build must pass the final dimensions (20 × 20 × 24), volume (`20·20·24 − 2·6²·4`), winding, printability, boundary (0), non-manifold (0) and vertex/triangle-count gates, and is cross-compared untimed against the paired build's volume, bounds and counts. The report records triangle counts and `booleanCalls` as the *measured* delta of the Boolean-subtraction counters, expected 0 for both. Cold/warmed samples follow the parity protocol below.

- **`standard-brick`** — the standard 48-segment 4×2 brick from `example/lego.sculpt.ts` (31.8 × 15.8 × 9.6 mm body, eight r = 2.4 mm studs on the 8 mm pitch with 0.5 mm overlap, 1.2 mm walls and 1 mm roof forming a 29.4 × 13.4 × 8.6 mm cavity, three ring tubes built as outer-minus-inner cylinder pairs at x = −8, 0, 8). Each sample computes the fixture graph from `src/integration/standard-brick-fixture.ts` once (nine-operand stud union, cavity subtraction, ring subtractions, four-operand union). Before timing is interpreted, the result must stay within the 5,000-triangle ceiling, be printable with zero boundary/non-manifold edges, and match the analytic 48-gon reference in volume (5e-6 relative) and area (1e-5 relative); the exact-coordinate binary STL must have no bad edges, same-direction edges or degenerate triangles. Cold/warmed samples follow the parity protocol below.

For each fixture the report separates **cold** samples (first run in that
fixture's own benchmark process, DI/WASM init still in flight) from
**warmed** repeats, and breaks each
sample into stages: `evaluateMs`/`computeMs` (construction + CSG compute),
`packMs` (materialising vertex/face arrays, the pack/transfer proxy), and
`analyzeMs` (geometry statistics).

## Report schema (version 1)

```jsonc
{
  "schemaVersion": 1,
  "generatedAt": "<ISO timestamp>",
  "environment": { "node": "...", "platform": "...", "arch": "...", "cpus": 0 },
  "backend": "ts-csg-wasm",   // first (reference) fixture's backend, kept for schema-1 compat
  "backends": ["Mesh", "ts-csg-wasm"],   // every fixture backend actually used
  "fixtures": [
    {
      "id": "coat-rack-hub-parameter-sequence",
      "description": "...",
      "parameters": { /* fixed fixture parameters */ },
      "groups": [
        {
          "kind": "cold" | "warm",
          "samples": 0,
          "totalMs": { "count": 0, "minMs": 0, "maxMs": 0, "meanMs": 0, "medianMs": 0, "p95Ms": 0 },
          "stagesMs": { "evaluateMs": { /* same summary shape */ } },
          "geometry": {
            "backend": "ts-csg-wasm",   // per-fixture label: ts-csg-wasm (reference/four-cylinder) or Mesh (direct hub)
            "vertices": 0, "triangles": 0, "volume": 0, "area": 0,
            "expectedVolume": 0, "volumeError": 0,          // four-cylinder only
            "boundaryEdges": 0, "nonManifoldEdges": 0,      // open/non-manifold edges
            "printability": "printable"
          }
        }
      ]
    }
  ]
}
```

Backend/storage optimization candidates (VectorMap keys, batched ts-math
WASM, extrusion fallback) are evaluated separately, with measured
adopt/reject decisions, in
[geometry-backend-optimizations.md](geometry-backend-optimizations.md)
(`npm run benchmark:backends`).

## Preview-update latency (Chromium, streamline-preview-updates)

Interactive preview timings are wall-clock and machine-dependent; treat them
as distributions, not absolutes. EntryViewer emits `performance.mark`s so a
Chromium trace separates the phases of an edit:

| Mark | Meaning |
| --- | --- |
| `tsculpt:preview-queued` | Edit resolved and submitted to the per-viewer queue (at most one running + one pending; idle dispatch is immediate) |
| `tsculpt:preview-cog` | The 100 ms delayed cog actually appeared (continuous-wait deadline) |
| `tsculpt:preview-geometry` | Worker geometry returned and was delivered to the Viewer (statistics are deferred to a separate analysis worker after this point) |
| `tsculpt:preview-frame` | First updated frame presented (double rAF after geometry) |

Queue time is `preview-cog`/`preview-geometry` minus `preview-queued` for the
same edit; worker time is queued→geometry when the queue was idle. Reproduce
with `npx playwright test --config=e2e/playwright.config.ts
e2e/preview-pipeline.spec.ts` (the rapid-edit test asserts the marks exist)
and inspect `performance.getEntriesByType('mark')` in DevTools.

Pre-change baseline (hub edits in Chromium, observed before this work):
startup submitted **two** renders (bare globals, then resolved defaults), the
cog showed for **836 ms** on one hub edit and **1,664 ms** on two quick edits
(each edit posted its own render job, and synchronous pack analysis delayed
geometry).

Post-change check on the small `export-fixture` box (dev server, Chromium):
startup queued exactly **one** render (queued→geometry ≈35 ms, →frame
≈113 ms from the queued mark); a single Width edit queued→geometry ≈25 ms
with **no cog mark** (settled before the 100 ms delay). Hub-scale numbers
depend on geometry cost; the queue/cog/frame separation above is what to
compare on larger entries.

Direct-sole hub check (construct-coat-rack-sole-directly, Chromium trace
over 30 warmed depth/angle edits on `/module/coat-rack`, marks paired
sequentially queued→geometry→frame; n=29 paired edits, repeat runs similar):
edit-to-updated-frame (queued→frame) **median ≈46 ms, p95 ≈57 ms** — under
the sub-50 ms median target on a dev workstation (the CI e2e budget is
75 ms: shared runners measure ≈65 ms median). Breakdown: queued→geometry median ≈15 ms
(worker construction for the direct hub; the ts-csg box subtraction that
previously dominated this stage is gone), geometry→frame median ≈33 ms.
No cog mark appeared. The remaining delay is frame presentation — the
double-rAF after geometry delivery (≈2×16.7 ms at 60 fps) plus render —
not geometry or Boolean work; statistics are already deferred off this
path. Timings are machine-dependent.

## Correctness gate

The benchmark asserts correctness before reporting, so a faster invalid
result cannot be mistaken for an improvement: every **closed-solid**
fixture must have 0 boundary (open) edges and 0 non-manifold edges (the
hub gate applies to **every** parameter state in the sequence, not just
the last, for both the reference and direct hub fixtures), the hub volume
must be positive at every state, the four-cylinder volume must be within
1 mm³ of the analytic value for the 26-gon bores, and each fixture/group
must report its expected
backend label — `ts-csg-wasm` for the reference hub and four-cylinder
control (no JSCAD fallback, and a future accelerated adapter must not mask
the baseline by relabelling the reference), `Mesh` for the direct hub
(proving no Boolean ran). Geometry counts must also be identical between
the cold and warmed groups.

The `planar-face-direct` / `planar-face-public` fixtures are exempt from
the 0-boundary gate because they build **open** planar patches by design:
their exact gate is 8 boundary edges (4 outer + 4 hole segments), 0
non-manifold edges, and `area` (reported per group in the schema above)
matching the analytic outer-minus-hole area, cross-compared between the
direct and public builds.

Direct-vs-reference equivalence is asserted in
`src/integration/csg.integration.test.ts` ('direct hub matches reference
sole construction'): zero Boolean calls (subtract/union/intersect spies),
closed oriented edge incidences (every directed edge exactly once with its
opposite — independent of triangle order), sole plane, blind socket stops
and mouth rims, bounds within 0.05 mm and volume within 0.1%. Observed
agreement is tighter: identical volume to 2 d.p. at all three states —
default 313,433.02 mm³, min (20, 25) 261,582.74 mm³, max (30, 35)
366,813.36 mm³. The reference regression ('hub box truncation
(reference ts-csg) is closed') still runs the real subtraction and must
report the `CsgResultMesh` backend.

Representative warmed timings from the same run (machine-dependent;
whole 3-state sequence per sample): reference `evaluateMs` median ≈927 ms
vs direct ≈24 ms, i.e. the box subtraction dominated the original hub edit
cost; the direct total (evaluate+pack+analyze) median was ≈50 ms per
3-edit sequence.

## Planar boolean cuts (accelerate-planar-boolean-cuts)

The pointed hub truncated by its spanning sole box can be computed three
ways: an explicit capped plane cut (`hub.cutByPlane(v3(0,0,1), v3(0,0,-flatZ))`),
`subtract3` (which classifies the proven spanning-box cut and runs the whole
subtraction in one packed Rust `csg_reduce` call, where Rust `csg_difference`
applies its planar truncation cap), and forced general ts-csg
(`generalSubtract3`, the reference route). The timings below were
recorded for the operation-only dispatch before the packed single-call
rewrite (hub and cutter prebuilt, WASM warmed), medians of warmed repeats on
this machine — machine-dependent, compare only within the same environment:

| Path | Node median | Chromium median |
| --- | --- | --- |
| Explicit `cutByPlane` | ≈34 ms (n=9, 26–42 ms) | ≈17 ms (n=5, 16–30 ms) |
| Accelerated subtraction dispatch | ≈33 ms (n=9, 31–51 ms) | ≈24 ms (n=5, 20–37 ms) |
| Forced general ts-csg subtraction | ≈285 ms (n=9, 280–304 ms) | ≈786 ms (n=5, 773–788 ms) |

Topology/geometry checks for the accelerated result (asserted in
`src/integration/planar-cut.integration.test.ts`): 4,126 vertices /
8,248 triangles, volume 313,433.02 mm³ matching forced general CSG to
better than 1e-6 relative, 0 boundary edges, 0 non-manifold edges,
printable, sole faces in the plane `z = -flatZ`, and every blind socket
stop present as a vertex. `subtract3` always makes one packed `csg_reduce`
call — there is no TypeScript plane-cut shortcut — and
`planarSubtractStats.accelerated` counts strictly proven spanning-box proofs
classified by the adapter. Rust performs the planar truncation and validates
closure inside that same call; partial coverage, coplanar/ambiguous contact,
impostor boxes and cuts whose cap is not closed fall back to the general
kernel there, and the reference baseline keeps bound to
`generalSubtract3`.

## Standard brick boolean reduction

The `optimize-boolean-performance` change routes public booleans through one
packed `csg_reduce` call with Rust repair/simplification. Measured on the
reference machine (Intel Core i9-12900, Linux x86_64, Node v26.13.1; wasm-pack
release build; 3 samples after one warm-up for the graph, 5 fresh CLI
processes, 3 fresh headless Chromium runs against the Vite dev server):

| Stage | Baseline (9b3f502) | After |
| --- | ---: | ---: |
| Batched stud union, triangles | 148,352 | 1,634 |
| Cavity subtraction, triangles | 149,330 | 1,636 |
| Ring subtraction, triangles | 2,990 / 2,990 / 1,000 | 384 / 384 / 384 |
| Complete brick, triangles | (cleanup stopped after 6 m 41 s) | 2,836 |
| Complete brick volume / area | 2,036.802151 mm³ / 3,480.546316 mm² (reference) | 2,036.803215 mm³ / 3,480.5527 mm² |
| Cold CLI (`tsculpt compile ... -f stl`) | 6 m 41 s timeout | 1.41 s median |
| Preview with analysis (`/module/lego`) | — | 1.24 s median |

The six-step graph makes six packed calls (129 KB packed input, 131 KB output
across the graph), peaking at 31,527 raw triangles in the final union before
Rust simplification. `analyzeGeometry` validation of the 2,836-triangle result
takes 16.8 ms. The brick stays watertight, manifold, printable and matches the
analytic volume to 5.2e-7 relative; budgets are cold CLI ≤ 2 s and preview
with analysis ≤ 5 s. Full per-step counts, byte, invocation, memory and
strategy tables are in the change's `stage-profile.md`. The transfer totals here include subsequent vertex compaction.

## Current rack responsiveness

Measure warmed socket-depth and foot-angle edits on the current mounted rack in the viewer. Pair each queued edit with its first matching displayed frame. Record the revision, browser, machine, backend, edit sequence, sample count, median and p95. The median target is below 50 ms. Check the current socket dimensions, calibrated fits and closed printable parts. Use the same geometry, sampling and validation when comparing candidate implementations. Repeat the measurement when the rack design changes.

### Current viewer measurement

- **Revision:** `695decd` plus the `add-integration-demos` working tree (2026-12-31).
- **Browser:** Playwright headless Chromium `161.0.8219.4`.
- **Machine:** Linux container (local development host).
- **Backend:** `ts-csg-wasm` for feature cuts; mounted preview construction otherwise uses composed Mesh geometry.
- **Entry and edit sequence:** `/module/coat-rack` default mounted rack; 6 warm-up keyboard slider edits, then 30 measured edits alternating **Socket depth** (`25 ↔ 26`) and **Foot angle from vertical** (`32 ↔ 33`).
- **Samples:** 30 paired queued-edit → first matching displayed-frame durations per run, cleared marks after warm-up.
- **Result (three consecutive runs):** median **44.7 / 45.2 / 45.3 ms**, p95 **45.9 / 46.2 / 46.2 ms** (geometry mark ~12.5–12.9 ms, frame mark ~32.3–32.5 ms).
- **Verification:** the measured mounted rack remains watertight, manifold and printable in the viewer status; the integration suite verifies socket dimensions, calibrated fits and closed printable parts. Median is below the 50 ms target.

An earlier comparison used 30 alternating fresh-process pairs. Median evaluation times in milliseconds for the three-state hub sequence were:

| Workload | Cold | Warm |
|---|---:|---:|
| Boolean reference hub | 143.6 | 106.2 |
| Public mating-fit hub | 192.5 | 149.8 |
| Direct reference hub | 35.0 | 26.1 |

The public hub exceeded the direct reference hub by a paired warm median of 124.0 ms (95% bootstrap interval 121.7–125.2 ms) and the Boolean reference hub by 42.9 ms (40.6–44.6 ms). This run failed the former parity criterion. The hub designs differ, and these sequence timings cover evaluation only. Current rack acceptance uses the viewer measurement above.

## Parity protocol

For equivalent workloads, match geometry, sampling, dimensions, cross sections, volume and topology before comparing speed.

Run paired alternating trials on the same machine and backend, at least 30 pairs per workload. Report cold and warm median and p95 separately, plus triangle counts and Boolean calls. Target parity or better. Investigate any slowdown and block completion if a paired 95% bootstrap interval for the median difference lies entirely above zero. Repeat noisy results with more trials. Keep wall-clock measurements out of cross-machine CI assertions.
