# local-coordinate-frames Specification

## Purpose

Authors repeat trigonometry and reverse triangles by hand for inclined or mirrored parts. Place geometry in reusable local frames through the public modeling API.

## Requirements

### Requirement: Place geometry in reusable local frames

frame({origin,z,xHint}) with optional xHint SHALL provide orthonormal placement, point and direction transforms, inverse, composition, reflection and winding-preserving mesh placement. The default X hint SHALL be the least parallel coordinate axis with XYZ tie order. Computed inputs SHALL resolve with the same semantics as concrete inputs.

#### Scenario: An inclined bracket
- **WHEN** a parent translates by (2,0,0) and its child rotates X onto Y
- **THEN** local (1,0,0) maps to (2,1,0), directions omit translation and inverse recovers the input

#### Scenario: Mirrored assembly
- **WHEN** a closed asymmetric part is reflected twice
- **THEN** each result keeps positive signed volume and the second restores original coordinates

#### Scenario: Invalid geometry
- **WHEN** the caller supplies zero Z, a parallel hint or a nonfinite origin
- **THEN** the operation SHALL identify the offending input and return no partial geometry
