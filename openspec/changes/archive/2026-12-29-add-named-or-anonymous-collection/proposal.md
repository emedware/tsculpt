# Proposal

## Why

Authors repeat an id field for each named hole, mating feature or fillet station. A keyed record lets them express identity directly while arrays remain convenient for generated data and anonymous stations.

## What Changes

- Export `NamedCollection<T>` and `NamedOrAnonymousCollection<T>` for readonly inputs.
- Accept keyed records in explicit loft holes, mating features and fillet station options. Preserve all existing array forms and their ID rules.
- Keep computed evaluations, mesh results and diagnostics consistent across equivalent inputs.

## Capabilities

### New Capabilities

- `named-collections` defines how record keys supply IDs across modeling APIs.

### Modified Capabilities

- `solid-loft` accepts explicit keyed holes in concrete and computed sections.
- `mating-fits` accepts keyed feature footprints and reports their keys on failure.
- `solid-fillet-chamfer` accepts keyed station options through the solid fillet API.

## Impact

Changes public TypeScript input unions, core normalization and computed wrappers, tests, Press and authoring guides. Existing array calls remain valid. Consumers reading collection fields may need to narrow the union before calling array methods. Calibration records and generated outputs remain unchanged. No new dependencies.
