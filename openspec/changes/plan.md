I analyzed `docs/missing.md` against the current code (core types, computed facades, algorithms, IO, UI, OpenSpec archive/specs). No files were changed — here is the quick-wins shortlist.

## How I split the two buckets

- **Single change** = localized fix / wiring / polish / test / doc, no new capability spec, one commit or PR, low risk. The repo already does these without OpenSpec artifacts.
- **OpenSpec operation** = new or changed observable capability (public API, geometry semantics), so it needs the repo's full workflow (`proposal.md` + `design.md` + `specs/<capability>/spec.md` delta + `tasks.md`), even when the code itself is small. The archive confirms even small fixes (`fix-export`, `fix-config-loading`, `fix-convex-hull`) were done this way.

---

## A. Single changes (easier) — high value, low effort

| # | Quick win | Where | Effort | Why it pays |
|---|---|---|---|---|
| A1 | **Expose AMF + X3D in the viewer export menu** | `src/client/components/EntryViewer.vue:116` — `exportFormats = ['stl', 'obj']` → add `'amf'`, `'x3d'` | minutes | Both are already registered (`src/io/index.ts:57-62`), smoke-tested (`src/io/jscadGen.test.ts:240-247`) and supported by the CLI (`src/cli/compiler.ts:48`). Zero new deps; 2 more formats in the UI. Do **not** add `dxf`/`svg` here — they are 2D formats. |
| A2 | **Show slider value while dragging** | `src/client/components/SlidParameter.vue:52-70` — InputNumber binds `value`, which only updates on `@slideend`; display `sliderToValue(sliderValue)` during drag (or emit on `@slide` debounced) | ~30 min | Directly in `plans/TODO.md:4` and `missing.md` "Viewer Toolbar". Small UX fix on every parameter. |
| A3 | **Show bounding-box dimensions in Status** | `src/client/components/Parameters.vue:113-191` — `analyze()` already returns `boundingBox.size` (`src/core/geometry-utils.ts:40-45`); add a `dimensions` row | ~30 min | Partially closes the "Measurement / bbox not exposed as a tool" gap with data already computed. |
| A4 | **Boolean cleanup: drop degenerate faces after boolean ops** | `src/algorithms/ts-csg.ts` — filter zero-area faces when building `CsgResultMesh` (lines 328/378/398), reusing the scale-independent test in `removeDegenerateFaces` (`src/core/geometry-utils.ts:823-864`) | ~1–2 h | Backlog's "Boolean cleanup" (Low priority) but nearly free; verify with `npm run test:integration`, `npm run test:csg:rust`, `npm run test:cli-packaged`. |
| A5 | **Test-only quick wins** (can be 2–3 separate single changes) | (a) Rust fuzzing for union/intersect/subtract — listed as gap 5 in `plans/ts-csg-testing.md`; (b) contour booleans/offset/hull tests in `src/core/types/contour.test.ts` (currently only construction tests); (c) upgrade the AMF/X3D smoke test to content/extent checks + assert `getSupportedExtensions()` lists all six formats | ~0.5–1 day total | The "Test Coverage Holes" section is the best value/effort item in the backlog: no new behavior, only guards regressions (and `plans/ts-csg-testing.md` explicitly flags the CSG fuzz gap). |
| A6 | **Backlog/doc refresh (several entries are already done)** | `docs/missing.md` + `plans/TODO.md`: "Statistics → Status" and repair actions are **already implemented** (`Parameters.vue:35-63`); parameter grouping is done (`Parameters.vue:214-232`); the "Computed System / PromiseChain" audit is effectively closed — `PromiseChain` exists only as a type alias (`src/core/ts/async.ts:9`) with no remaining public users | ~30 min | Stops people re-scheduling finished work; flags the only genuinely open sub-item (`extrude()` still returns `Promise<MeshBase>`, not computed). |

---

## B. OpenSpec operations (more complex, but still quick-win value)

Ordered by value ÷ effort. All are small enough to implement in 0.5–2 days; the "complex" part is the spec/design/tests the repo requires. **Important gotcha for every API addition:** computed facades only expose methods registered with `markComputedMethod` (`src/core/computed/factories.ts:113-117`), so each new `AMesh`/`AContour` method needs a `markComputedMethod(...)` line (and `{ returns: 'value' }` for non-geometry results).

| # | Operation | Value | Code size / files | Suggested scope & caveats |
|---|---|---|---|---|
| B1 | **Mirror (3D + 2D)** | High (Tier 2 #3) | ~50 lines: `src/core/types/mesh.ts`, `src/core/types/contour.ts`, tests | `AMesh.mirror(normal, point?)` and `AContour.mirror(...)` via a reflection matrix. **Must reverse face winding** when the determinant is negative — `MatrixedMesh.toMesh()` preserves faces (`mesh.ts:323-327`), so a raw `transform()` would produce an inside-out mesh (`analyze()` would report negative signed volume). |
| B2 | **Array / Pattern** | High (Tier 2 #4) | ~80–120 lines: mesh + contour methods, tests | Linear, grid, circular: compose `translate`/`rotate` + `union`. Caveat: `booleanReduce` runs N−1 pairwise booleans (`src/algorithms/ts-csg.ts:323-326`), so consider an option to concatenate non-overlapping copies instead of unioning. Handle `MaybePromise<AMesh>`. |
| B3 | **Bezier / spline curves (sampling)** | High (Tier 2 #6) | ~60–100 lines: new `src/core/curves.ts` (or extend `shapes.ts`) + `lift` in `public.ts` + tests | Cubic Bezier, Catmull-Rom, B-spline → polyline sampled by `generation.grain`, returned as `Contour` via `Contour.from`. No new dependency. Explicitly exclude NURBS in the spec. |
| B4 | **Polygon smoothing (Chaikin)** | Medium | ~30 lines: `contour.ts` + test | `AContour.smooth(iterations)`; closed-polygon corner cutting. Trivial algorithm, clean spec. |
| B5 | **Polygon simplification (Douglas–Peucker)** | Medium | ~40 lines: `contour.ts` + test | `AContour.simplify(tolerance)`; must handle closed rings + holes (keep ≥3 vertices). |
| B6 | **Normal computation** | Medium | ~40 lines: `geometry-utils.ts` + `AMesh` methods + tests | `faceNormals()` (unit, from winding) and `vertexNormals()` (area-weighted). Mark `{ returns: 'value' }`; also feeds export/smoothing. |
| B7 | **Mesh smoothing (Laplacian/Taubin)** | Medium | ~50–70 lines: `geometry-utils.ts` + `AMesh.smooth()` + tests | Boundary-aware Laplacian (don't shrink open boundaries); small spec around volume preservation/iteration counts. |
| B8 | **2D polygon fillet/chamfer** | Medium (and a step toward Tier 1) | ~100 lines: `contour.ts` + tests | Per-vertex chamfer/fillet on polygons only. Do **not** bundle 3D fillet/chamfer — that stays a large separate change. |
| B9 | **Control parameters (subset)** | Medium | plumbing across `globals.ts`, `shapes.ts`, `geometries.ts`, `extrusions.ts`, `Parameters.vue` | `maxEdgeLength` is cheap: `ExtrusionSpec.sampling.maxSegmentLength` already exists (`src/core/types/extrusion.ts:32,68`). `tolerance` can alias `grain` initially. `angleTolerance`/`minEdgeLength` need real algorithm work — scope them out of the first change. |
| B10 | **Section / Slice** | Medium | ~150 lines + tests | Triangle–plane intersection + segment chaining → `Contour`. Borderline "quick"; do it after B1–B5. |

---

## C. Explicitly **not** quick wins (skip for now)

These are high-value but too large or too risky to be quick:

- **Disconnected-cutter subtraction** (`plate − union of 4 cylinders`) — correctness bug, but diagnosis is open (the `subtract_four_cylinders_from_plate` Rust test still reports boundary edges); not a quick win.
- **3D fillet/chamfer**, **shell/hollow** — Tier 1/2 but large geometry work.
- **Text-to-contour** — needs a font/outline dependency.
- **Constraint system**, **sketching**, **snapping**, **picking/selection**, **layers/groups**, **undo/redo** — architectural UI/state changes.
- **Non-manifold resolution**, **mesh decimation**, **subdivision** (borderline), **thicken**, **projection**, **bend/twist**, **NURBS**.
- **STEP / IGES / 3MF / Collada / PLY / GLTF** — new serializers (PLY/GLTF are the smallest, but still new format specs + tests).
- **WASM math wiring into core transforms**, **partial-result caching**, **profiling**, **extrusion WASM fallback removal** — performance/infra work.

---

## Suggested first batch

1. **Today (single changes):** A1 (export menu) → A2 (slider value) → A3 (bbox in Status) → A4 (boolean cleanup) → A6 (backlog refresh).
2. **Next (OpenSpec, in this order):** B1 Mirror → B3 Bezier/spline → B2 Array/pattern → B4 Chaikin → B5 Douglas–Peucker → B6 normals → B7 mesh smoothing → B8 2D fillet/chamfer.
3. **Parallel/anytime:** A5 test-only changes (Rust CSG fuzzing, contour tests, AMF/X3D content checks).