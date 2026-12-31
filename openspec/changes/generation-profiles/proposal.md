# Proposal

## Why

Minimum edge length can silently undo accuracy requirements. Users need consistent quality across constructors and exports while retaining control over interactive performance.

## What Changes

- Add optional named reference profiles and local viewer quality preferences.
- Resolve sampling constraints together, distinguish grain from geometric deviation and audit all geometry families.
- **BREAKING** For conflicting automatic constraints, accuracy takes precedence over minimum edge length. Report relaxed preferences. Preserve compatible legacy settings and explicit counts.

## Capabilities

### New Capabilities
- `generation-profiles` covers profile selection, validation, inheritance and independent preview settings.

### Modified Capabilities
- `control-parameters` defines priorities and adaptive sampling under active accuracy limits.
- `geometry-representation` clarifies construction-time sampling inputs.

## Impact

After surfaces, before modules. Affects core samplers, parameter files, preview settings, worker caches and CLI resolution. Modules retain responsibility for global section visibility and target contributions.
