# planar-face-with-holes Specification

## Purpose

Contour triangulation works in 2D. Fitting a perforated face to neighboring 3D surfaces still requires manual stitching. Build oriented surface patches from spatial loops through the public modeling API.

## Requirements

### Requirement: Build oriented surface patches from spatial loops

planarFace({outer,holes,normal}) SHALL produce an oriented open mesh from simple coplanar spatial loops with optional disjoint interior holes, preserving every boundary segment. Without a normal the outer winding SHALL determine orientation. Computed inputs SHALL resolve with the same semantics as concrete inputs.

#### Scenario: Inclined perforated plate
- **WHEN** a tilted concave plate has two disjoint cutouts with mixed winding
- **THEN** area equals outer minus cutouts, normals agree and every input boundary segment occurs once

#### Scenario: Shared edges
- **WHEN** a patch with a subdivided straight edge joins matching walls and a bottom
- **THEN** the assembled solid has zero unmatched edges without welding or Boolean cuts

#### Scenario: Invalid geometry
- **WHEN** the caller supplies a nonplanar outline, touching boundaries or nested holes
- **THEN** the operation SHALL identify the offending input and return no partial geometry
