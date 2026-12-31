# target-extrusion Specification

## Purpose

Let a closed profile follow a single reference plane and maintain a signed axial clearance as the reference moves.

## Requirements

### Requirement: Extrude to a horizontal plane

The concrete and computed APIs SHALL accept a horizontal reference plane at a finite world Z coordinate. For every profile point the cap SHALL lie at its forward intersection with the plane plus the signed axial offset. The default extrusion direction SHALL be positive Z and the default offset SHALL be zero.

#### Scenario: Absolute plane height

- **WHEN** an 8 by 8 square at Z = 3 is extruded along positive Z to the plane at Z = 10 with default offset
- **THEN** its cap is at Z = 10, its height is 7 and its volume is 448

### Requirement: Extrude to one selected planar face

The operation SHALL resolve one explicitly selected planar face and use its infinite supporting plane. Coplanar triangles representing the selected face SHALL give the same result regardless of triangulation or normal orientation. The full profile SHALL extend to the plane, including areas outside the face outline and over openings in the face.

#### Scenario: Inclined face smaller than the profile

- **WHEN** a square spanning X and Y from −4 to 4 at Z = 0 is extruded along positive Z to a selected face on Z = 10 + 0.25 X whose outline covers only the center of the square
- **THEN** the cap heights at X = −4 and 4 are 9 and 11 respectively, the entire footprint is preserved and the volume is 640

### Requirement: Maintain signed axial clearance

The offset SHALL be measured in model units along the normalized extrusion direction. Negative values stop short, zero reaches the plane and positive values extend beyond it. The computed operation SHALL resolve the current reference and recompute the cap when its position, inclination or offset changes.

#### Scenario: Moving inclined face

- **WHEN** the selected face moves from Z = 10 + 0.25 X to Z = 13 + 0.5 X with direction positive Z and offset −2
- **THEN** the cap changes from Z = 8 + 0.25 X to Z = 11 + 0.5 X across the entire profile

#### Scenario: Extension beyond the reference

- **WHEN** the direction is (0, 0, 2), the plane is Z = 10 and the offset is +2
- **THEN** the cap is at Z = 12

### Requirement: Preserve ordinary extrusion topology

For valid closed profiles supported by ordinary extrusion, a successful result SHALL preserve the base, outer rings, holes and separate components and return a watertight, consistently oriented manifold mesh with positive volume and no degenerate faces.

#### Scenario: Holed profile

- **WHEN** a centered 12 by 12 square with a centered 4 by 4 hole at Z = 0 is extruded along positive Z to Z = 10 with offset −2
- **THEN** the hole remains open through the solid and its volume is 1024

### Requirement: Reject invalid or unavailable plane targets

The operation SHALL require exactly one reference, a valid profile frame and a nonzero direction transverse to the profile and target planes. Both the forward intersection distance and the offset-adjusted distance SHALL be strictly positive over the whole profile. Invalid inputs SHALL produce an actionable diagnostic and no solid.

#### Scenario: Unsupported or ambiguous reference

- **WHEN** the caller supplies no reference, both reference forms, multiple selections, a nonplanar selection or an unselected target mesh
- **THEN** the operation rejects the input and identifies the reference problem

#### Scenario: Selection lost after recomputation

- **WHEN** a previously selected face cannot be resolved on its updated owner
- **THEN** the computed result reports the unavailable reference and returns no mesh

#### Scenario: Invalid direction or distance

- **WHEN** the direction is parallel to the target, the target crosses or lies behind the base, or the offset collapses any part of the extrusion
- **THEN** the operation reports the invalid direction or distance and returns no partial solid
