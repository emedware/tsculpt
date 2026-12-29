# Proposal

## Why

Triangle indices change with tessellation, making index-based attachments unstable.

## What Changes

- The public API will name faces, edges and vertices in sculpt code. Track them across parameter edits and report lost or ambiguous references after splits or merges.
- When a face splits into two indistinguishable descendants, the operation will report ambiguity and both candidates instead of silently choosing one.

## Capabilities

### New Capabilities

- `persistent-selection` — Persistent face, edge and vertex selection.

### Modified Capabilities

None.

## Impact

Affects src/core public and computed geometry APIs. Builds on add-local-coordinate-frames. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
