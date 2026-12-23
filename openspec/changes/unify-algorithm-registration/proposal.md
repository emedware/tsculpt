# Proposal

## Why

Worker registration lists JSCAD before ts-csg while Vite lists ts-csg first, and registration chooses the first service. The same list was hand-copied in four places, and the bundled CLI never registered any backend at all (boolean compilation failed with "No registration done/pending").

## What Changes

- Define one runtime backend order (`RUNTIME_ALGORITHMS`, WASM `ts-csg` preferred, `jscad` last) in a dependency-free policy module. Browser and CLI dev consume it directly; the worker and the bundled CLI compiler iterate it over a name-keyed module registry (`src/algorithms/registry.ts`) instead of hand-listing services. Fake test services stay out of the runtime order.
- Make `register()` first-wins and idempotent, committing nothing from a failed first attempt, so repeated initialization (duplicate injection, repeated CLI compiles) is a no-op while unrelated failures still propagate.
- Register the runtime backends when the bundled CLI compiles a sculpt, and point the sculpt's `tsculpt` imports at the bundle (AST-based specifier rewrite) so the CLI and the sculpt share one DI instance and one set of mesh classes.
- Make the Node paths of the WASM backends (`clipper2`, `ts-csg`, `ts-extrude`) load their `.wasm` bytes directly instead of relying on browser `fetch`/`import.meta.url`.
- Add focused regression coverage and document the order and registration semantics in the README.

## Capabilities

### New Capabilities

- `algorithm-selection` covers the runtime backend order and the DI registration semantics behind it.

### Modified Capabilities

None.

## Impact

Affected areas include `src/core/ts/algorithmPolicy.ts`, `src/core/ts/algorithmOrder.ts`, `src/algorithms/registry.ts`, `src/core/ts/di.ts`, `src/worker/vite.worker.ts`, `src/cli/compiler.ts`, `src/cli/index.ts`, `src/cli/commands/dev.ts`, `vite.config.ts`, the WASM loaders under `src/algorithms/`, `src/index.ts` and the README. Dependencies and coordination include `fix-cli-algorithm-registration` (the CLI work lands here and must be reconciled with it) and `fix-algorithm-fallback` (runtime fallback remains out of scope). No runtime JSCAD fallback is introduced by this change.
