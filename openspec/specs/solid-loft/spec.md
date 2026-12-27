# solid-loft Specification

## Purpose

Build closed solids through an ordered list of placed 2D profiles, connecting corresponding section vertices and capping the ends, so multi-section shapes are expressed as profiles instead of hand-built mesh topology.

## Requirements

### Requirement: Solid loft through ordered sections

`loftSolid(sections, options?)` SHALL return a closed, outward-oriented triangle mesh connecting the given sections in order. Each section places its 2D contour in 3D with `origin + u·xAxis + v·yAxis`, and consecutive sections SHALL connect corresponding vertex indices with side faces.

#### Scenario: Two equal squares form a box

- **WHEN** two 10×10 squares are lofted 4 apart with parallel axes
- **THEN** the result has positive volume of 400, its bounds span the two sections, and `analyze()` reports `printable`

#### Scenario: Three sections taper and tilt

- **WHEN** three sections with matching vertex counts have different origins and axes
- **THEN** every consecutive section pair is connected and the result is closed, consistently oriented and printable

#### Scenario: Caps can be omitted

- **WHEN** `caps: false` is passed
- **THEN** the first and last sections have no cap faces and their boundary edges appear once each

### Requirement: Section correspondence and validation

Sections SHALL contain one outer polygon with no holes; all sections SHALL have the same vertex count and consistent winding; vertex `i` of section `k` SHALL correspond to vertex `i` of section `k+1`. Inputs that break these rules SHALL throw a descriptive error and produce no geometry.

#### Scenario: Mismatched vertex counts

- **WHEN** a 4-vertex square is lofted to a 6-vertex hexagon
- **THEN** an error naming the vertex-count mismatch is thrown

#### Scenario: Section with a hole

- **WHEN** a section's contour contains a hole
- **THEN** an error stating that loft sections take a single outer polygon is thrown

#### Scenario: Fewer than two sections

- **WHEN** zero or one section is passed
- **THEN** an error stating that lofting needs at least two sections is thrown

#### Scenario: Inconsistent winding

- **WHEN** two sections with the same vertex count traverse their polygons in opposite directions
- **THEN** an error naming the winding inconsistency is thrown

#### Scenario: Invalid frame

- **WHEN** a section has a non-finite origin, a zero-length axis, or axes that are not parallel to distinct directions
- **THEN** a descriptive error naming the section and the invalid frame field is thrown

#### Scenario: Duplicate consecutive sections

- **WHEN** two consecutive sections place every vertex of the same profile at the same position
- **THEN** an error naming the coincident section pair is thrown

### Requirement: Computed loft access

`loftSolid` SHALL be exported through the public API as a computed function so section contours and options may themselves be computed values, like other public constructors.

#### Scenario: Computed sections resolve

- **WHEN** `loftSolid` is called with computed contours and resolved options
- **THEN** the result is computed geometry that resolves to the lofted mesh
