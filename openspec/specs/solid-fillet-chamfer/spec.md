# solid-fillet-chamfer Specification

## Purpose

Bevel or round every edge of a qualifying planar-faceted solid with a uniform size, replacing sharp edges and vertices with flat bands or tangent arc surfaces while keeping the result closed and printable.

## Requirements

### Requirement: Solid chamfer

On a qualifying solid, `AMesh.chamfer(distance)` SHALL replace every edge with a planar band and every corner vertex with a corner triangle joining the three incident bands, returning a closed, manifold, consistently oriented mesh with positive volume smaller than the source and `analyze()` reporting `printable`.

#### Scenario: Chamfer a cube

- **WHEN** a 10×10×10 cube is chamfered with distance 1
- **THEN** the result has 24 vertices and 44 triangles, `analyze()` reports `printable`, and its volume is smaller than 1000

#### Scenario: Distance clamping

- **WHEN** a solid has a shortest facet edge of length 4 and is chamfered with distance 5
- **THEN** the effective distance is clamped to at most half the shortest facet edge (2 for this solid, where that also satisfies the room bound below) and the operation succeeds

#### Scenario: Room-bounded clamping

- **WHEN** a tetrahedron is chamfered with a distance far larger than its edges
- **THEN** the effective size is clamped to the available in-plane room (so inset/tangent segments keep non-negative length; this bound can be smaller than half the shortest edge) and the operation succeeds with a `printable` result

#### Scenario: Zero distance

- **WHEN** `distance` is 0
- **THEN** the result has the same vertices and faces as the source without an error

### Requirement: Solid fillet

On a qualifying solid, `AMesh.fillet(radius, segments?)` SHALL replace every edge with a tangent circular arc surface sampled into `segments` strips (defaulting to a grain-derived positive count) and every corner vertex with a spherical corner patch, returning a closed, manifold, consistently oriented printable mesh.

#### Scenario: Fillet a cube

- **WHEN** a 10×10×10 cube is filleted with radius 1 and `segments: 4`
- **THEN** `analyze()` reports `printable` and the volume lies between a chamfer of size 1 and the source cube

#### Scenario: Arc sampling

- **WHEN** no `segments` value is supplied and `generation.grain` is reduced
- **THEN** the fillet surfaces have more faces

#### Scenario: Zero radius

- **WHEN** `radius` is 0
- **THEN** the result has the same vertices and faces as the source without an error

### Requirement: Qualification and rejection

The operations SHALL apply only to closed, consistently oriented, manifold solids whose facets have every macro edge shared by exactly two facets, every corner joining exactly three facets, and every edge convex. Interior (one-facet) and straight (two-facet, collinear) vertices are ignored. Otherwise they SHALL throw a descriptive error naming the unmet condition and return no geometry.

#### Scenario: Interior and straight vertices are ignored

- **WHEN** the operation is called on a prism whose caps have fan-centre vertices, or on a cube whose edges are midpoint-subdivided
- **THEN** the operation succeeds and matches the result for the same solid without those vertices

#### Scenario: Invalid indices are rejected descriptively

- **WHEN** the operation is called on a mesh whose faces reference out-of-range vertices
- **THEN** an error states that a closed manifold solid is required

### Requirement: Curved tessellation threshold

Adjacent facets turning less than 30° (within a scale-aware coordinate-precision tolerance for epsilon-quantized mesh coordinates) SHALL be treated as a curved tessellation and rejected, purely by facet angle regardless of the primitive that produced the mesh. Results SHALL be post-validated, throwing instead of returning geometry that fails validation.

#### Scenario: Curved-face mesh is rejected

- **WHEN** `chamfer` or `fillet` is called on a many-segment cylinder mesh (facet turn under 30°) or a sphere mesh (vertices joining more than three facets)
- **THEN** an error states that curved surfaces are not supported (shallow facet angle) or that every vertex must join exactly three planar facets, as applicable

#### Scenario: Coarse prismatic cylinder and dodecagonal prism qualify

- **WHEN** `chamfer` or `fillet` is called on a 10-segment cylinder (36° facet turn) or a 12-sided prism (30° facet turn, within coordinate-precision tolerance)
- **THEN** the operation succeeds with a `printable` result; the curved rule is purely by facet angle (turn under 30°, allowing the scale-aware coordinate-precision tolerance), regardless of the producing primitive, so prismatic solids at or above the threshold qualify and finer tessellations of the same nominal shape do not

#### Scenario: Post-validation failure throws

- **WHEN** the built result fails post-build validation
- **THEN** the operation throws an error stating that the result failed validation and returns no geometry

#### Scenario: Concave edge is rejected

- **WHEN** the operation is called on an extruded L-shaped profile
- **THEN** an error states that concave edges are not supported

#### Scenario: Open or non-manifold input is rejected

- **WHEN** the operation is called on a mesh with a missing face or an edge shared by more than two faces
- **THEN** an error states that a closed manifold solid is required

### Requirement: Chamfer and fillet input validation

`chamfer` and `fillet` SHALL throw a descriptive error for negative or non-finite sizes and for `segments` values that are not positive integers, returning no geometry.

#### Scenario: Invalid size

- **WHEN** `chamfer(-1)` or `fillet(Number.NaN)` is called
- **THEN** an error naming the size is thrown

#### Scenario: Invalid segments

- **WHEN** `fillet(1, 0)` or `fillet(1, 1.5)` is called
- **THEN** an error stating that segments must be a positive integer is thrown

### Requirement: Computed chamfer and fillet access

The computed `Mesh` facade SHALL expose `chamfer` and `fillet` with the same behavior as the base class, as computed methods like `smooth` and `section`.

#### Scenario: Computed chamfer

- **WHEN** `box({}).chamfer(0.1)` is called on a public constructor result
- **THEN** the result is computed geometry that resolves to the chamfered mesh
