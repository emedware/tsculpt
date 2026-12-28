# Proposal

## Why

Parameters.vue divides globals from model values, while conditional geometry can change which controls matter during editing.

## What Changes

- The viewer will display the union of model controls and reachable built-in and library controls, distinguishing active, conditional and disabled unrelated values. Search, collapsible groups and a relevant-only toggle will preserve hidden values.
- Library buckets will be namespaced. Preview and final quality will be independently configurable. Edits will invalidate dependent computations without affecting other open files or concurrent exports.
- Controls will support units, conditional visibility, derived dimensions, cross-field validation and read-only outputs such as mass and cost. Cycles will identify their path.

## Capabilities

### New Capabilities

- `parameter-workspace` — Relevant controls and isolated updates.

### Modified Capabilities

None.

## Impact

Affects src/client/components/Parameters.vue, src/core/computed/base.ts and worker evaluation. Builds on add-parameter-buckets. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
