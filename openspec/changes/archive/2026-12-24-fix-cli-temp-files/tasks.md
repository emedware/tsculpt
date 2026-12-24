# Tasks

> Status (2026-12-24): implemented in `src/cli/compiler.ts` — each compile
> exclusively creates `<sculpt>.<uuid>.temp.mjs` beside the source (`wx`),
> imports it via the pre-existing `pathToFileURL` call, and removes only its
> own file in `finally` (partial-write failures also clean up unless EEXIST).
> Verification: `npm run check:type` clean; `npm test` 348 passed (16 in
> `src/cli/compiler.test.ts`, whose stale-edit, concurrent-distinct-URL, and
> legacy-sentinel tests fail deterministically against the pre-fix shared-path
> code); earlier related regression `npm run test:cli-packaged` passes with
> real ts-csg WASM execution (subtraction: 2,893 triangles, volume 7437.1;
> degenerate=0, badEdges=77 recorded as backend metrics) and now also covers
> the escaped-path (`sub dir #1/model.sculpt.ts`) scenario plus sentinel
> preservation through the packaged bin under plain Node. The no-stale-cache
> guarantee covers the sculpt entry file; relatively-imported helpers remain
> URL-cached within a process (documented known limit).

## 1. Scoped implementation and regressions

- [x] 1.1 Add a regression exercising the observed failure in src/cli/compiler.ts. Verify the current behavior fails the stated scenario or demonstrates the coverage gap.
- [x] 1.2 Implement the design decisions and focused edge cases. Verify that when users compile the same source concurrently and again after editing it, each compilation evaluates its own current source and cleans only its own temporary file.
- [x] 1.3 Document corrected behavior, supported limits, and compatibility effects in the affected project documentation. Verify examples agree with regression output.

## 2. Integration

- [x] 2.1 Coordinate with none and run affected existing tests plus the project type check where applicable. Verify earlier related regression coverage remains passing and record actual backend execution where geometry is involved.
