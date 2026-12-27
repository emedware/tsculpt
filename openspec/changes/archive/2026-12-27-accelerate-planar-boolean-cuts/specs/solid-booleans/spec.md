## ADDED Requirements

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
