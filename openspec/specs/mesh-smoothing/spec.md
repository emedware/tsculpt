# mesh-smoothing Specification

## Purpose

Smooth mesh geometry with Laplacian vertex averaging while preserving face topology and optionally pinning open boundaries.

## Requirements

### Requirement: Laplacian smoothing

`AMesh.smooth(options)` SHALL move each vertex toward the average of its edge-connected neighbours by `factor` per iteration and return a new mesh with unchanged face topology; the input mesh SHALL NOT be mutated.

#### Scenario: Interior vertex moves toward neighbours

- **WHEN** a subdivided planar patch with an interior vertex is smoothed with default options
- **THEN** the interior vertex moves toward the average of its neighbours and the boundary vertices stay fixed

#### Scenario: Zero factor

- **WHEN** `factor` is 0
- **THEN** all vertex coordinates are unchanged

#### Scenario: Zero iterations

- **WHEN** `iterations` is 0
- **THEN** the result has the same vertices and faces as the source

#### Scenario: Topology is preserved

- **WHEN** any mesh is smoothed
- **THEN** the face index list is unchanged and the input mesh's vertices are unchanged

### Requirement: Boundary handling

By default boundary vertices (incident to edges shared by exactly one face) SHALL remain fixed; with `boundary: 'smooth'` they SHALL be smoothed using their existing neighbours.

#### Scenario: Open boundary fixed by default

- **WHEN** an open planar patch is smoothed with default options
- **THEN** boundary vertices keep their original coordinates

#### Scenario: Closed mesh shrinks

- **WHEN** a closed cube is smoothed with default options
- **THEN** every vertex moves inward, the mesh stays watertight and its volume decreases

#### Scenario: Smooth boundaries

- **WHEN** a closed cube is smoothed with `boundary: 'smooth'`
- **THEN** boundary handling does not pin vertices and the mesh still has the same face count

### Requirement: Parameter validation

`factor` SHALL be a finite number in `[0, 1]` and `iterations` a non-negative integer; invalid values SHALL throw descriptive errors.

#### Scenario: Factor out of range

- **WHEN** `factor` is greater than 1 or negative
- **THEN** a descriptive error is thrown

#### Scenario: Invalid iterations

- **WHEN** `iterations` is negative or fractional
- **THEN** a descriptive error is thrown

#### Scenario: Non-finite factor

- **WHEN** `factor` is NaN or infinite
- **THEN** a descriptive error is thrown

### Requirement: Computed smoothing access

`smooth` SHALL be exposed on the computed mesh facade with the same behavior as the base mesh.

#### Scenario: Computed smoothing

- **WHEN** `box({}).smooth({ iterations: 1 })` is called
- **THEN** the result is computed geometry that resolves to a mesh with the same face count
