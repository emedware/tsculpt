# Design

## Context

See proposal.md — Why. The implementation already is tessellation-first: 2D shapes sample vertices from `generation.grain` (`src/core/shapes.ts`), curve constructors sample to `Contour` vertices (`src/core/curves.ts`), 3D primitives derive subdivisions/segments from grain (`src/core/geometries.ts`), and `extrude` samples paths using `sampling.maxSegmentLength`, positive `generation.maxEdgeLength`, or grain (`src/core/types/extrusion.ts`). Contours hold `Vector2` polygon rings; meshes hold indexed triangles over `Vector3` vertices. 2D and 3D operations consume those vertices. The computed runtime (`src/core/computed/base.ts`) memoizes resolved node results and invalidates dependents; the worker invalidates reused module exports when generation parameters change (`src/worker/vite.worker.ts`).

## Goals / Non-Goals

**Goals:**
- State the model and its consequences in one canonical doc and in the user-facing README.
- Make the vertex-before-operations rule normative in specs.
- Document precision controls and the "cannot re-tessellate a result" rule.
- Describe caching accurately: per-node reuse is implemented; hash-based partial-result caching across parameter edits stays backlog.
- Keep future OpenSpec changes aligned through project context.

**Non-Goals:**
- No runtime code changes and no new controls (`tolerance`, `angleTolerance`, `minEdgeLength` stay deferred).
- No new behavior tests; the specs describe existing observable behavior.
- No B-rep, NURBS or STEP/IGES support.
- No claim that hash-based partial-result caching is implemented.

## Decisions

- **One canonical doc (`press/docs/geometry-model.md`) plus a README summary.** Alternative: fold everything into README; rejected because the code map and trade-offs are too long for the introduction while the README must still state the model up front.
- **New capability `geometry-representation`.** Alternative: extend `parametric-curves` only; rejected because the model spans 2D and 3D, sampling controls and caching, and is a durable cross-cutting behavior.
- **Purpose edits in main specs; requirements via deltas.** OpenSpec does not apply Purpose changes through deltas, so the three existing capability purposes are updated directly in `openspec/specs/*` and their deltas add requirements only.
- **State caching reality explicitly.** Per-node resolved-result reuse and invalidation exist (`computed-runtime` spec, `press/docs/builders.md`); content-addressed partial-result caching across parameter edits stays listed as missing in `openspec/missing.md` and `plans/TODO.md`.
- **Plain-language analogy only in docs, not specs.** The raster-vs-vector "operations on a PNG, not on an SVG converted at the end" comparison helps readers in `press/docs/geometry-model.md`; specs use precise terms (tessellated vertices, inherited approximation).
- **Skills get short operational notes as prose.** Their working example stays the first fenced `ts` block because `scripts/test-skills.mjs` extracts it.

## Risks / Trade-offs

- Overstating caching could mislead users into expecting reuse across parameter edits → Mitigation: qualify every statement as per-node/in-render and link the backlog items.
- Specs describing existing behavior without new tests can drift → Mitigation: scenarios reference behavior covered by existing suites (`src/core/curves.test.ts`, `src/core/types/contour.test.ts`, `src/core/computed/runtime.test.ts`), and no behavioral code changes are made.
- Duplicated explanations in README/docs/skills can diverge → Mitigation: `press/docs/geometry-model.md` is canonical; README and skills summarize and link.
- The README link needs the doc in the npm package → Mitigation: add `press/docs/geometry-model.md` next to `press/docs/dsl.md` in `package.json` `files`.
