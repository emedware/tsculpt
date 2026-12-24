# Design

## Context

Browser export swaps Y/Z while CLI preserves source axes. Relevant implementation resides in src/io/jscadGen.ts and src/cli/compiler.ts. See proposal.md for scope. Findings come from the preceding source review and targeted reproductions.

## Goals / Non-Goals

Deliver the specified regression behavior and preserve unrelated public API behavior. Avoid broader algorithm or UI redesign.

## Decisions

After fix-export, use source coordinates consistently for browser and CLI STL/OBJ output. Remove the browser-only swap and winding reversal. Document the browser orientation compatibility change. Update fix-export acceptance tests after that proposal is implemented. Import conventions remain outside this change.

Use the existing project dependencies and focused regression fixtures. A broad rewrite would expand risk without strengthening the stated acceptance criteria.

Coordinate with fix-export. For changes touching shared modules, preserve behavior already established by earlier changes and rerun their affected tests.

## Risks / Trade-offs

- Shared implementation changes can affect other consumers. Run the affected native, TypeScript, or browser tests alongside the specific regression.
- Previously accepted faulty behavior can be relied upon accidentally. Document the corrected behavior and any compatibility change in the relevant documentation.

## Migration Plan

Implement the scoped correction and its tests together. Run the existing affected checks and record results. Revert matching implementation and test changes together if rollback is necessary.
