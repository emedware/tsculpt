# mesh-section Specification

## Purpose

Slice a mesh with a plane and return the closed cross-section loops as a 2D contour in a deterministic plane frame.

## Requirements

### Requirement: Planar cross-section

`AMesh.section(normal, origin?)` SHALL return a `Contour` in the plane's 2D frame containing every closed loop formed by the mesh–plane intersection; the frame SHALL be deterministic for a given normal.

#### Scenario: Section a centered cube

- **WHEN** a cube of side 2 centered at the origin is sectioned with normal `(0, 0, 1)` through the origin
- **THEN** the result is one shape with a 4-vertex rectangle polygon whose area is 4

#### Scenario: Offset plane

- **WHEN** the same cube is sectioned with an origin offset within the cube
- **THEN** the result is a rectangle of the expected size

#### Scenario: Plane misses the mesh

- **WHEN** the plane does not intersect the mesh
- **THEN** the result is an empty contour

### Requirement: Nested loops and holes

Closed loops contained within another loop SHALL become holes of the enclosing shape with outer CCW and holes CW winding, while disjoint loops SHALL become separate shapes.

#### Scenario: Hollow solid section

- **WHEN** a box with an inner box removed is sectioned through both
- **THEN** the result is one shape with one hole and triangulation succeeds

#### Scenario: Two solids on one plane

- **WHEN** two disjoint boxes are sectioned by the same plane
- **THEN** the result has two shapes

### Requirement: Degenerate and open input

A zero-length or non-finite plane normal SHALL throw; coplanar faces SHALL NOT emit degenerate segments; open chains from non-watertight meshes SHALL be omitted without throwing; the result SHALL contain no NaN vertices and every loop SHALL have at least 3 vertices. Sectioning SHALL terminate for any finite plane origin, including origins far from the mesh.

#### Scenario: Open mesh

- **WHEN** a single triangle is sectioned by a plane crossing it
- **THEN** the result is an empty contour

#### Scenario: Zero normal

- **WHEN** `section(v3(0, 0, 0))` is called
- **THEN** a descriptive error is thrown

#### Scenario: Far finite origin

- **WHEN** a triangle crossing the section plane is sectioned with a finite origin far from the mesh (for example `x = 1e20`)
- **THEN** the call terminates and every returned vertex is finite

#### Scenario: Plane coincident with a face

- **WHEN** the section plane lies exactly on a cube face
- **THEN** no NaN vertices or zero-length loops are produced

### Requirement: Computed section access

`section` SHALL be exposed on the computed mesh facade and resolve to the same contour as the base method.

#### Scenario: Computed section

- **WHEN** `box({}).section(v3(0, 0, 1))` is called
- **THEN** the result is computed geometry that resolves to a rectangle contour
