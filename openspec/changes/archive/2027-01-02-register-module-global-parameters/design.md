# Design

## Context

See proposal.md for motivation. `parameterBucket` already provides typed defaults, descriptors and source reflection. `globals.ts` separately hand-maintains defaults/configuration and a tracked generation proxy. `libraryParameterDescriptor` only constructs prefixed metadata; `createScopedParameterReader`, client stores and CLI flatten library values. Manufacturing has an evaluation-scoped printing context, yet calibration.sculpt.ts still duplicates metadata and manually reconstructs values. Metadata discovery lives in `src/vite/paramMetadata.ts`; runtime descriptor discovery lives in `src/meta.ts`.

## Goals / Non-Goals

**Goals:** Make registration, discovery and consumption one typed contract; separate model arguments from global evaluation state; preserve direct calls, static discovery and packaged-module metadata; remove encoded library keys throughout the affected architecture.

**Non-Goals:** A general plugin loader, target/writer registration, new quality profiles, or changes to geometry algorithms. Do not prohibit useful property aliases in ordinary TypeScript; migrate shipped parameter declarations and use identifier paths as the supported managed schema.

## Decisions

### Register a typed defaults declaration at module load

Introduce `registerGlobalParameters(moduleId, defaults, descriptor?)`, returning a readonly typed value reader. A module exports its defaults/type and reader; the registration call is the runtime action, since a TypeScript type is erased. For example:

```ts
export const defaultGlobals = {
  /** XY shrinkage */
  xyShrinkage: 0.005 as Decimal<0, 0.02>,
  /** Compensation enabled */
  compensationEnabled: true,
}
export type ManufacturingGlobals = typeof defaultGlobals
export const manufacturing = registerGlobalParameters(
  'tsculpt/manufacturing', defaultGlobals,
)
```

This supports explicitly annotated defaults too: source reflection follows the initializer and its named type to resolve bounds and documentation. TypeScript provides typed reads and partial overrides; the descriptor supplies runtime validation. Emit the same serializable descriptor for packaged JavaScript whose source assertions/types are erased. Reuse bucket field reflection rather than adding a second schema language. Missing required reflection metadata in a packaged registration fails discovery with instructions to emit/provide the descriptor. Freeze a cloned defaults snapshot so mutation cannot silently change registration.

A convention-only `export const defaultGlobals` cannot register itself at runtime; an explicit call is discoverable and works in plain TypeScript. A process-global mutable values object was rejected because settings belong to an evaluation.

### Own declarations per entry graph

Discover registration calls and descriptors through runtime import edges, local aliases and re-exports, including packaged and side-effect imports. Do not require sculpt re-exports. Build an immutable entry manifest keyed by stable module identity and canonical declaration origin. Repeated references to one declaration deduplicate; competing declarations fail before evaluating geometry. Replace manifests on reload and remove providers no longer imported. Module initialization establishes declarations, never user value snapshots. Static discovery does not execute geometry. Runtime handles are associated with manifest registrations; a module cached by the runtime remains usable by each entry that imports it.

Known built-in operation reachability continues to identify relevant fields; add global reader property-read analysis and optional packaged operation descriptors for third-party operations. Conditional branches remain discoverable before execution. Dynamic unresolvable paths require a descriptor or actionable discovery diagnostic, rather than silently exposing an incomplete schema. Merely importing a provider does not make every setting relevant.

### Separate structured global values from model arguments

Use `{ model, globals }` in host evaluation state, with `globals[moduleId]` holding nested identifier fields. Use an address object such as `{ scope: 'global', module: 'tsculpt/manufacturing', path: ['xyShrinkage'] }` for locks, dependencies, resets, axes and provenance. Retain model paths separately; never construct or parse colon-prefixed library strings internally. Package IDs can contain slashes and are whole map keys, not path fragments. Captions, groups and help are presentation only.

Move generation into the same contract under `tsculpt/generation`; retain the public typed `generation` reader while removing `GenerationParameters`' arbitrary-key model/library carrier role. Replace descriptor exports and scoped label readers with registered readers. Library operation options for deliberate local overrides remain valid; globals are never injected into the sculpt argument object.

Choose version 2 for parameter documents because the field identities and top-level structure change. Example:

```yaml
version: 2
model:
  width: 20
globals:
  tsculpt/generation:
    grain: 0.5
  tsculpt/manufacturing:
    compensationEnabled: true
    xyShrinkage: 0.005
```

Use the same partial structure for project defaults and preset values. Persist global addresses as structured objects for locks and matrices; inline `--params` remains model-only. Layer global leaves in the existing precedence order. Reject version 1, generation/libraries buckets, caption keys and encoded library keys with actionable diagnostics. No dual store or compatibility reader. The version bump is a proposed alpha migration choice, avoiding silently changing the meaning of version 1.

### Scope values and track reads through deferred computation

One host evaluation entry point resolves/validates snapshots, installs global context, runs the model and all deferred geometry, then releases context on success or error. Reads through registered readers record module/path/value for dependency caches. Use native async context where available and serialize independent roots on fallback hosts, following the ownership rules already implemented for printing evaluation. Preserve explicit nested scope behavior; unrelated roots never inherit partial values. Do not snapshot a global reader's current value into a top-level module variable.

Default reads outside managed evaluation return registered defaults; explicit reader-bound typed evaluation scopes (`withGlobalParameters(reader, partialValues, fn)`, plus sync/root variants) serve direct TypeScript callers. Structured maps remain the host validation representation rather than an untyped direct-call overload. Adapt printing selection resolution to the manufacturing registration while retaining calibration records as evaluation-owned non-control data. Keep selection caching within that evaluation. Scope calibration-record callbacks and diagnostics consistently with the existing printing contract.

### Finish the source migration

Change calibrationBlock to accept only `/** Part width */ width = 20 as Decimal<10, 40>`. Read compensation through the typed manufacturing reader or shared-context operations. Remove its library descriptor, prefixed destructuring, aliases and value-map reconstruction. Audit all shipped examples, Press demos, templates and skills for caption-as-property declarations and library plumbing; convert shared model fields to existing buckets and use JSDoc captions. Update fixtures and saved settings alongside declarations. Negative tests may retain removed strings solely to verify rejection.

### Coordinate adjacent planned work

The pending modules design currently says to reuse namespaced library storage. This change replaces that representation; future module contributions must reuse this registration and structured state rather than restoring the old reader/store. The generation-profiles design can layer values over `tsculpt/generation` without owning registration. Record these integration constraints in implementation handoff; avoid implementing unrelated contribution categories here.

## Risks / Trade-offs

- Broad alpha migration → change all producers/consumers together, audit residual strings and validate viewer/CLI parity with a packaged third-party fixture.
- Erased type information → emit descriptors and test both source and packaged-JavaScript discovery, including named type annotations.
- Cached imports and HMR → entry manifests own availability; canonical origin deduplication and revision replacement prevent stale registrations.
- Async leakage or stale cached geometry → test concurrent/queued roots, exceptions, nested scopes and deferred reads; key invalidation by structured address.
- Changed saved settings → explicit version error and documented rewritten examples; no silent conversion or aliases.

## Migration Plan

Land registration and metadata support first, then move host state and evaluation plumbing, then migrate generation/manufacturing and all consumers. Remove superseded helpers and string-key branches once all call sites move. Update public exports, documents, fixtures and skill guides in the same change. Rollback requires reverting the cohesive change and using version-1 settings again; do not retain runtime compatibility branches. Validate targeted areas and local smoke tests; full CI remains a GitHub Actions responsibility.
