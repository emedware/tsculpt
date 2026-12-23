# Design

## Context

`register()` is first-wins per capability, so whichever backend is listed first
in a registration call supplies every capability it declares. `ts-csg` and
`jscad` both export `union3`, `intersect3`, `subtract3` and `hull3`. The browser
(`vite.config.ts`) passed `ts-csg` before `jscad`, while the worker
(`src/worker/vite.worker.ts`) passed `jscad` first, and `src/cli/compiler.ts`
registered nothing at all (the bundled CLI failed with "No registration
done/pending" and loaded a second copy of `di.ts` through the installed package
entry).

## Goals / Non-Goals

Goals: one order defined once; every entry point resolves the same preference;
registration that is safe to repeat and leaves nothing behind when it fails; the
bundled CLI compiling a sculpt with booleans.

Non-goals: a runtime fallback when the preferred backend fails at call time
(`fix-algorithm-fallback`), any UI change, and moving algorithm dependencies
into `src/core`.

## Decisions

**One order, consumed not copied.** `RUNTIME_ALGORITHMS` lives in
`src/core/ts/algorithmPolicy.ts`, which imports nothing: `vite.config.ts` loads
it from Node before the Vite aliases exist. Browser and `tsculpt dev` pass the
list to the DI plugin. The worker and the bundled CLI cannot use a per-name
dynamic import (esbuild rewrites a literal `import()` into a bundle lookup keyed
by the resolved path, so a computed extensionless specifier fails), so they
import `src/algorithms/registry.ts`: a module-keyed-by-name map typed
`Record<RuntimeAlgorithm, Service>`, iterated by `registerRuntimeAlgorithms` in
`RUNTIME_ALGORITHMS` order. The map is complete by type, so adding a name to the
order without a module is a compile error, and a runtime missing name raises
`DIError`. The selection helper `selectBackendWinner` and the
`isDuplicateRegistrationError` matcher were removed: the first re-implemented
first-wins for the tests, and the second matched an error `register()` no
longer throws. The Vite test branch injects only `ecmaPoly`, `earcut` and
`TEST_ALGORITHMS`; that test-only subset is not a runtime entry point.

**Registration semantics in `di.ts`.** Already-registered and
already-pending calls return immediately. Services are validated and merged into
a fresh object before any dependency is committed, so a failed first attempt
leaves the registry unregistered and a corrected retry works. Sync throws and
async rejections both route through `resetAfterFailure`, which resets to `'none'`
and rejects the pending promise so in-flight forwarders see the real error.
Service promises get a rejection handler when they are created, so a later
synchronous factory throw cannot leave an unhandled rejection while the real
error still propagates.

**Single DI instance in the CLI.** The compiled sculpt is rewritten (TypeScript
AST pass) so bare `tsculpt` / `tsculpt/core` specifiers point at the running
bundle instead of the installed package, which would otherwise provide a second
`di.ts` and a second `AMesh` class. The rewrite splices only specifier literal
ranges so strings and comments that contain `import "tsculpt"` are untouched.
`src/cli/index.ts` re-exports the core surface and only parses argv when executed
directly (`require.main === module` in the CJS bundle, or `import.meta.url`
matching `pathToFileURL(process.argv[1])` for a source/ESM entry; the npm wrapper
parses its own invocation). The rewrite targets `selfPath` itself for a bundled
entry (CJS or ESM) and `../index.ts` for a TypeScript source entry, so it does
not depend on the bundle's file extension.

**Node wasm loading.** The wasm-pack and emscripten glue load `.wasm` via
`fetch`/`import.meta.url`, neither of which works in the CJS bundle. Each loader
reads the bytes with `createRequire(...).resolve()` and passes them to the
initializer when `process.versions.node` is set; the browser path is unchanged.

## Risks / Trade-offs

- First-wins is irreversible within a process: a second `register()` is ignored
  even when its services are invalid. That is deliberate (it makes repeat
  injection safe), and it is why the first attempt must validate atomically.
- The registry map is a single point where a backend module is imported by both
  worker and CLI bundles, so all six backends are always linked into both. They
  were already imported by both.
- `ts-csg` initialized under Node can still fail (missing wasm). This change
  surfaces that error; switching to jscad at call time stays open.
- Registration is all-or-nothing: an async backend failure (for example a
  `clipper2` WASM init rejection) resets the whole registry to `'none'`, so
  pending calls for every capability reject with that error until a corrected
  retry. This follows from committing nothing on a failed first attempt.

## Migration Plan

Land the implementation, focused tests and documentation together. Rollback is
the matching revert of that change set; no persisted state or external interface
changes.
