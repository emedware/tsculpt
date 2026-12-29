# solid-loft Specification

## Purpose

Build closed solids through an ordered list of placed 2D profiles, connecting corresponding section vertices and capping the ends, so multi-section shapes are expressed as profiles instead of hand-built mesh topology.

## Requirements

### Requirement: Solid loft through ordered sections

`loftSolid(sections, options?)` SHALL return a closed, outward-oriented triangle mesh connecting the given sections in order. Each section places its 2D contour in 3D with `origin + u·xAxis + v·yAxis`, and consecutive sections SHALL connect matched boundary samples with side faces.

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

loftSolid SHALL pair equal counts by index and unequal counts automatically by default, support forced automatic or strict index matching and paired seam anchors, and preserve through holes matched by stable ID. Each section SHALL have one simple outer loop and the same set of hole IDs. Computed inputs SHALL resolve with the same semantics as concrete inputs.

#### Scenario: Unequal tilted sections
- **WHEN** a square transitions to a shifted 96-point circle through a tilted hexagon
- **THEN** the capped result is printable, keeps every source boundary vertex and repeated evaluations choose identical seams

#### Scenario: Hollow reducer
- **WHEN** two bores swap list order while retaining IDs across three sections
- **THEN** each bore connects to its own ID and caps leave both passages open

#### Scenario: Invalid geometry
- **WHEN** the caller supplies missing hole IDs, crossed anchors, intersecting strips or unequal counts in strict index mode
- **THEN** the operation SHALL identify the offending input and return no partial geometry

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

### Requirement: Keyed loft holes

Explicit section holes SHALL accept records of hole payloads alongside identified arrays. Matching SHALL use keys across sections regardless of enumeration order. Computed collections, entries and loop fields SHALL resolve with the same semantics.

#### Scenario: Mixed sections

- **WHEN** one section supplies holes A and B by key and the next lists B then A by ID
- **THEN** both passages connect by identity and stay open

#### Scenario: Computed hole changes

- **WHEN** a computed loop changes within one keyed entry
- **THEN** the resolved loft matches the equivalent concrete array loft

#### Scenario: Missing key

- **WHEN** a later section omits hole A
- **THEN** lofting fails identifying A and the section
