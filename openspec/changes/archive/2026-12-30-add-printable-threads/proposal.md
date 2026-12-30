# Proposal

## Why

Cylinder offsets cannot control helical flank gaps.

## What Changes

- The public API will generate matching internal and external threads from pitch, profile, handedness, starts, engagement length, lead-in and flank clearance.
- When the chosen clearance erases the crest, the operation will report the conflicting profile dimensions and reject the pair.

## Capabilities

### New Capabilities

- `printable-threads` — Threads.

### Modified Capabilities

None.

## Impact

Affects the optional manufacturing library and viewer diagnostics. Builds on add-mating-fits and add-guided-sweep. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
