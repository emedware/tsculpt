# Spec Delta

## Purpose

Bevel or round every edge of a qualifying planar-faceted solid with a uniform size, replacing sharp edges and vertices with flat bands or tangent arc surfaces while keeping the result closed and printable.

## ADDED Requirements

### Requirement: Solid chamfer

On a qualifying solid, `AMesh.chamfer(distance)` SHALL replace every edge with a planar band and every vertex with a corner triangle joining the three incident bands, returning a closed, manifold, consistently oriented mesh with positive volume smaller than the source and `analyze()` reporting `printable`.

#### Scenario: Chamfer a cube

- **WHEN** a 10×10×10 cube is chamfered with distance 1
- **THEN** the result has 24 vertices and 44 triangles, `analyze()` reports `printable`, and its volume is smaller than 1000

#### Scenario: Distance clamping

- **WHEN** a solid has a shortest edge of length 4 and is chamfered with distance 5
- **THEN** the distance is clamped to 2 and the operation succeeds

#### Scenario: Zero distance

- **WHEN** `distance` is 0
- **THEN** the result has the same vertices and faces as the source without an error

### Requirement: Solid fillet

On a qualifying solid, `AMesh.fillet(radius, segments?)` SHALL replace every edge with a tangent circular arc surface sampled into `segments` strips (defaulting to a grain-derived positive count) and every vertex with a spherical corner patch, returning a closed, manifold, consistently oriented printable mesh.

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

The operations SHALL apply only to closed, consistently oriented, manifold solids whose coplanar faces group into planar facets such that every edge is shared by exactly two facets, every vertex joins exactly three facets and every edge has a convex dihedral angle; otherwise they SHALL throw a descriptive error naming the unmet condition and return no geometry.

#### Scenario: Curved-face mesh is rejected

- **WHEN** `chamfer` or `fillet` is called on a cylinder or sphere mesh
- **THEN** an error states that every vertex must join exactly three planar facets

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
