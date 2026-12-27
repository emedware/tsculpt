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

### Requirement: Single initial render
The viewer SHALL render each newly selected entry once with resolved defaults and overrides.

#### Scenario: Load a parameterized entry
- **WHEN** entry parameters arrive after global settings
- **THEN** only the combined values trigger a render

### Requirement: Latest pending edit
Each viewer SHALL keep at most one running and one pending preview and ignore superseded results and errors.

#### Scenario: Three quick edits
- **WHEN** B and C arrive while A runs
- **THEN** C runs next, B never starts and export requested after C uses C

### Requirement: Deferred preview statistics
Geometry SHALL be displayable before analysis completes and only matching statistics SHALL appear.

#### Scenario: Late statistics
- **WHEN** analysis of A finishes after B appears
- **THEN** A statistics stay hidden and B receives its own analysis

### Requirement: Delayed progress
The cog SHALL appear only after 100 ms of continuous pending geometry and clear on completion, failure or navigation.

#### Scenario: Short render
- **WHEN** geometry arrives after 60 ms while statistics remain pending
- **THEN** the cog never appears

#### Scenario: Longer edit
- **WHEN** a refresh remains pending past 100 ms
- **THEN** the cog appears over the previous mesh until the latest geometry settles
