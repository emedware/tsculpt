# Proposal

## Why

The single-mesh file handler cannot retain independent body placement.

## What Changes

- The public API will preserve independent bodies, names, units, assembly placement and print transforms in a 3MF project or separate part files.
- When duplicate IDs or nonfinite transforms are supplied, the operation will reject before writing any package or part files.

## Capabilities

### New Capabilities

- `multipart-export` — Multi-part export.

### Modified Capabilities

None.

## Impact

Affects src/io, CLI and viewer export. Builds on add-local-coordinate-frames. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
