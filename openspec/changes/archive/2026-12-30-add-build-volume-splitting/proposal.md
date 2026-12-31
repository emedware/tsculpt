# Proposal

## Why

Oversized solids need registration without exceeding the printer envelope.

## What Changes

- The public API will split oversized parts into printable pieces with registration keys, assembly clearance, glue relief and individually oriented exports.
- When no allowed split clears protected regions, the operation will report the obstructing constraints without emitting partial pieces.

## Capabilities

### New Capabilities

- `build-volume-splitting` — Build-volume splitting.

### Modified Capabilities

None.

## Impact

Affects the optional manufacturing library and viewer diagnostics. Builds on add-print-joints and add-build-orientation. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
