## MODIFIED Requirements

### Requirement: Ordered subtraction

`subtract(A, B)` SHALL return a computed mesh representing the part of A outside B for simple closed solids.

#### Scenario: Disjoint cutter

- **WHEN** a box is subtracted from a second box separated from it by a gap
- **THEN** the second box remains unchanged and the cutter is absent

#### Scenario: Through-hole in a closed box

- **WHEN** a centered cylinder of radius 3 and height 30 is subtracted from a centered 20×20×20 box using ts-csg
- **THEN** the resulting mesh has a through-hole and no degenerate triangles
- **AND** every undirected edge has exactly two incident faces with opposite traversal
