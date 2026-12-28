# Tasks

## 1. Baseline and benchmark fixture

- [ ] 1.1 Profile per-step face counts and timings on the 48-segment brick (body + studs, cavity subtraction, ring unions) and record the baseline; verify the numbers against the current measurement (160,652 stud-union faces, 250,766 pre-cleanup faces, ~8.3 s CLI compile).
- [ ] 1.2 Add a boolean-heavy brick fixture to `src/integration/benchmark.integration.test.ts` and its fixture list in `scripts/benchmark.mjs` reporting triangle count, closed-topology metrics, bounds/volume equivalence and cold/warm timings; verify `npm run benchmark` produces the report entry.
- [ ] 1.3 Document the new workload and measured baseline in `press/docs/benchmarks.md` (and `press/zh-Hans/docs/benchmarks.md` or translationPending marker); verify with `npm --prefix press run check:docs`.

## 2. Reduction and coplanar merging

- [ ] 2.1 Implement and validate a coplanar-fragment merge pass (rewrite or harden `src/algorithms/merge-coplanar.ts`) with plane grouping, boundary/hole retriangulation preserving exact vertices, closed-manifold validation and fallback; verify unit tests on coplanar fragments, holes and concave faces preserve geometry and topology.
- [ ] 2.2 Optimize `booleanReduce` in `src/algorithms/ts-csg.ts`: concatenate strictly disjoint operand bounds, evaluate grouped/balanced reduction and avoid re-splitting accumulated meshes; verify geometry-equivalence tests against sequential CSG with matching bounds, volume within tolerance and printable output.
- [ ] 2.3 Add face-count regression bounds for the brick (target ≤ 5,000 triangles) and deterministic repeat-run checks; verify the brick compile/preview targets (≤ 2 s CLI and ≤ 5 s preview+analysis on the reference machine) and that the printability tests from `fix-boolean-mesh-quality` still pass.
- [ ] 2.4 Update boolean guidance in `press/docs/solid-booleans.md` (and zh-Hans/translationPending) and `skills/tsculpt-csg/SKILL.md` if any user-visible limitation or guidance changes; verify with `npm --prefix press run check:docs` and `npm run test:skills`.

## 3. Docs, skills and demo check

- [ ] 3.1 No new demo row is required (no new public operation); confirm the existing `plate` demo mapped to `solid-booleans` still passes with `npm --prefix press run check:demos`.
- [ ] 3.2 Run `npm run check:type`, `npm test`, `npm run test:integration` and `npm run benchmark`; record the before/after face count and timings in the benchmark report and update `openspec/missing.md` / `openspec/debt.md` entries; verify with `npm --prefix press run check:docs`.

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.
