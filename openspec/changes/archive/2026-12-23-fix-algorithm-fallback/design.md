# Design

## Context

WASM initialization failures are rethrown despite a message promising JSCAD fallback. Relevant implementation resides in src/algorithms/ts-csg.ts and src/core/ts/di.ts. See proposal.md for scope. Findings come from the preceding source review and targeted reproductions.

## Goals / Non-Goals

Deliver the specified regression behavior and preserve unrelated public API behavior. Avoid broader algorithm or UI redesign.

## Decisions

Select JSCAD when WASM initialization or loading fails, through explicit backend dispatch. Cache successful initialization and issue an actionable warning once. Do not mask geometry computation errors as initialization failures. Depend on shared registration policy.

Use the existing project dependencies and focused regression fixtures. A broad rewrite would expand risk without strengthening the stated acceptance criteria.

Coordinate with unify-algorithm-registration. For changes touching shared modules, preserve behavior already established by earlier changes and rerun their affected tests.

## Risks / Trade-offs

- Shared implementation changes can affect other consumers. Run the affected native, TypeScript, or browser tests alongside the specific regression.
- Previously accepted faulty behavior can be relied upon accidentally. Document the corrected behavior and any compatibility change in the relevant documentation.

## Migration Plan

Implement the scoped correction and its tests together. Run the existing affected checks and record results. Revert matching implementation and test changes together if rollback is necessary.
