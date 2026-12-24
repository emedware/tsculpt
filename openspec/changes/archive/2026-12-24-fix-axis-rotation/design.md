# Design

## Context

Axis-aligned rotation shortcuts discard the sign of negative axes. Relevant implementation resides in src/core/types/mesh.ts and its tests. See proposal.md for scope. Findings come from the preceding source review and targeted reproductions.

## Goals / Non-Goals

Deliver the specified regression behavior and preserve unrelated public API behavior. Avoid broader algorithm or UI redesign.

## Decisions

Multiply shortcut angles by the normalized axis sign. Retain rotation-vector magnitude semantics when angle is omitted. Define zero-vector rotation as identity and test it explicitly.

Use the existing project dependencies and focused regression fixtures. A broad rewrite would expand risk without strengthening the stated acceptance criteria.

Coordinate with none. For changes touching shared modules, preserve behavior already established by earlier changes and rerun their affected tests.

## Risks / Trade-offs

- Shared implementation changes can affect other consumers. Run the affected native, TypeScript, or browser tests alongside the specific regression.
- Previously accepted faulty behavior can be relied upon accidentally. Document the corrected behavior and any compatibility change in the relevant documentation.

## Migration Plan

Implement the scoped correction and its tests together. Run the existing affected checks and record results. Revert matching implementation and test changes together if rollback is necessary.
