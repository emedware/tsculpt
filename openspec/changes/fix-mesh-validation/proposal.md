# Proposal

## Why

A cube with one reversed triangle is incorrectly classified printable.

## What Changes

- Add directed-edge consistency, finite-coordinate, valid-index, and zero-area checks before printable classification. Preserve existing status values where possible and expose precise diagnostics. Validate local orientation independently of total signed volume. This change does not claim exhaustive geometric self-intersection detection.
- Add focused regression coverage and document observable behavior.

## Capabilities

### New Capabilities

- `mesh-validation` covers the behavior described by this change.

### Modified Capabilities

None.

## Impact

Affected areas include src/core/geometry-utils.ts and src/client/components/EntryViewer.vue. Dependencies and coordination include none. Keep unrelated model and geometry changes outside scope.
