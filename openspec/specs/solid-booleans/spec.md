# solid-booleans Specification

## Purpose

Combine solid meshes through the computed geometry API. This baseline describes operand handling and basic set operations. Intersection robustness is tracked separately.

## Requirements

### Requirement: Union and intersection

`union` and `intersect` SHALL accept one or more mesh inputs and return a computed mesh. The ts-csg backend SHALL combine successive operands with the accumulated union or intersection.

#### Scenario: Single operand

- **WHEN** either operation is computed with one mesh
- **THEN** the resulting geometry is unchanged

#### Scenario: Disjoint union

- **WHEN** three mutually disjoint closed boxes are unioned
- **THEN** the resulting mesh contains all three solids

#### Scenario: Successive intersection

- **WHEN** three meshes A, B and C are intersected
- **THEN** the backend intersects A with B and uses that result as the first operand against C

### Requirement: Ordered subtraction

`subtract(A, B)` SHALL return a computed mesh representing the part of A outside B for simple closed solids.

#### Scenario: Disjoint cutter

- **WHEN** a box is subtracted from a second box separated from it by a gap
- **THEN** the second box remains unchanged and the cutter is absent

#### Scenario: Through-hole in a closed box

- **WHEN** a centered cylinder of radius 3 and height 30 is subtracted from a centered 20×20×20 box using ts-csg
- **THEN** the resulting mesh has a through-hole and no degenerate triangles
- **AND** every undirected edge has exactly two incident faces with opposite traversal

### Requirement: Degenerate-face cleanup

The ts-csg adapter SHALL omit zero-area faces and faces with invalid or repeated indices from union, intersection, subtraction and hull results, using the same scale-independent collinearity test as mesh repair.

#### Scenario: Degenerate backend face

- **WHEN** a boolean backend returns a valid triangle alongside a zero-area triangle
- **THEN** the resulting mesh keeps the valid face and exposes no zero-area, invalid-index or repeated-index faces
