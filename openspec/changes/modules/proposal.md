# Proposal

## Why

Workspace settings and exporters currently depend on built-in knowledge of each workflow. An imported package should be able to contribute tools for one entry without affecting another.

## What Changes

- Discover optional descriptors per model and expose namespaced controls and surface tools.
- Resolve declared module dependencies and optional contributions to existing workspaces without loading child modules from their parents.
- Keep global generation controls accessible even when sampling happens inside primitives.
- Register formats separately from targets and automatically validate the exact prepared output.

## Capabilities

### New Capabilities
- `module-contributions` covers discovery, scoped parameters and surface tools.
- `output-targets` covers target preparation, format registration and automatic checks.

### Modified Capabilities
- `parameter-workspace` keeps global generation controls accessible even when sampling happens inside primitives.

## Impact

Requires surfaces. Affects Vite discovery, CLI evaluation, parameter workspace, worker snapshots and export UI. Existing library buckets and raw exporters stay available.
