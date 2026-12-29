# Proposal

## Why

Uniform radii cannot blend a thin rib into a larger boss.

## What Changes

- The public API will interpolate radius along selected chains, handle junctions and locate infeasible blends.
- When two stations at the same distance prescribe different radii, the operation will reject the conflict with station IDs.

## Capabilities

### New Capabilities

- `variable-fillets` — Variable-radius fillets.

### Modified Capabilities

None.

## Impact

Affects src/core public and computed geometry APIs. Builds on add-persistent-selection and extend-solid-fillet-selection. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
