---
title: computed-facade
---

# computed-facade

Let callers chain geometry operations while keeping base classes usable with ordinary resolved inputs.

## How it works

### Deferred construction and calls

`computedClass(Base)` defers construction and exposes marked base methods. Constructors, methods and functions wrapped by `lift` resolve direct plain, promised and computed arguments in order before invocation.

When a computed counter starting at 2 chains marked multiply by 3 and add 1 operations, computing the chain yields a base counter with value 7.

When a known counter facade marks add but leaves hidden unmarked, the facade exposes add and hides hidden.

When a lifted difference function receives a promise for 8 and a computation for 3, computing the result yields 5 and invalidating the second input invalidates the difference.

### Composable geometry

`box` and `cylinder` accept concrete or computed option fields (`radius`, `center`, `height`, `segments`), and `box` also accepts computed tuple corners. Public booleans (`union`, `subtract`, `intersect`, `hull`), mesh patterns (`linearArray`, `gridArray`, `circularArray`), transforms (`translate`, `rotate`, `scale`, …) and mesh methods accept concrete and deferred operands in the same expression.

The `mesh`, `contour`, and `vector` expression tags return `Computed<AMesh>`, `Computed<AContour>`, and `Computed<Vector>` for concrete, promised, and computed interpolations alike. Tag creation does not resolve operands or evaluate the expression; interpolations are tracked as dependencies, so invalidating an operand invalidates the expression and any chained operation, and re-evaluation uses current operand values under the active generation scope. Expression syntax, operand, and result-type errors reject computation instead of throwing at creation. Resolve a concrete value explicitly with `.compute()` or `resolveComputable`; bare `await` on a computed tag returns the wrapper. A sculpt can return a mesh expression directly — for example `` mesh`${body} - ${tool}` `` — and chain transforms or extrusion before computation; see the [DSL guide](./dsl.md) and the plate demo under [Solid booleans](./solid-booleans.md).

A sculpt can return a deferred expression such as `subtract(union(hollow, studs, outerTubes), bores)` with the cavity and bores also computed, without author-side `.compute()` calls, mesh casts or execution caches. Viewer and CLI resolve the returned `Computed` expression at the evaluation boundary.

### Result wrapping

The facade supports same-class chaining, resolves registered result types through their prototype chain, and keeps plain results computable.

When a lifted function asynchronously returns a subclass of a registered counter base, the caller can chain the registered counter methods before awaiting the result.

When a marked value method returns a number, computing its wrapper resolves to that number.

When a lifted object resolves to a registered class and a queued call targets an unexposed method, computing the queued call rejects without invoking the method.

## See also

- [Getting started](./quickstart.md)
