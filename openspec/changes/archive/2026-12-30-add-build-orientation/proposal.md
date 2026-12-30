# Proposal

## Why

Orientation trades bed adhesion against supports and fit quality.

## What Changes

- The public API will compare build directions for bed contact, overhangs, bridges, unsupported islands and critical fit surfaces. Offer self-supporting hole profiles and removable support geometry.
- When a requested support would block a protected fit surface, the operation will flag the conflict before adding geometry.

## Capabilities

### New Capabilities

- `build-orientation` — Orientation and supports.

### Modified Capabilities

None.

## Impact

Affects the optional manufacturing library and viewer diagnostics. Builds on add-print-feature-analysis. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
