# Proposal

## Why

tsculpt's defining modeling choice — sampling primitives and curves into vertices *before* operations, with no analytic curve or B-rep retained — is only implied today. It appears in code comments (`grain`), backlog notes (`openspec/missing.md`), an active control-parameter proposal and consequence-only warnings in skills, while `README.md` never mentions tessellation at all. Readers coming from exact-geometry CAD cannot see the trade-off: precision is fixed up front, results inherit approximation and cannot be re-tessellated, export is mesh-native, and concrete vertex results enable per-node caching while hash-based partial-result caching remains backlog.

## What Changes

- Add `press/docs/geometry-model.md` describing the tessellation-first model: where sampling happens, what operations consume, precision controls (`grain`, `segments`, `maxEdgeLength`), inherited approximation, mesh-native non-goals, and the link to caching.
- Add a "How tsculpt represents geometry" summary to `README.md` linking the geometry model.
- Add a `geometry-representation` capability spec and delta requirements in `parametric-curves`, `solid-booleans` and `computed-runtime` making vertex-first sampling, inherited approximation and cached geometry explicit.
- Clarify caching scope in `press/docs/builders.md`, `openspec/missing.md` and `plans/TODO.md`: per-node memoization exists; content-addressed partial-result caching across parameter edits remains backlog.
- Add matching guidance to bundled skills (`tsculpt-profiles`, `tsculpt-csg`, `tsculpt-validation`, `tsculpt-parametric`) and pack the new doc via `package.json` `files`.
- Record the mesh-native constraint in `openspec/config.yaml` context so future proposals preserve it unless a design change explicitly alters it.

## Capabilities

### New Capabilities

- `geometry-representation`: tessellation-first geometry model — vertices only, sampling at construction, operations consume vertices, inherited approximation, cacheable vertex results.

### Modified Capabilities

- `parametric-curves`: curve constructors sample to vertices at construction; downstream operations consume those vertices without re-evaluating the curve.
- `solid-booleans`: boolean operands are already-tessellated triangle meshes; results inherit operand tessellation.
- `computed-runtime`: cached node results are concrete resolved geometry, reusable per dependency branch.

## Impact

Docs, specs and bundled skill text only; no runtime code changes. Affected files: `README.md`, `press/docs/geometry-model.md` (new), `press/docs/builders.md`, `openspec/missing.md`, `plans/TODO.md`, `skills/*/SKILL.md`, `package.json` (`files`), `openspec/config.yaml`, and the `geometry-representation`, `parametric-curves`, `solid-booleans` and `computed-runtime` specs.
