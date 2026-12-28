# hole-features Specification

## Purpose

Repeated Boolean cutters obscure machining dimensions and rebuild untouched geometry on parameter edits. Cut dimensioned holes in local frames through the public modeling API.

## Requirements

### Requirement: Cut dimensioned holes in local frames

mesh.hole(spec) and mesh.holes(specs) SHALL cut along inward frame Z from the entry using diameter, optional end diameter and either axial blind depth or through to last exit. Counterbore diameter and depth or countersink diameter and included angle SHALL define the recess. Interacting cuts and curved entries SHALL have equivalent subtraction semantics. Computed inputs SHALL resolve with the same semantics as concrete inputs.

#### Scenario: Tapered blind bore
- **WHEN** an inclined planar entry specifies diameter 18, end diameter 17 and depth 25
- **THEN** the flat stop lies 25 along the axis, both diameters match and no Boolean operation runs for a clear isolated bore

#### Scenario: Batch through cuts
- **WHEN** a plate receives a counterbore and a 90 degree countersink on separate through holes
- **THEN** both exits are open, shoulders match dimensions and the shared entry face is rebuilt once

#### Scenario: Invalid geometry
- **WHEN** the caller supplies a blind breakout, missed target, incompatible recesses or nonpositive dimensions
- **THEN** the operation SHALL identify the offending input and return no partial geometry
