# mirror Specification

## Purpose

Reflect 2D contours and 3D meshes across a plane or line while keeping the result valid for downstream boolean, extrusion and analysis operations.

## Requirements

### Requirement: Mesh mirroring

`AMesh.mirror(normal, origin?)` SHALL reflect every vertex across the plane through `origin` (default origin) with the given `normal`, preserve distances and vertex/face counts, and restore face winding so mirrored closed solids stay outward-facing.

#### Scenario: Mirror a solid across a coordinate plane

- **WHEN** a cube centered at the origin is mirrored with normal `(1, 0, 0)` and no origin
- **THEN** vertex x coordinates are negated, surface area and volume magnitude are unchanged, signed volume is positive and `analyze()` reports `printable`

#### Scenario: Mirror across a plane through an offset point

- **WHEN** a cube is mirrored across the plane through `(1, 0, 0)` with normal `(1, 0, 0)`
- **THEN** every vertex is reflected around `x = 1` and the result stays printable

#### Scenario: Mirroring twice is the identity

- **WHEN** the same mirror is applied twice
- **THEN** every vertex matches the original within numerical tolerance

#### Scenario: Orientation is restored

- **WHEN** a closed solid is mirrored
- **THEN** face winding is reversed relative to the reflection and `analyze()` reports consistent orientation and positive signed volume

#### Scenario: Oblique reflection keeps every face

- **WHEN** a triangle whose vertices lie on the epsilon grid is mirrored across an oblique plane that maps two reflected vertices into the same epsilon cell
- **THEN** the mirrored mesh still has three vertices and its single face

### Requirement: Axis-aligned mesh mirrors

`AMesh.mirrorX()`, `mirrorY()` and `mirrorZ()` SHALL mirror across the coordinate planes `x = 0`, `y = 0` and `z = 0` respectively.

#### Scenario: mirrorX equals mirror with unit normal

- **WHEN** the same mesh is mirrored with `mirrorX()` and with `mirror(v3(1, 0, 0))`
- **THEN** both results have identical vertices and faces

### Requirement: Invalid mesh mirror input

A zero-length or non-finite plane normal SHALL be rejected with a descriptive error and SHALL NOT produce NaN or infinite coordinates.

#### Scenario: Zero normal is rejected

- **WHEN** `mirror(v3(0, 0, 0))` is called
- **THEN** an error naming the mirror normal is thrown

#### Scenario: Non-finite normal is rejected

- **WHEN** `mirror(v3(Number.NaN, 0, 0))` is called
- **THEN** an error is thrown and no geometry is returned

### Requirement: Contour mirroring

`AContour.mirror(axis, origin?)` SHALL reflect every contour vertex across the line through `origin` (default origin) in direction `axis`, preserving shape and hole structure and restoring winding (outer polygon CCW, holes CW).

#### Scenario: Mirror a square

- **WHEN** a square contour is mirrored across the Y axis
- **THEN** x coordinates are negated, the outer polygon keeps CCW winding and triangulation succeeds

#### Scenario: Mirror a shape with a hole

- **WHEN** a contour with a hole is mirrored
- **THEN** the hole stays inside the outer polygon and triangulation produces the same triangle count as the source

#### Scenario: Zero axis is rejected

- **WHEN** `mirror(v2(0, 0))` is called on a contour
- **THEN** an error naming the mirror axis is thrown

### Requirement: Computed mirror access

The computed `Mesh` and `Contour` facades SHALL expose `mirror` (and `mirrorX`, `mirrorY`, `mirrorZ` for meshes) with the same behavior as the base classes.

#### Scenario: Computed mesh mirror

- **WHEN** `box({}).mirrorX()` is called on a public mesh constructor result
- **THEN** the result is computed geometry that resolves to a mirrored mesh

#### Scenario: Computed contour mirror

- **WHEN** `square({ size: 2 }).mirror(v2(0, 1))` is called
- **THEN** the result is computed geometry that resolves to the mirrored contour
