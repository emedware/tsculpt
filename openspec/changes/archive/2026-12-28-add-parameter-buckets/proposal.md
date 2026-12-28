# Proposal

## Why

The Vite metadata extractor stores one flat map per function. Matching parts can silently receive different dimensions.

## What Changes

- Model parameters will share one value per exact case-sensitive label within one sculpt file regardless of nesting, export, order or binding name. The viewer and CLI will reconstruct only each export’s declared arguments.
- Conflicting types, units, bounds, choices or defaults will identify both paths and stop managed evaluation. Distinct labels and files will remain independent.
- Flat controls, nested defaults, units and optional presentation groups will coexist without requiring a second declaration.

## Capabilities

### New Capabilities

- `parameter-buckets` — Shared labels and nested function arguments.

### Modified Capabilities

None.

## Impact

Affects src/vite/paramMetadata.ts, src/core/types/parameters.ts, CLI compiler and coat-rack example. Builds on existing labeled signatures. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
