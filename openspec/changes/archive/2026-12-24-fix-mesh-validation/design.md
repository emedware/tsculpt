# Design

## Context

A cube with one reversed triangle is incorrectly classified printable. Relevant implementation resides in src/core/geometry-utils.ts and src/client/components/EntryViewer.vue. See proposal.md for scope. Findings come from the preceding source review and targeted reproductions.

## Goals / Non-Goals

Deliver the specified regression behavior and preserve unrelated public API behavior. Avoid broader algorithm or UI redesign.

## Decisions

Add directed-edge consistency, finite-coordinate, valid-index, and zero-area checks before printable classification. Preserve existing status values where possible and expose precise diagnostics. Validate local orientation independently of total signed volume. This change does not claim exhaustive geometric self-intersection detection.

Use the existing project dependencies and focused regression fixtures. A broad rewrite would expand risk without strengthening the stated acceptance criteria.

Coordinate with none. For changes touching shared modules, preserve behavior already established by earlier changes and rerun their affected tests.

## Risks / Trade-offs

- Shared implementation changes can affect other consumers. Run the affected native, TypeScript, or browser tests alongside the specific regression.
- Previously accepted faulty behavior can be relied upon accidentally. Document the corrected behavior and any compatibility change in the relevant documentation.

## Migration Plan

Implement the scoped correction and its tests together. Run the existing affected checks and record results. Revert matching implementation and test changes together if rollback is necessary.
