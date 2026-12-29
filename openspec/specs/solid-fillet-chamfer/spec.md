# solid-fillet-chamfer Specification

## Purpose

Bevel or round every edge of a qualifying planar-faceted solid with a uniform size, replacing sharp edges and vertices with flat bands or tangent arc surfaces while keeping the result closed and printable.

## Requirements

### Requirement: Solid chamfer

On a qualifying solid, `AMesh.chamfer(distance)` SHALL replace selected feature edges with planar bevel bands and close all affected junctions into a printable solid.

#### Scenario: Chamfer a cube

- **WHEN** a 10×10×10 cube is chamfered with distance 1
- **THEN** the result has 24 vertices and 44 triangles, `analyze()` reports `printable`, and its volume is smaller than 1000

#### Scenario: Distance clamping

- **WHEN** a convex straight-sided prism has a shortest edge of length 4 and is chamfered with distance 5
- **THEN** the distance is clamped to 2 and the operation succeeds

#### Scenario: Room-bounded clamping

- **WHEN** a tetrahedron is chamfered with a distance far larger than its edges
- **THEN** the effective size is clamped to the available in-plane room (so inset/tangent segments keep non-negative length; this bound can be smaller than half the shortest edge) and the operation succeeds with a `printable` result

#### Scenario: Zero distance

- **WHEN** `distance` is 0
- **THEN** the result has the same vertices and faces as the source without an error

### Requirement: Solid fillet

On a qualifying solid, `AMesh.fillet(radius, segments?)` SHALL replace selected feature edges with tangent arc strips with explicit or grain-derived sampling and close all affected junctions into a printable solid.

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

Both operations SHALL accept closed oriented manifold solids including curved tessellations, concave edges and arbitrary vertex valence. Selection SHALL support position, angle, connected chains, loops and explicit edge sets. Default selection SHALL include all feature edges and exclude smooth seams and coplanar diagonals. Unselected edges SHALL remain sharp outside junction trims. Rim size SHALL be independent of sampling chord length.

#### Scenario: Circular rim
- **WHEN** a radius 3 fillet or distance 3 bevel targets only the upper loop of a 96-sided diameter 50 cylinder of height 8
- **THEN** the lower rim stays sharp, the upper setback is 3 within sampling tolerance and the solid remains printable

#### Scenario: Mixed junctions
- **WHEN** both operations run separately on an L recess and a four-edge pyramid apex
- **THEN** concave bands add material where appropriate, junctions close and no internal triangulation diagonal becomes a crease

#### Scenario: Invalid geometry
- **WHEN** the caller supplies open or nonmanifold input, an unknown edge or colliding trims after size resolution
- **THEN** the operation SHALL identify the offending input and return no partial geometry

#### Scenario: Interior and straight vertices are ignored

- **WHEN** the operation is called on a prism whose caps have fan-centre vertices, or on a cube whose edges are midpoint-subdivided
- **THEN** the operation succeeds and matches the result for the same solid without those vertices

#### Scenario: Invalid indices are rejected descriptively

- **WHEN** the operation is called on a mesh whose faces reference out-of-range vertices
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

### Requirement: Feature edge classification

Both methods SHALL use the 30° threshold with the existing coordinate tolerance to exclude shallow tessellation seams from default selection while retaining sharper edges. Explicit selection SHALL allow shallow creases. Computed and concrete inputs SHALL agree. Results SHALL pass post-validation.

#### Scenario: Fine cylinder and smooth sphere

- **WHEN** default selection examines a finely tessellated cylinder or a sphere with no qualifying creases
- **THEN** the cylinder rims qualify without side seams and the sphere returns an unchanged copy

#### Scenario: Coarse prismatic cylinder and dodecagonal prism qualify

- **WHEN** either operation runs with feasible size on a 10-segment cylinder or 12-sided prism
- **THEN** the 36° and 30° turns qualify and the result is printable

#### Scenario: Post-validation failure throws

- **WHEN** the built result fails post-build validation
- **THEN** the operation throws an error stating that the result failed validation and returns no geometry

#### Scenario: Open or non-manifold input is rejected

- **WHEN** the operation is called on a mesh with a missing face or an edge shared by more than two faces
- **THEN** an error states that a closed manifold solid is required

### Requirement: Keyed fillet stations

Solid fillet options SHALL accept station records under `radiusStations` and its `stations` alias. Concrete and computed calls SHALL interpolate by distance and use keys in diagnostics. Existing numeric, options and positional array calls SHALL retain their behavior.

#### Scenario: Reverse declaration

- **WHEN** a record lists the station at distance 10 before the station at 0
- **THEN** the profile matches an anonymous array sorted by distance

#### Scenario: Conflicting radii

- **WHEN** keyed stations first and second prescribe distinct radii at the same distance
- **THEN** the operation rejects the profile and reports both keys
