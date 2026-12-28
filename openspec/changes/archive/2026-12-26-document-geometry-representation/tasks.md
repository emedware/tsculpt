# Tasks

## 1. Canonical documentation

- [x] 1.1 Write `press/docs/geometry-model.md` covering representation, sampling sites, operations consuming vertices, precision controls, inherited approximation, mesh-native non-goals and caching scope; verify all links resolve and terminology matches the specs.
- [x] 1.2 Add the "How tsculpt represents geometry" summary and links to `README.md`; verify the section appears before Usage and its links resolve.
- [x] 1.3 Add `press/docs/geometry-model.md` to `package.json` `files` next to `press/docs/dsl.md`; verify `npm pack --dry-run` lists it.

## 2. Specs

- [x] 2.1 Add `specs/geometry-representation/spec.md` with requirements for vertex-only representation, sampling at construction, operations consuming vertices, inherited approximation and cacheable vertex results; verify `openspec validate document-geometry-representation --strict` passes.
- [x] 2.2 Add delta requirements to `specs/parametric-curves/spec.md` and `specs/solid-booleans/spec.md`; verify they describe existing behavior and pass validation.
- [x] 2.3 Add the delta requirement to `specs/computed-runtime/spec.md` and update the Purposes of the three existing capabilities directly in `openspec/specs/`; verify `openspec validate --specs` passes.

## 3. Supporting docs, skills and context

- [x] 3.1 Reconcile caching wording in `press/docs/builders.md`, `openspec/missing.md` and `plans/TODO.md`; verify no statement claims cross-parameter partial caching is implemented.
- [x] 3.2 Add mesh-native notes to `skills/tsculpt-profiles`, `skills/tsculpt-csg`, `skills/tsculpt-validation` and `skills/tsculpt-parametric`; verify each skill's working example is still the first fenced `ts` block.
- [x] 3.3 Add the mesh-native constraint to `openspec/config.yaml` `context`; verify `openspec validate --all` passes (the CLI does not print project context in `openspec context`).
