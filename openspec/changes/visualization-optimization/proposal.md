# Proposal

## Why

A house walkthrough and a mobile asset can both benefit from reduced geometry. Ordinary scene exports should incur no optimization work or setup.

## What Changes

- Offer optional triangle budgets and named levels of detail (LODs) through tsculpt/visualization/optimization.
- Reuse core reduction and parent scene preparation, preserving topology, seams and repeated instances.
- Report achieved counts and validate every level before publishing separate GLB files.

## Capabilities

### New Capabilities
- `visualization-optimization` covers optional scene reduction and level delivery.

### Modified Capabilities

## Impact

Requires visualization-module and its module composition and attribute dependencies. Adds a package subpath and scoped providers for browser and CLI. Core decimation, the parent writer and raw exports keep their defaults.
