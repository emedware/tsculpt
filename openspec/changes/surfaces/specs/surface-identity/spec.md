# Spec Delta

## Purpose

Let model authors trace tessellated geometry back to logical regions across modeling operations and inspect how new surfaces arise.

## ADDED Requirements

### Requirement: Complete and queryable membership
Evaluated geometry SHALL expose one identity per filled 2D region, one boundary identity per ring segment and one surface identity per triangle. Callers SHALL be able to enumerate active identities and compare them within a construction independently of names, sampling density and face order. Unlabelled raw meshes SHALL receive a default surface on ingestion.

#### Scenario: Primitive groups
- **WHEN** two capped cylinders are constructed at different resolutions
- **THEN** each exposes side, top and bottom with distinct identities across the two instances and every triangle resolves to its correct group

#### Scenario: Other primitives
- **WHEN** a box, sphere and torus are evaluated
- **THEN** the box has six surfaces and each of the others has one

#### Scenario: Empty result
- **WHEN** disjoint solids are intersected
- **THEN** there are no active surfaces or face memberships

### Requirement: Profile ancestry
2D edits SHALL retain source groups on surviving segment fragments including reversed hole boundaries. New joins and combined regions SHALL have explicit groups. Triangulation SHALL identify the filled region of each triangle. Extrusion SHALL produce distinct start and end surfaces per capped region and one wall per swept boundary group. Revolution SHALL distinguish swept groups and any closing caps.

#### Scenario: Perforated plate
- **WHEN** a circle wholly inside a rectangle is subtracted and the profile extruded
- **THEN** the profile has one filled region, four outer groups and one inner group
- **AND** the mesh has two caps, four outer walls and one bore wall regardless of circle sampling

#### Scenario: Partial revolution
- **WHEN** a rectangle clear of the axis is revolved through 90 degrees with both ends closed
- **THEN** the four swept sides and two end caps resolve to six distinct surfaces

### Requirement: Preserve source membership through operations
Every geometry operation SHALL preserve the identity of each surviving or split element with a source, including disconnected descendants. It SHALL keep membership aligned during filtering, winding changes, reordering, caching and backend transfers. Distinct groups SHALL remain separate across simplification and retriangulation. Coincident equivalent sources SHALL use deterministic operand precedence.

#### Scenario: Deform and refine
- **WHEN** a cylinder is twisted, mirrored and subdivided
- **THEN** every child retains its parent surface even where cap and wall share vertices

#### Scenario: Through subtraction
- **WHEN** a narrower coaxial cylinder extends beyond both ends of a cylinder and is subtracted
- **THEN** the outer side and both annular caps retain their original identities and the reversed bore retains the cutter side identity
- **AND** neither cutter cap is active

#### Scenario: Shared names and multiple operands
- **WHEN** a union or intersection retains fragments from independently constructed boxes with identically named sides
- **THEN** each fragment resolves to the corresponding operand surface across supported backends

#### Scenario: Simplification near a seam
- **WHEN** a collapse would erase a boundary between surviving groups
- **THEN** simplification preserves the boundary even if it stops above the requested target

### Requirement: Explicit generated surfaces
Operations SHALL assign each genuinely new patch a deliberate identity by construction role. A missing source assignment SHALL be reported as an error rather than silently defaulted.

#### Scenario: Cut and bevel
- **WHEN** a plane cut creates a cap and a subsequent chamfer creates a bevel
- **THEN** cap and bevel have distinct new identities while surviving input fragments retain theirs

#### Scenario: Incomplete backend result
- **WHEN** an operation returns a triangle with neither source nor generated assignment
- **THEN** evaluation reports the offending operation and output triangle

### Requirement: External identity lookup
A consumer SHALL be able to key external data by a read-only surface handle within a construction. A fresh construction SHALL supply independent handles. Identity-only evaluation SHALL allocate no optional attribute channels.

#### Scenario: Annotations on a split wall
- **WHEN** a caller keys a label by a wall handle and cuts the wall into two surviving fragments
- **THEN** both lookups retrieve that label and the wall of an independently rebuilt identical model has no matching entry

#### Scenario: Receiving a packed result
- **WHEN** a worker transfers membership for a result with repeated names
- **THEN** each slot resolves consistently within the receiving table without requiring external data or UV buffers
