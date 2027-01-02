# Tasks

## 1. Computed DSL boundary

- [x] 1.1 Separate concrete expression evaluation from public `mesh`, `contour`, and `vector` tags; wrap each interpolation as a derived dependency and expose explicit computed return types. Keep `src/core/types/builders.ts` concrete vector tags on the concrete evaluator. Verify all-three-tag return types, concrete `v2`/`v3` construction and dimension errors in targeted tests.
- [x] 1.2 Add lifecycle and composition regressions to expression/facade tests: no operand evaluation at creation, concrete/promised/computed input parity, chaining and extrusion before compute, invalidation through a dependent chain, and scoped generation settings. Verify with the expression, public facade, and computed runtime test files.
- [x] 1.3 Migrate existing expression, curve, facade, and other concrete-consuming call sites from bare await to explicit resolution; migrate synchronous evaluation-error assertions to rejected computations. Verify existing precedence/operator tests remain meaningful and syntax/result-type failures reject computation.
- [x] 1.4 Update `press/docs/dsl.md` and `press/docs/computed-facade.md` with computed return values, explicit concrete access, deferred errors, and unchanged operators; update Chinese counterparts or mark translation pending. Review `press/spec-map.json` and retain the existing computed-facade mapping unless page/demo associations change. Verify examples against public types and run `npm --prefix press run check:docs`.
- [x] 1.5 Update affected shipped `skills/` guidance for expression composition and explicit resolution, checking at least the primitives, CSG, parametric, and manufacturing guides. Verify snippets against the public interface and run `npm run test:skills`; update discovery metadata only if its wording changes.

## 2. LEGO expression integration

- [x] 2.1 Preserve the user's LEGO edits while using `mesh` with subtraction and `|` unions in `composedBrick`, retaining its `Computed<AMesh>` contract and removing the obsolete commented alternative. Verify type checking and targeted LEGO integration coverage for brick and plate dimensions, closure, and equivalence to public-operation composition.
- [x] 2.2 Review existing Press demos for concrete DSL consumers and migrate affected ones; demonstrate a directly returned computed mesh expression on the mapped documentation page using an existing suitable demo where possible. If a runnable demo changes, register its association in `press/spec-map.json`, update its page inclusion/translation as needed, and run `npm --prefix press run check:demos` and `npm --prefix press run check:docs`.

## 3. Integration verification

- [x] 3.1 Run targeted expression, public facade, curves, vector builder, and LEGO integration tests and the repository type/declaration checks appropriate to the changed public signatures; verify no casts or widened return annotations conceal the original mismatch.
- [x] 3.2 Run `npm run test:smoke` locally during implementation and after review fixes, plus targeted tests for each changed area. Run `npm --prefix press run check:docs` for the final documentation/spec result and validate this change with `openspec validate computed-dsl-tags --strict`. Record results and any remaining compatibility limitations.
