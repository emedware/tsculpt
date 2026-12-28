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

### Requirement: Crease-aware preview shading

In solid and solid-with-edges modes the viewer SHALL smooth shading across shared edges where adjacent face normals differ by less than 30° and preserve creases at 30° or more. Corners on opposite sides of any shared edge at 30° or more SHALL NOT be unified at either endpoint vertex, even if a third face bridges them through smooth edges at that vertex; in that case the bridged corners at that vertex are split individually. Shading SHALL preserve source geometry, statistics and export.

#### Scenario: Flat cap meets a vertical wall
- **WHEN** a 48-sided stud with a planar triangulated cap is displayed under directional lighting
- **THEN** the cap has a consistent surface normal through its rim without radial shading patches
- **AND** shading varies smoothly around the cylindrical wall

#### Scenario: Faces meet at the cutoff
- **WHEN** two planar faces have normals separated by exactly 30°
- **THEN** each face retains its own shading normal along the shared edge

#### Scenario: Crease bridged by a third face at a vertex
- **WHEN** three faces meet at a vertex where the first two share a smooth edge, the last two share a smooth edge, but the first and third meet at an edge of 30° or more
- **THEN** the first and third faces retain distinct shading normals at that vertex (the bridged group is split)

#### Scenario: Switch display modes and export
- **WHEN** a user switches between solid, wireframe and solid with edges and exports the model
- **THEN** the wireframe follows the source triangles and statistics and exported triangles remain unchanged

### Requirement: Elapsed pending-preview progress

While a render or analysis remains pending past the 100 ms delayed indicator, the viewer SHALL show elapsed time in seconds, updating while work is in flight, and SHALL clear it when the latest geometry and statistics settle, on failure or on navigation.

#### Scenario: Long render shows elapsed time

- **WHEN** a render remains pending past 100 ms for 2.4 seconds
- **THEN** the viewer shows continuously increasing elapsed seconds alongside the pending indicator
- **AND** the elapsed display clears when geometry arrives and statistics settle

#### Scenario: Short render keeps the current behavior

- **WHEN** geometry and statistics both arrive after 60 ms
- **THEN** no elapsed progress is shown

#### Scenario: Analysis-only stall shows elapsed progress and cancel

- **WHEN** geometry arrives quickly but analysis remains pending past 100 ms
- **THEN** the viewer shows elapsed seconds and a cancel action for the pending analysis
- **AND** cancelling keeps the displayed geometry, discards the pending statistics and clears the pending state

### Requirement: Cancel pending preview with worker restart

While a preview is pending, the viewer SHALL offer a cancel action that discards the running job and any queued pending edit by replacing the render worker, keeps the previous displayed mesh visible and shows a cancelled status; the next edit SHALL render normally on the new worker.

#### Scenario: Cancel a long render

- **WHEN** the user cancels a render that has been pending for seconds
- **THEN** the in-flight request is rejected by discarding its worker, the previous mesh stays displayed, and a cancelled state is shown
- **AND** a subsequent parameter edit renders on the fresh worker and its latest geometry and statistics display

#### Scenario: Cancel does not let a stale result win

- **WHEN** a cancelled worker's result arrives after cancellation or after a new edit was submitted
- **THEN** the stale result is ignored and cannot replace the displayed mesh or statistics

#### Scenario: Export after cancel uses the preserved mesh

- **WHEN** the user cancels a pending render and then opens Export or Repair
- **THEN** the preserved previous mesh and its statistics are used, and no cancelled-job error surfaces

### Requirement: Finite worker request timeout

Worker requests SHALL time out after a finite configurable default (120 seconds unless overridden), reject with an error naming the request type and timeout, and replace a timed-out worker so subsequent previews can proceed.

#### Scenario: Stuck request times out and recovers

- **WHEN** a worker request receives no response within the configured timeout
- **THEN** its promise rejects with a descriptive timeout error and the viewer leaves the pending state with an error status
- **AND** the worker is replaced and the next render succeeds

#### Scenario: Configured timeout

- **WHEN** the host configures a different timeout for worker requests
- **THEN** requests use that value for both timeout scheduling and the error message
