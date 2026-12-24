# Tasks

> Status (2026-12-23): the CLI initialization and the sculpt import rewrite
> landed in `8f8d3e5` under `unify-algorithm-registration` (`compileMesh` now
> registers the runtime backends through the shared order, and
> `rewriteTsculptImports` shares the bundle's DI instance). Packaged-install
> verification (`scripts/test-cli-packaged.mjs` via
> `npm run test:cli-packaged`: npm pack → scratch consumer → packaged
> `tsculpt compile` of `box({ radius: 10 }).subtract(cylinder({ radius: 3,
> height: 30 }))` and a primitive-only sculpt) passes: exit 0 with no
> `No registration done/pending` in combined stdout/stderr, 2,556
> triangles, bounding box exactly 20×20×20, volume 7437.09 vs analytic
> 7434.51 (+0.035%), and `[CsgResultMesh]` evidence (no JSCAD-fallback
> markers) attributing the subtraction to the ts-csg WASM backend. The
> ts-csg output is not watertight for this through-cylinder case
> (`degenerate=2`, `badEdges=508`, 0/508 boundary edges with a geometric
> counterpart within 1e-4 — a genuine cap-seam defect; box−box subtraction
> likewise emits 3 degenerate rim triangles while remaining watertight).
> Per the revised spec/design, the regression asserts the CLI-visible
> contract and records those backend metrics separately; watertightness
> is a `fix-csg-intersection` follow-up, not a CLI-registration failure.
> All tasks below are complete; nothing in this change remains open
> except that backend follow-up.

## 1. Scoped implementation and regressions

- [x] 1.1 Add a packaged-CLI regression (`scripts/test-cli-packaged.mjs`) exercising the observed failure mode in src/cli/compiler.ts and src/core/ts/di.ts: pack, install into a scratch consumer, compile a subtraction sculpt and a primitive-only sculpt through the packaged bin. Assert the CLI contract (exit 0, no `No registration done/pending`, valid nonempty binary STL, bounding box and analytic volume within tolerance); record degenerate-triangle and boundary-edge metrics separately without failing on them.
- [x] 1.2 Implement the design decisions and focused edge cases. Verify the packaged-CLI subtraction scenario meets the revised spec criteria (exit/STL/bounding-box/volume, no DI error) — not unconditional watertightness, which depends on the ts-csg follow-up.
- [x] 1.3 Document corrected CLI behavior, supported limits, and compatibility effects in the affected project documentation, including the known ts-csg cap-seam/degenerate-rim limitation. Verify examples agree with regression output.

## 2. Integration

- [x] 2.1 Coordinate with unify-algorithm-registration (landed) and fix-csg-intersection (backend follow-up for the recorded metrics); run affected existing tests plus the project type check. Verify earlier related regression coverage remains passing and record actual ts-csg WASM backend execution and its quality metrics.
