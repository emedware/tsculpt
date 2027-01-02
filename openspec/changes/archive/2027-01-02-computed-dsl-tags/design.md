# Design

## Context

See proposal.md for motivation. `src/core/expression/linear.ts` already accepts `Computable` interpolations, but `resolveLinearInputs` starts resolution during tag invocation and `maybeAwait` produces concrete or promised results. `src/core/index.ts` re-exports these tags directly. Existing expression tests rely on bare `await` and synchronous errors; `src/core/public.test.ts` also awaits a contour expression. Public modeling functions instead use derived computations and registry wrapping.

## Goals / Non-Goals

**Goals:** Integrate all three general expression tags with the existing computation lifecycle and expose explicit computed return types. Preserve concrete expression evaluation as an internal operation and keep template literal strings separate from dependencies.

**Non-Goals:** Changing operators or parser precedence, making computations thenable, changing `MaybePromise` or `Computable`, changing concrete vector constructors/tags, adding analytic geometry, or replacing the coat-rack helper.

## Decisions

1. **Wrap evaluation in a derived computation.** Capture template strings and register each interpolation as a direct dependency with `createDerivedComputation`; evaluate the existing parser on the resolved interpolation list inside the callback, then wrap with the existing computed registry. This preserves invalidation and scope handling. Merely broadening a sculpt's annotation to `Computable` would accept the old result but retain eager one-shot resolution. Lifting a nested interpolation array without expanding its dependencies would risk missing dependency tracking.
2. **Keep a concrete evaluator beneath the tags.** Extract/reuse the existing parser and result-class checks in internal helpers that accept resolved values and return `MaybePromise`. Public tag signatures return `Computed<AMesh>`, `Computed<AContour>`, and `Computed<Vector>` explicitly. Do not introduce new exported concrete tag names. Preserve existing concrete `v2`/`v3` paths and dimension checks; if they share expression code, point them at the concrete helper rather than the computed wrapper.
3. **Use the existing result registry.** Reuse the deferred wrapping strategy used by public operations, including method exposure and prototype resolution. Avoid a dependency cycle from the low-level expression module back into `public.ts`; built-in facade registration remains at its existing entry point. Test imports through the package's public surface as well as direct expression imports.
4. **Evaluation errors reject computation.** Keep parsing/evaluation and result validation inside evaluation so tag creation remains lazy. Update synchronous throw assertions to rejected-computation assertions. Do not add a Promise-like `then` method to preserve old bare-await behavior.
5. **Preserve runtime caching policy.** Use standard derived computation defaults initially; do not opt into cross-preview reuse without evidence that the full evaluator and chosen backends satisfy that policy. Verify invalidation and generation scopes against the existing runtime rather than creating a separate cache.

## Risks / Trade-offs

- Bare `await tag` silently returns a wrapper rather than concrete geometry → migrate repository consumers and clearly document explicit resolution, with type and runtime regressions.
- Delayed errors change when failures surface → document the behavior and test rejected `.compute()` calls for syntax, operation, and result-class failures.
- Eagerly resolving interpolations before wrapping would lose lifecycle semantics → count operand evaluations before and after `.compute()` and exercise invalidation through a chained method.
- Vector dimension checks or module registration could regress during extraction → preserve concrete vector APIs and cover public entry point behavior.
- The user has local LEGO edits → preserve their expression migration, correcting its union syntax without reverting unrelated edits during apply.

## Migration Plan

Implement the internal evaluator boundary and computed tags together. Migrate concrete consumers to `.compute()` or `resolveComputable`; retain direct expression returns in sculpt exports. Use `(${body}-${opening}) | ${studs} | ${innerTubes}` in LEGO and compare with its original public-operation composition. Update Press DSL/computed-facade explanations and translations or translation markers, then affected shipped skill guidance. Verify target suites, smoke, and docs. Rollback reverts the computed tag boundary and consumer migrations together; no persisted data migration is involved.
