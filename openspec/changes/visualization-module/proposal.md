# Proposal

## Why

Architectural walkthroughs, products and interactive assets share visual materials and scene structure. A model author should be able to export a furnished house without selecting a game platform or configuring mesh reduction.

## What Changes

- Expose tsculpt/visualization with surface materials, shading, optional mapping and texture references.
- Compose static scenes from named nodes, shared geometry, cameras and lights.
- Register a visualization target and GLB writer with automatic scene validation. Preserve full source detail by default.

## Capabilities

### New Capabilities
- `visualization-export` covers scene composition, visual properties and validated static delivery.

### Modified Capabilities

## Impact

Requires modules, export-workspace and geometry-attributes. Adds an independent package subpath for browser and CLI. Optional optimization is a downstream consumer. No manufacturing or architecture package is required.
