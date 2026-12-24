# Design

## Context

CLI boolean compilation fails with No registration done/pending. Relevant implementation resides in src/cli/compiler.ts and src/core/ts/di.ts. See proposal.md for scope. Findings come from the preceding source review and targeted reproductions.

The registration fix itself landed in `8f8d3e5` under the archived
`unify-algorithm-registration`. Verification during this change (pack the
built library, install the tarball into a scratch consumer, compile
`box({ radius: 10 }).subtract(cylinder({ radius: 3, height: 30 }))` through
the packaged `tsculpt` bin) shows the CLI contract now holds — exit 0,
deterministic byte-identical rerun, bounding box exactly 20×20×20,
2,556 triangles, volume 7437.09 vs analytic 7434.51 (+0.035%) — but the
ts-csg backend output is not watertight: the shipped
`skills/tsculpt-validation/scripts/check-stl.mjs` reports
`degenerate=2` and `badEdges=508` on that STL. Epsilon pairing found 0/508
of those boundary edges have a counterpart within 1e-4, so the open cap
seam is a genuine ts-csg defect, not a float-key artifact of the checker.
A box−box subtraction is watertight (`badEdges=0`, volume exact at 7280)
but still emits 3 degenerate rim triangles, pointing at the same backend
boundary work tracked by `fix-csg-intersection`.

## Goals / Non-Goals

Deliver the specified regression behavior and preserve unrelated public API behavior. Avoid broader algorithm or UI redesign.

Non-goal: repairing ts-csg output watertightness or degenerate rim triangles inside this CLI change. Those are backend-boundary defects for `fix-csg-intersection` (and mesh repair if needed); this change only guarantees the CLI-visible compilation contract.

## Decisions

Initialize the packaged CLI geometry services once before evaluating sculpt exports, using a shared initializer after unify-algorithm-registration. Keep primitive compilation working and avoid duplicate-registration failures.

Use the existing project dependencies and focused regression fixtures. A broad rewrite would expand risk without strengthening the stated acceptance criteria.

The packaged regression asserts the CLI-visible contract (exit 0, no DI registration error, valid nonempty binary STL, bounding box and analytic volume within tolerance) and records backend quality metrics (degenerate triangles, boundary edges) separately. Tightening the regression to require watertight, degenerate-free output waits until the ts-csg backend fix lands; asserting it now would either fail permanently or force weakening the check silently.

Coordinate with unify-algorithm-registration. For changes touching shared modules, preserve behavior already established by earlier changes and rerun their affected tests. Coordinate the recorded ts-csg metrics with fix-csg-intersection as its follow-up evidence.

## Risks / Trade-offs

- Shared implementation changes can affect other consumers. Run the affected native, TypeScript, or browser tests alongside the specific regression.
- Previously accepted faulty behavior can be relied upon accidentally. Document the corrected behavior and any compatibility change in the relevant documentation.
- Recording backend defects as metrics instead of failures could let a future regression hide behind them; mitigate by keeping the metrics printed in the regression output and linked to fix-csg-intersection, and re-tightening the assertions when that fix lands.

## Migration Plan

Implement the scoped correction and its tests together. Run the existing affected checks and record results. Revert matching implementation and test changes together if rollback is necessary.
