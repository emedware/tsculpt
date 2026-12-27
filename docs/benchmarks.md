# Geometry benchmarks

Repeatable measurements for the fixed geometry workloads, so optimization
work can be judged against a baseline instead of estimates. Timings are
wall-clock and machine-dependent (informational only — compare only within
the same environment and report distributions, not single numbers); the
geometry counts and topology metrics in the report are exact.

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
[src/integration/benchmark.integration.test.ts](../src/integration/benchmark.integration.test.ts)
under the real-backend integration config (`npm run test:integration`,
i.e. the real ts-csg WASM backend), via
[scripts/benchmark.mjs](../scripts/benchmark.mjs) — once per fixture in a
fresh process (so each fixture's cold group is genuinely process-cold),
then merges the partial reports. It exits non-zero if a run or the
report schema/backend check fails, forwarding the child's stdout/stderr
to stderr in that case. Running the integration file directly instead
runs both fixtures in one process (diagnostic mode only).

## Fixtures

- **`coat-rack-hub-parameter-sequence`** — the default export of
  `example/coat-rack.sculpt.ts` (`hangerHub`) at the fixed parameter
  sequence `{'Socket depth', 'Foot angle from vertical'}` =
  (20, 25), (25, 32), (30, 35). One sample runs the whole sequence.
- **`four-cylinder-cut`** — an 80×60×3 plate minus the union of four
  disconnected through-cylinders (r=2, h=3.2, 26 segments at (±30, ±20)).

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
  "backend": "ts-csg-wasm",
  "backends": ["ts-csg-wasm"],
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
            "backend": "ts-csg-wasm",
            "vertices": 0, "triangles": 0, "volume": 0,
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

## Correctness gate

The benchmark asserts correctness before reporting, so a faster invalid
result cannot be mistaken for an improvement: both fixtures must have
0 boundary (open) edges and 0 non-manifold edges (the hub gate applies to
**every** parameter state in the sequence, not just the last), the hub
volume must be positive at every state, the four-cylinder volume must be
within 1 mm³ of the analytic value for the 26-gon bores, and every
fixture/group must report backend `ts-csg-wasm` (no JSCAD fallback).
Geometry counts must also be identical between the cold and warmed groups.
