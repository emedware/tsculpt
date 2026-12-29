# Proposal

## Why

Printable parts require process settings that would clutter unrelated models and can double-count slicer corrections.

## What Changes

- Only reachable manufacturing controls will appear. Printer settings will include model, nozzle, layer height and volume. Material settings will include density, shrinkage and wall guidance. Validation will expose overridable wall, feature and overhang limits.
- Users will generate labeled gap coupons and store press, snug, sliding and loose fits per process, material, printer, orientation and feature type. A missing requested calibration will be diagnosed.
- Opt-in XY and Z shrinkage, internal hole correction and first-layer relief will retain nominal dimensions for comparison and flag duplicate declared slicer corrections.

## Capabilities

### New Capabilities

- `manufacturing-profiles` — Optional printer and material catalogs.

### Modified Capabilities

None.

## Impact

Affects optional tsculpt/manufacturing entry point, package exports and profile editor. Builds on add-configuration-presets. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
