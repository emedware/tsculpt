# Spec Delta

## MODIFIED Requirements

### Requirement: Solid chamfer

On a qualifying solid, `AMesh.chamfer(distance)` SHALL replace selected feature edges with planar bevel bands and close all affected junctions into a printable solid.

#### Scenario: Chamfer a cube

- **WHEN** a 10×10×10 cube is chamfered with distance 1
- **THEN** the result has 24 vertices and 44 triangles, `analyze()` reports `printable`, and its volume is smaller than 1000

#### Scenario: Distance clamping

- **WHEN** a convex straight-sided prism has a shortest edge of length 4 and is chamfered with distance 5
- **THEN** the distance is clamped to 2 and the operation succeeds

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

Both operations SHALL accept closed oriented manifold solids including curved tessellations, concave edges and arbitrary vertex valence. Selection SHALL support position, angle, connected chains, loops and explicit edge sets. Default selection SHALL include all feature edges and exclude smooth seams and coplanar diagonals. Unselected edges SHALL remain sharp outside junction trims. Rim size SHALL be independent of sampling chord length. Computed inputs SHALL resolve with the same semantics as concrete inputs.

#### Scenario: Circular rim
- **WHEN** a radius 3 fillet or distance 3 bevel targets only the upper loop of a 96-sided diameter 50 cylinder of height 8
- **THEN** the lower rim stays sharp, the upper setback is 3 within sampling tolerance and the solid remains printable

#### Scenario: Mixed junctions
- **WHEN** both operations run separately on an L recess and a four-edge pyramid apex
- **THEN** concave bands add material where appropriate, junctions close and no internal triangulation diagonal becomes a crease

#### Scenario: Invalid geometry
- **WHEN** the caller supplies open or nonmanifold input, an unknown edge or colliding trims after size resolution
- **THEN** the operation SHALL identify the offending input and return no partial geometry

