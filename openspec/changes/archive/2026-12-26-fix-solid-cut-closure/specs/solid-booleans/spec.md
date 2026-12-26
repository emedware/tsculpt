# Spec Delta

## ADDED Requirements

### Requirement: Closed planar truncation by a box

Subtracting a box from a closed, consistently oriented solid to truncate a tip along one box face SHALL retain the surface above the cut and close the result along the cut plane when the plane crosses the tip in a simple loop and clears the solid’s other features.

#### Scenario: Flatten the socketed coat-rack hub

- **GIVEN** the pointed coat-rack hub and a box spanning the underside up to the intended horizontal sole plane
- **WHEN** the box is subtracted using ts-csg
- **THEN** the triangular sole lies on the cut plane and the removed tip is absent
- **AND** the socket mouths, walls, and blind stops are preserved
- **AND** every undirected edge has exactly two incident faces with opposite traversal
