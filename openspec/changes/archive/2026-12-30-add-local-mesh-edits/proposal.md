# Proposal

## Why

Whole-mesh edits repeatedly process distant unaffected triangles.

## What Changes

- The public API will rebuild only affected regions when editing a feature. Preserve untouched boundaries and selections, and measure work as unrelated geometry grows.
- When an edit crosses the original dirty boundary, the operation will expand the region or explicitly fall back to a validated rebuild.

## Capabilities

### New Capabilities

- `local-mesh-edits` — Local mesh modification.

### Modified Capabilities

None.

## Impact

Affects src/core public and computed geometry APIs. Builds on add-persistent-selection and add-surface-sewing. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
