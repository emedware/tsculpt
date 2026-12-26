# mesh-normals Specification

## Purpose

Expose per-face and per-vertex unit normals derived from mesh geometry so consumers can shade, export, smooth and analyze meshes.

## Requirements

### Requirement: Face normals

`AMesh.faceNormals()` SHALL return one unit normal per face aligned with the face order and oriented by the face winding, with zero vectors for degenerate faces and no NaN or non-finite values.

#### Scenario: Cube face normals

- **WHEN** a unit cube is analyzed with `faceNormals()`
- **THEN** the result has one entry per face, every non-zero normal has length 1 and the normals match the six axis directions of the cube

#### Scenario: Winding determines the sign

- **WHEN** a single face's vertex order is reversed
- **THEN** that face's normal is negated relative to the original

#### Scenario: Degenerate and invalid faces

- **WHEN** the mesh contains a zero-area face or a face with an out-of-range index
- **THEN** that face's normal is the zero vector and the method does not throw or return NaN

### Requirement: Vertex normals

`AMesh.vertexNormals()` SHALL return one unit normal per vertex equal to the normalized area-weighted sum of incident face normals, with zero vectors for vertices with no incident faces or zero net normal.

#### Scenario: Cube corner normals

- **WHEN** a cube's `vertexNormals()` are computed
- **THEN** each corner normal is unit length and points outward along the corner diagonal

#### Scenario: Flat surface

- **WHEN** two triangles form a flat plane
- **THEN** all vertex normals equal the plane normal

#### Scenario: Isolated vertex

- **WHEN** a vertex is not referenced by any face
- **THEN** its normal is the zero vector

### Requirement: Computed normal access

`faceNormals` and `vertexNormals` SHALL be exposed on computed mesh facades and return the same values as the base mesh.

#### Scenario: Computed face normals

- **WHEN** `box({}).faceNormals()` is called
- **THEN** the result is a computed value resolving to one unit normal per face
