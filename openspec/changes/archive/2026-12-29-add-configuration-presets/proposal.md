# Proposal

## Why

Re-entering printer, material and assembly values makes comparisons across exports difficult to reproduce.

## What Changes

- Users will save, compare, inherit and compose complete or bucket presets, lock fields against preset changes and reset a field, bucket or model. Only the viewer will optionally restore last-used state.
- CLI will support named variants, selected exports and Cartesian matrices with deterministic distinct output paths and a resolved settings manifest.
- Cyclic inheritance, incompatible profiles and duplicate output paths will fail before batch writes.

## Capabilities

### New Capabilities

- `configuration-presets` — Reusable presets and batch variants.

### Modified Capabilities

None.

## Impact

Affects viewer parameter workspace and CLI compile orchestration. Builds on add-parameter-files. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
