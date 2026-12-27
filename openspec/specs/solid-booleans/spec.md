# solid-booleans Specification

## Purpose

Combine solid meshes through the computed geometry API. Operands are already-tessellated triangle meshes; results inherit operand tessellation and no analytic curve is retained. This baseline describes operand handling and basic set operations. Intersection robustness is tracked separately.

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

### Requirement: Booleans consume tessellated operands

Boolean operands SHALL be treated as already-tessellated triangle meshes. Union, intersection, subtraction and hull SHALL consume the operands' existing vertices and faces, SHALL NOT resample or refine operand curves, and SHALL yield results that inherit operand tessellation with additional vertices only from boolean intersection and splitting.

#### Scenario: Curved operand keeps its sampled boundary

- **WHEN** a through-cylinder is subtracted from a box
- **THEN** the curved wall of the result is bounded by the cylinder's sampled segments and boolean intersection vertices
- **AND** the operation does not resample the cylinder at higher resolution

#### Scenario: Result inherits operand approximation

- **WHEN** a boolean is computed from low-density curved operands
- **THEN** the result's curved boundaries follow those operands' straight segments and are not replaced by a smoother analytic boundary

### Requirement: Closed planar truncation by a box

Subtracting a box from a closed, consistently oriented solid to truncate a tip along one box face SHALL retain the surface above the cut and close the result along the cut plane when the plane crosses the tip in a simple loop and clears the solid’s other features.

#### Scenario: Flatten the socketed coat-rack hub

- **GIVEN** the pointed coat-rack hub and a box spanning the underside up to the intended horizontal sole plane
- **WHEN** the box is subtracted using ts-csg
- **THEN** the triangular sole lies on the cut plane and the removed tip is absent
- **AND** the socket mouths, walls, and blind stops are preserved
- **AND** every undirected edge has exactly two incident faces with opposite traversal

### Requirement: Deterministic closed subtraction with disconnected cutters

Subtracting a disconnected union of separated cylinders from a closed plate SHALL produce a deterministic closed mesh for equivalent cutter component orders.

#### Scenario: Four-cylinder plate cut

- **WHEN** a plate is cut by the union of four separated through-cylinders
- **THEN** all four bores are clear, each edge has two oppositely directed incidences, and component order does not change canonical geometry

### Requirement: Capped plane clipping

Mesh and computed mesh cutByPlane(normal, origin?) SHALL retain the closed portion on the positive side of the plane including its boundary, defaulting the origin to zero. A zero or nonfinite normal or nonfinite origin SHALL raise a descriptive error.

#### Scenario: Bisect a hollow box

- **WHEN** a horizontal plane through the cavity cuts a closed hollow box with upward normal
- **THEN** the upper half has a downward-facing annular cap and every edge has two opposite incidences

#### Scenario: Plane misses the mesh

- **WHEN** the solid lies strictly on one side
- **THEN** the positive side returns the unchanged solid and the negative side returns an empty mesh

### Requirement: Equivalent planar subtraction

Optimized box subtraction SHALL preserve ordered subtraction and use general CSG whenever a single clipping plane cannot be proven equivalent.

#### Scenario: Partial coverage

- **WHEN** a cutter side also crosses the operand
- **THEN** the bounded cut preserves material outside the cutter footprint

#### Scenario: Full coverage

- **WHEN** only the top face of a spanning box crosses the pointed hub transversely
- **THEN** the accelerated result matches the general cut in volume, sole plane, closed topology and socket geometry
