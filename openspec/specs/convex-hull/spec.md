# convex-hull Specification

## Purpose

Provide complete three-dimensional convex envelopes for mesh vertices so generated solids reliably enclose every supplied point.

## Requirements

### Requirement: Complete convex envelope
For finite full-dimensional inputs, the hull SHALL enclose every supplied vertex within numerical tolerance and retain every geometrically distinct extreme point. Interior points SHALL NOT enlarge the envelope.

#### Scenario: Cube vertices
- **WHEN** the eight corners of a cube of side length two are supplied
- **THEN** the hull has eight extreme vertices, twelve triangles, and volume eight within numerical tolerance

#### Scenario: Interior and duplicate points
- **WHEN** duplicate corners and interior points are added to a cube
- **THEN** the envelope remains the same cube

#### Scenario: Input ordering
- **WHEN** the same point set is permuted, translated, or uniformly scaled within representable precision
- **THEN** the resulting envelope represents the corresponding geometry within numerical tolerance

### Requirement: Valid solid surface
A full-dimensional hull SHALL have finite coordinates, valid indices, nonzero-area triangles, outward winding, positive volume, and exactly two oppositely oriented incident triangles per edge.

#### Scenario: Asymmetric solid
- **WHEN** a full-dimensional asymmetric point set is supplied
- **THEN** its hull is closed and convex with consistent outward winding and no duplicate triangles

### Requirement: Lower-dimensional inputs
Empty, coincident, collinear, and coplanar inputs SHALL return no triangles and SHALL NOT fabricate a three-dimensional solid or panic.

#### Scenario: Degenerate sets
- **WHEN** an input is empty, contains fewer than four distinct points, or lies entirely on a line or plane within numerical tolerance
- **THEN** the result has no triangles and no invalid coordinates or indices

### Requirement: Combined mesh envelope
The existing hull API SHALL compute the envelope of all vertices across its supplied meshes, including transformed, disjoint, overlapping, and contained meshes, without requiring successful boolean union geometry.

#### Scenario: Separated rods
- **WHEN** several translated and rotated cylindrical meshes are supplied together
- **THEN** the result encloses every source vertex and is a valid convex solid

#### Scenario: Contained mesh
- **WHEN** an additional mesh lies entirely inside another mesh's convex envelope
- **THEN** adding that mesh leaves the envelope unchanged
