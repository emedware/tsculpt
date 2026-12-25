# mesh-export Specification

## Purpose

Allow users to save generated meshes as complete, valid files that downstream modeling and printing tools can read.

## Requirements

### Requirement: Valid STL serialization
Exporting a valid nonempty triangular mesh to STL SHALL produce a complete binary STL file containing its triangles without a missing-geometry serialization error.

#### Scenario: Binary STL structure
- **WHEN** a twelve-triangle cube is exported as STL
- **THEN** the file contains an 80-byte header, a triangle count of twelve, and twelve complete 50-byte triangle records

### Requirement: Valid OBJ serialization
Exporting a valid nonempty triangular mesh to OBJ SHALL produce valid text containing vertex and face records with valid references.

#### Scenario: OBJ contents
- **WHEN** a cube is exported as OBJ
- **THEN** an OBJ reader can reconstruct the cube from the complete text without serialization artifacts or invalid face references

### Requirement: Valid AMF and X3D serialization
Exporting a valid nonempty triangular mesh to AMF or X3D SHALL produce complete text containing that mesh's triangles and vertices.

#### Scenario: AMF contents
- **WHEN** a cube is exported as AMF
- **THEN** the text is an AMF document with twelve triangles and their unit-cube coordinates

#### Scenario: X3D contents
- **WHEN** a cube is exported as X3D
- **THEN** the text contains an indexed triangle set covering twelve triangles over the eight cube vertices

### Requirement: Preserve mesh geometry
STL and OBJ export SHALL preserve all nondegenerate source triangles, dimensions, and outward orientation within format precision, using the source mesh's coordinates and winding unchanged (no Y/Z swap and no winding reversal). Indexed and explicit-triangle representations of the same mesh SHALL export equivalent geometry.

#### Scenario: Asymmetric mesh
- **WHEN** a translated mesh with distinct X, Y, and Z extents is exported
- **THEN** its decoded triangles match the source coordinates and retain positive signed volume

#### Scenario: Equivalent input representations
- **WHEN** equivalent indexed and explicit-triangle meshes are exported
- **THEN** their decoded geometry agrees within format precision

### Requirement: Complete file payload
The export handler SHALL return complete file contents as a single binary buffer or text string, preserving every serializer output chunk in order.

#### Scenario: Multiple binary chunks
- **WHEN** serialization produces separate header, count, and triangle chunks
- **THEN** the returned file contains their exact concatenation without separators or string coercion

#### Scenario: Text chunks
- **WHEN** serialization produces multiple text chunks
- **THEN** the returned text contains all chunks in order without inserted commas

### Requirement: Viewer export formats
The viewer export menu SHALL offer STL, OBJ, AMF and X3D for 3D meshes.

#### Scenario: Export menu options
- **WHEN** a mesh is displayed in the viewer
- **THEN** the Export menu offers STL, OBJ, AMF and X3D

### Requirement: Download the current mesh
Confirming STL, OBJ, AMF or X3D export in the browser SHALL download the currently viewed mesh with the selected extension and complete file contents.

#### Scenario: Export from viewer
- **WHEN** a user confirms STL, OBJ, AMF or X3D export for a rendered mesh
- **THEN** the download has the selected extension, parses successfully, and represents that mesh without an unhandled serialization rejection
