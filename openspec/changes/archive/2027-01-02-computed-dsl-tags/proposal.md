# Proposal

## Why

The public DSL accepts computed operands but eagerly resolves them into `MaybePromise` results. A mesh expression therefore cannot fulfill a `Computed<AMesh>` return contract or preserve the dependency graph used by other public modeling operations.

## What Changes

- **BREAKING**: Make public `mesh`, `contour`, and `vector` template tags return computed results for concrete, promised, and computed interpolations alike. Concrete access uses `.compute()` or `resolveComputable`, rather than bare `await`.
- Defer operand resolution and expression evaluation until computation; propagate dependency invalidation and expose registered composable methods.
- Keep existing operator meanings, precedence, geometry algorithms, and concrete vector constructors unchanged.
- Migrate affected tests, examples, Press documentation, and shipped skill guidance. Use union (`|`) in the LEGO expression; `+` remains translation.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `computed-facade`: Define public expression tags as lazy, composable computed operations, including their evaluation and migration contracts.

## Impact

Touches `src/core/expression/linear.ts`, computed wrapping integration, public exports/types, DSL and facade tests, and call sites consuming concrete DSL results. Documentation includes the existing computed-facade mapping and DSL guide, their Chinese counterparts, and affected `skills/` guides. No new dependency or change to mesh-native representation is required. The coat-rack circle helper is outside this change.
