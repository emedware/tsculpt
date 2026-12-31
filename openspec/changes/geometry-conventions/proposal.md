# Proposal

## Why

Printing works in millimetres while scene formats can use metres and different axes. Converting placements and tolerances independently risks changing scale or orientation twice.

## What Changes

- Declare length units and a coordinate basis per model with legacy-compatible defaults.
- Provide dimensional conversions and lightweight geometry references with placements.

## Capabilities

### New Capabilities
- `geometry-conventions` covers dimensional conversion and placement semantics.

### Modified Capabilities

## Impact

After surfaces, before generation-profiles. Reuse local frames and preserve existing multipart millimetre input and raw numeric APIs. No scene runtime in core.
