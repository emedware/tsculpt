# Proposal

## Why

Topological printability misses thin walls and small details.

## What Changes

- The public API will highlight thin walls, weak pin sections, narrow slots and undersized embossed or engraved details against a selected process profile. Report measured values and locations.
- When the resolution cannot distinguish a narrow slot, the operation will return an unresolved measurement with the required refinement.

## Capabilities

### New Capabilities

- `print-feature-analysis` — Wall and feature analysis.

### Modified Capabilities

None.

## Impact

Affects the optional manufacturing library and viewer diagnostics. Builds on add-manufacturing-profiles. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
