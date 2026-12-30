# Proposal

## Why

Sweep twist alone cannot deform a finished assembly component.

## What Changes

- The public API will parametrically deform complete solids with nonlinear bends, twists and other deformation fields.
- When a mapping collapses distinct faces into zero area, the operation will report the affected faces and preserve the original.

## Capabilities

### New Capabilities

- `solid-deformation` — Bend, twist and deformation.

### Modified Capabilities

None.

## Impact

Affects src/core public and computed geometry APIs. Builds on add-local-coordinate-frames. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
