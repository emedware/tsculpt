# Geometry backend optimization evaluation

Measured decisions for the `evaluate-geometry-backend-optimizations` change.
Reproduce with:

```sh
node scripts/benchmark-backend-optimizations.mjs            # full, ~131k-point corpus
node scripts/benchmark-backend-optimizations.mjs --quick    # smoke run
npm run benchmark:backends -- --out /tmp/backend-opt.json   # same, via npm
```

Timings are wall-clock and machine-dependent (report below: Node v26.13.1,
linux x64, 24 CPUs); equivalence results are exact. The harness measures
whole operations including marshaling/call overhead — per-call WASM rows
include the JS→WASM crossing and result allocation; the VectorMap rows
include key construction and map insertion. Each benchmark runs a fixed
number of timed runs with no hidden warm-up: the first timed run is
reported as `firstRunMs` (it carries JIT cost for that workload, but the
process has already run others, so it is **not** a process-cold sample and
no cold claim is made) and is included in the stats (`count` always equals
the timed-run count). The harness exits non-zero if any equivalence check
fails (transform tolerance 1e-4, normalize 1e-5, extrusion volume 1e-3 /
bounds 1e-6 — see §2–3), or if a **present** WASM artifact fails to
import/instantiate. A genuinely missing artifact is recorded as
`availability: "absent"` and is non-fatal.

## 1. VectorMap keys — ADOPTED nested numeric keys

Current (pre-change): string key `` `${qx},${qy},${qz}` `` over quantized
coordinates `Math.round(c / 1e-6)`. Prototypes measured against it on a
131,075-point corpus (107,875 unique vectors; duplicates, same/next-cell
neighbours, negatives, -0, and large coordinates), asserting identical
indices and identical stored vectors:

| Candidate | Median ms (final run) | vs string |
|---|---|---|
| string (pre-change baseline) | 41.1 | — |
| nested numeric `Map<qx, Map<qy, Map<qz, i>>>` (adopted) | 36.6 | ~10–25% faster across runs |
| single-number packed (17 bits/axis) + string fallback | 42.9 | ~equal |

**Decision:** adopt the nested numeric map in `src/core/optimizations.ts`
(same quantized semantics: `Map` SameValueZero merges -0/0 as the string
key did; no packing range limit wherever `q = round(c/1e-6)` stays finite.
Beyond |coord| ≳ 1.8e302, `c/epsilon` overflows to ±Infinity and distinct
coordinates collapse onto the Infinity key — identical to the retired
string key's behaviour there). The packed prototype is rejected: 51
usable bits over 3 axes leaves only ±0.066 units of fast range at
epsilon 1e-6, so essentially every real coordinate takes the string
fallback. Equivalence is pinned by unit tests in
`src/core/optimizations.test.ts` (cell merging, -0/0, large-coordinate
distinctness) and the harness's corpus check.

**Memory trade-off.** The nested index adds a map per distinct `qx`
and per distinct `(qx, qy)` pair. In one full run on Node 26.13.1,
the nested prototype retained about 483 bytes per unique vector versus
165 for both alternatives. These figures include the prototype's vector
arrays. Meshes with more shared prefixes may use less index space.

Run `node --expose-gc scripts/benchmark-backend-optimizations.mjs` to
populate `vectorMap.heap`. The probe measures the change in heap usage
between forced collections while keeping the populated map live.
`gcMs` times the second collection across the whole process. Both metrics
vary between runs and are collected separately from throughput samples.

## 2. Batched Math WASM — DO NOT INTEGRATE (per-call or slice-batched)

Real ts-math WASM (`public/ts-math-wasm`) over 100,000 vertices. The
harness now *gates* on equivalence (failing the run otherwise): transform
max abs diff 7.6e-6 vs tolerance 1e-4 (1,024 sampled vertices), normalize
max abs diff ~9.8e-8 vs tolerance 1e-5 (same sample plus the zero vector,
where Rust and JS both return [0,0,0]).

| Workload | JS loop median | WASM per-call (current API) median |
|---|---|---|
| 4×4 transform | 0.23 ms | 10.6 ms (~46× slower) |
| normalize | 2.19 ms | 6.57 ms (~3× slower) |

A temporary batched Rust prototype (`transform_vectors(&[f32], &[f32])`,
built to a scratch dir, measured, then reverted — not shipped) took
2.68 ms per 100k vertices including the JS-side reduce over its output,
and 0.66 ms excluding the reduce: still slower than the 0.23 ms JS loop,
because wasm-bindgen slice arguments/results copy the whole buffer in and
out. **Decision:** do not wire ts-math into transforms/normals/smoothing.
Plain JS whole-loops are faster at every measured shape, so the current
JS paths stand. Revisit only with a zero-copy design (exported memory /
raw pointers), and only if profiling shows these loops hot — the
end-to-end benchmark (`npm run benchmark`) shows no such hotspot.
The harness re-measures a real batched export automatically if one ever
appears in the built artifact; until then the JS loop row is the batch
compute floor (proxy), labelled as such in the JSON report.

## 3. Extrusion JS fallback — RETAIN

2,000-sample square sweep. The harness builds the real geometry on both
paths — WASM via `extrude_wasm`, JS via a sweep mirroring
`src/core/types/extrusion.ts` using the **adopted** nested-numeric
VectorMap — and gates on equivalence (counts, signed volume, bounds):
both produce 8,000 vertices / 15,996 faces, signed volume 1.0, identical
bounds (±0.5, ±0.5, [0,1]). The tolerance comparison uses the **unrounded**
stats (rounding to 3 decimals is applied only to the reported copy):
unrounded volume diff ≈1.4e-13 and bounds diff 0, well inside the
1e-3 / 1e-6 tolerances.

| Path | Median (final run) |
|---|---|
| ts-extrude WASM (real, raw sweep) | 0.85 ms |
| JS fallback equivalent (full geometry) | 0.76 ms |

At this size the two are on par (the earlier ~2× WASM advantage was
measured against a count-only JS sweep on the retired string key and is
superseded). Retention therefore rests on availability, not speed: the
JS fallback in `src/core/types/extrusion.ts` is the only path when the
WASM module is unavailable (missing artifact, worker/browser load
failure) — removing it would turn a degraded compile into a failed one.
**Decision: retain**, with its visible diagnostic
(`console.warn('WASM extrusion failed, falling back to JS:', error)`).
The failure path is exercised on every fast-suite run by
`src/core/types/extrusion.test.ts` ("falls back to the JS sweep when the
WASM extruder is unavailable"), which asserts the warning and the exact
unit-cube result; the integration suite asserts the WASM path is taken
when the artifact is present and never silently falls back there.

## 4. Dead helpers

- `src/client/lib/shared-memory.ts` — **removed**. Zero references in
  src/scripts/build config; superseded by the worker-owned transfer
  buffers from the preview-pipeline work, and SharedArrayBuffer needs
  COOP/COEP headers the app does not otherwise require.
- `src/algorithms/merge-coplanar.ts` (453 lines, zero references) —
  **retained for now**, deliberately: it is a working post-CSG coplanar
  merger whose natural consumer is the queued
  `accelerate-planar-boolean-cuts` evaluation. Follow-up: if that change
  does not integrate it, delete it then (and its earcut dependency path
  stays used elsewhere regardless).

## Deferred without measured need

SAB/pooling/LOD stay deferred (see the archived preview-pipeline design);
lazy Clipper2 was already covered elsewhere. No follow-up is opened for
them by this evaluation.

## Verification commands

```sh
node scripts/benchmark-backend-optimizations.mjs --out /tmp/backend-opt.json
npx vitest run src/core/optimizations.test.ts src/core/types/extrusion.test.ts
npm test                      # fast facade suite (no WASM needed)
npm run test:integration -- src/integration/extrusion.integration.test.ts src/integration/math.integration.test.ts
```
