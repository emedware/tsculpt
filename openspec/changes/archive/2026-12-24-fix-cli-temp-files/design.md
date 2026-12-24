# Design

## Context

Compilation writes a predictable source-adjacent .temp.js file and imports a reusable module URL. Relevant implementation resides in src/cli/compiler.ts. See proposal.md for scope. Findings come from the preceding source review and targeted reproductions.

## Goals / Non-Goals

Deliver the specified regression behavior and preserve unrelated public API behavior. Avoid broader algorithm or UI redesign.

## Decisions

Create exclusively allocated unique temporary module filenames beside the source to preserve relative imports. Keep the existing pathToFileURL import for escaped paths (already used before this change; preserved and now covered by a packaged-CLI escaped-path scenario) and always clean up in finally. Unique URLs avoid stale module caching and concurrent collisions. Do not overwrite preexisting files.

Use the existing project dependencies and focused regression fixtures. A broad rewrite would expand risk without strengthening the stated acceptance criteria.

Coordinate with none. For changes touching shared modules, preserve behavior already established by earlier changes and rerun their affected tests.

## Risks / Trade-offs

- Shared implementation changes can affect other consumers. Run the affected native, TypeScript, or browser tests alongside the specific regression.
- Previously accepted faulty behavior can be relied upon accidentally. Document the corrected behavior and any compatibility change in the relevant documentation.

## Migration Plan

Implement the scoped correction and its tests together. Run the existing affected checks and record results. Revert matching implementation and test changes together if rollback is necessary.
