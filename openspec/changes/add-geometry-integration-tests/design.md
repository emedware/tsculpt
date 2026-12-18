# Design

## Context

Vitest uses fake boolean services, extrusion tests fall back to JS, and extrusion/math crates have no native tests. Relevant implementation resides in vite.config.ts, src/algorithms/op3.tester.ts, crates/ts-extrude, crates/ts-math and e2e. See proposal.md for scope. Findings come from the preceding source review and targeted reproductions.

## Goals / Non-Goals

Deliver the specified regression behavior and preserve unrelated public API behavior. Avoid broader algorithm or UI redesign.

## Decisions

Add a distinct real-backend integration configuration alongside fast facade tests. Verify backend identity and fail when required WASM is unavailable. Cover booleans, extrusion, transforms, math, and file round trips with analytic fixtures. Add native tests for extrusion and math. Reuse regressions owned by individual fixes rather than duplicating them.

Use the existing project dependencies and focused regression fixtures. A broad rewrite would expand risk without strengthening the stated acceptance criteria.

Coordinate with coordinate with individual fixes. For changes touching shared modules, preserve behavior already established by earlier changes and rerun their affected tests.

## Risks / Trade-offs

- Shared implementation changes can affect other consumers. Run the affected native, TypeScript, or browser tests alongside the specific regression.
- Previously accepted faulty behavior can be relied upon accidentally. Document the corrected behavior and any compatibility change in the relevant documentation.

## Migration Plan

Implement the scoped correction and its tests together. Run the existing affected checks and record results. Revert matching implementation and test changes together if rollback is necessary.
