# Proposal

## Why

A closed shell may retain material despite a valid mesh.

## What Changes

- The public API will detect enclosed cavities and trapped material by orientation. Place drain and vent openings and recheck shell thickness and connectivity.
- When all candidate sites violate wall limits, the operation will retain the source and report the trapped chamber.

## Capabilities

### New Capabilities

- `cavity-drainage` — Hollow-part drainage.

### Modified Capabilities

None.

## Impact

Affects the optional manufacturing library and viewer diagnostics. Builds on add-shell-hollow and add-hole-features. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
