# Proposal

## Why

Four shipped operations have kernel tests but lack focused, editable examples. A short runnable comparison lets authors inspect the effect of one parameter and gives maintainers coverage of the public interface.

## What Changes

- Add fillet/chamfer, shell, loft and text demos under `example/features/` using the four Done entries in [the inventory](../../../demos.md).
- Exercise viewer controls and compile default, named and boundary variants with assertions on the resulting geometry. Bundle a licensed local font fixture.

## Capabilities

### New Capabilities

- `feature-demos` — Runnable comparisons of shipped modeling operations.

### Modified Capabilities

None.

## Impact

Example files, example assets, CLI integration tests and browser checks. Uses current APIs independently of the planned selection and loft correspondence extensions.
