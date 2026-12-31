# Spec Delta

## Purpose
Carry optional typed element values through tessellated mesh operations without changing geometric identity.

## ADDED Requirements

### Requirement: Optional channels
Decorated meshes SHALL accept named typed channels on vertices, faces, triangle corners and active surfaces with validated cardinality and component width. Undecorated meshes SHALL allocate no channel buffers.

#### Scenario: One surface with a seam
- **WHEN** two corners share a position but have different UVs on one surface
- **THEN** both values survive evaluation and transfer with one geometric vertex and one surface identity

#### Scenario: Malformed data
- **WHEN** a corner channel is one tuple short
- **THEN** evaluation identifies the channel, expected count and actual count before processing

### Requirement: Propagation policies
Operations SHALL align values through filtering, reordering and winding changes, interpolate continuous splits within the contributing parent, inherit discrete values and protect discontinuities during merging and simplification. Generated elements SHALL use a declared default, recomputation or explicit unavailable result. Unsupported propagation SHALL identify the affected channel and operation.

#### Scenario: Boolean split
- **WHEN** a cutter splits a textured triangle across backends
- **THEN** the new corner agrees with parent barycentric interpolation and winding reversal permutes values consistently

#### Scenario: Generated cap
- **WHEN** a cut produces a cap without a UV policy
- **THEN** UVs are reported unavailable for that region and a consumer requiring complete UVs cannot encode it

#### Scenario: Protected seam
- **WHEN** collapse would erase a discontinuity
- **THEN** the seam survives and any missed triangle target is reported

### Requirement: Evaluation isolation
Computed caches, worker transfers and packed backends SHALL preserve channel definitions and alignment without sharing mutable results between evaluations.

#### Scenario: Equal geometry
- **WHEN** two identical meshes differ only in corner colors
- **THEN** repeated cached and worker reads return each mesh’s own colors
