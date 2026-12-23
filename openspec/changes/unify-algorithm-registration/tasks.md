# Tasks

## 1. Shared backend order

- [x] 1.1 Add `RUNTIME_ALGORITHMS` / `DOCUMENTED_BACKEND_PREFERENCE` / `TEST_ALGORITHMS` to `src/core/ts/algorithmPolicy.ts` (dependency-free, importable from `vite.config.ts`) with `ts-csg` before `jscad`.
- [x] 1.2 Add `src/algorithms/registry.ts`: the six runtime backends keyed by name and typed `Record<RuntimeAlgorithm, Service>`, so the map is complete by type.
- [x] 1.3 Add `registerRuntimeAlgorithms(modules, order)` in `src/core/ts/algorithmOrder.ts`: iterates `RUNTIME_ALGORITHMS` over the registry and raises `DIError` for a name with no module.
- [x] 1.4 Point the worker and the bundled CLI compiler at the shared registrar; keep browser and `tsculpt dev` passing `RUNTIME_ALGORITHMS` to the Vite DI plugin. Verify no entry point hand-lists backends.
- [x] 1.5 Delete the phantom helpers `selectBackendWinner` and `isDuplicateRegistrationError` (the first re-implemented first-wins for tests, the second matched an error `register()` no longer throws).

## 2. Registration semantics

- [x] 2.1 `register()` returns immediately for a repeated call (pending or complete); first registration wins.
- [x] 2.2 Validate and merge services before committing any dependency; a sync throw, a rejected async service or an invalid service resets the registry to `'none'` so a corrected retry succeeds, and pending forwarders reject with the real error.
- [x] 2.3 Cover factory throw, async rejection, invalid service, mid-read throw, duplicate registration and retry in `src/core/ts/di.test.ts`.

## 3. Bundled CLI

- [x] 3.1 Register the runtime backends in `compileMesh` before evaluating the sculpt; rewrite bare `tsculpt` / `tsculpt/core` specifiers to the running bundle with a TypeScript AST pass so the sculpt shares the CLI's DI instance and mesh classes (`rewriteTsculptImports`, covered in `src/cli/compiler.test.ts`).
- [x] 3.2 Re-export the core surface from `src/cli/index.ts` and parse argv only when executed directly, so the bundle can serve as the `tsculpt` entry; export `register` from `src/index.ts`.
- [x] 3.3 Load `.wasm` bytes under Node in `clipper2`, `ts-csg` and `ts-extrude` (the browser `fetch`/`import.meta.url` path cannot work in the CJS bundle); add the `clipper2-wasm/dist/es/clipper2z.js` module declaration.

## 4. Documentation and integration

- [x] 4.1 Document the order, first-wins registration and idempotence in the README, including that there is no runtime JSCAD fallback.
- [x] 4.2 Run `npx vitest run src/core/ts/di.test.ts src/cli/compiler.test.ts` and `npm run check:type`. Verify registry/order parity and the 3D-boolean winner are asserted against the real backend modules, and that worker and compiler sources register through the shared registrar rather than a hand-listed call.

Verification (2026-12-20, re-run 2026-12-23 after rebuilding from the
registry-based sources): 30 focused DI/compiler tests pass, `npm run check:type`
and a scoped `npx biome check` on the changed source files are clean. The
bundled CLI compiled a model containing the literal `import "tsculpt"` without
altering its contents and executed a 3D union through the ts-csg backend
(CsgResultMesh: 20 vertices, 40 faces; OBJ exported), and a contour union +
linearExtrude model compiled through the clipper2 and ts-extrude Node WASM
paths. Follow-ups: the `example/test.sculpt.ts` hook-fitting model was split
into `example/hooks.sculpt.ts`; runtime JSCAD fallback remains in
`fix-algorithm-fallback`.
