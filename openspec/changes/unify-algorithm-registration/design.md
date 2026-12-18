# Design

## Context

Worker registration lists JSCAD before ts-csg while Vite lists ts-csg first, and registration chooses the first service. Relevant implementation resides in src/worker/vite.worker.ts, src/vite/di.ts, vite.config.ts and src/core/ts/di.ts. See proposal.md for scope. Findings come from the preceding source review and targeted reproductions.

## Goals / Non-Goals

Deliver the specified regression behavior and preserve unrelated public API behavior. Avoid broader algorithm or UI redesign.

## Decisions

Extract one explicit runtime backend order with WASM preferred and JSCAD available as fallback. Have browser and CLI consume this policy. Keep fake test services isolated to computation unit tests. Verify duplicate initialization is idempotent without swallowing unrelated DI failures.

Use the existing project dependencies and focused regression fixtures. A broad rewrite would expand risk without strengthening the stated acceptance criteria.

Coordinate with none. For changes touching shared modules, preserve behavior already established by earlier changes and rerun their affected tests.

## Risks / Trade-offs

- Shared implementation changes can affect other consumers. Run the affected native, TypeScript, or browser tests alongside the specific regression.
- Previously accepted faulty behavior can be relied upon accidentally. Document the corrected behavior and any compatibility change in the relevant documentation.

## Migration Plan

Implement the scoped correction and its tests together. Run the existing affected checks and record results. Revert matching implementation and test changes together if rollback is necessary.
