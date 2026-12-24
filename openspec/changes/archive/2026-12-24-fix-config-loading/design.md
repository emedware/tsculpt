# Design

## Context

JS, CJS and TS configs are discovered but silently replaced with defaults, and -c uses only a directory. Relevant implementation resides in src/cli/config.ts and src/cli/commands/compile.ts and dev.ts. See proposal.md for scope. Findings come from the preceding source review and targeted reproductions.

## Goals / Non-Goals

Deliver the specified regression behavior and preserve unrelated public API behavior. Avoid broader algorithm or UI redesign.

## Decisions

Honor an explicit config filename exactly. Evaluate supported JS/CJS configs and transpile TS configs using the existing TypeScript dependency. Resolve paths with file URLs and key any cache by resolved config identity. Validate config values and report loading failures. Keep documented default merging.

Use the existing project dependencies and focused regression fixtures. A broad rewrite would expand risk without strengthening the stated acceptance criteria.

Coordinate with fix-cli-temp-files. For changes touching shared modules, preserve behavior already established by earlier changes and rerun their affected tests.

## Risks / Trade-offs

- Shared implementation changes can affect other consumers. Run the affected native, TypeScript, or browser tests alongside the specific regression.
- Previously accepted faulty behavior can be relied upon accidentally. Document the corrected behavior and any compatibility change in the relevant documentation.

## Migration Plan

Implement the scoped correction and its tests together. Run the existing affected checks and record results. Revert matching implementation and test changes together if rollback is necessary.
