# mesh-preview Specification

## Purpose

The mesh preview can consume transferable typed geometry data directly while preserving display modes, statistics and export.

## Requirements

### Requirement: Typed mesh preview transport

The mesh preview SHALL consume transferable typed geometry data directly while preserving display modes, statistics and export.

#### Scenario: Render and export repeatedly

- **WHEN** a user changes a mesh parameter and then exports the preview
- **THEN** the viewer updates from transferred attributes, displays statistics and exports the latest geometry without detaching reusable data

### Requirement: Conditional preview rebuilds

The viewer SHALL update geometry-dependent overlays only when their inputs change or the active display mode requests them.

#### Scenario: Update a solid preview

- **WHEN** new geometry arrives with the same effective grid and edges hidden
- **THEN** the grid is reused and hidden edge geometry is deferred
