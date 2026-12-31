# Proposal

## Why

The compile command merges project defaults and inline JSON. The viewer needs a common portable representation for entire models and individual buckets.

## What Changes

- Viewer and compile will read and write versioned YAML and JSON, preserving inactive values, nested argument reconstruction and library namespaces. Partial documents will leave unspecified defaults intact.
- Later sources will override earlier ones in order of declaration defaults, project defaultParams, ordered profiles, document values and explicit --params. Resolution will expose the winning source.
- Unknown or duplicate keys, incompatible versions, invalid types, units or bounds and conflicting migration aliases will report the document path before changing state or writing output.

## Capabilities

### New Capabilities

- `parameter-files` — Portable parameter documents.

### Modified Capabilities

None.

## Impact

Affects src/cli/commands/compile.ts, src/cli/compiler.ts and viewer load/save. Builds on add-parameter-buckets and add-parameter-workspace. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
