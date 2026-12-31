# Proposal

## Why

Assembly instructions and architectural views both need reusable placements, cameras and visibility. They should work without texture processing or printer configuration.

## What Changes

- Expose tsculpt/scenes with shared definitions, named instances and hierarchical transforms.
- Provide cameras, saved views, visibility, exploded poses and ordered states for independent consumers.

## Capabilities

### New Capabilities
- `scene-composition` covers reusable scene structure, views and states.

### Modified Capabilities

## Impact

Requires modules and geometry-conventions. Adds a package subpath, evaluated scene data and viewer tools. Printing and visualization remain optional.
