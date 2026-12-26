# geometry-patterns Specification

## Purpose

Provide linear, grid and circular duplication for meshes and contours so repeated features can be created without manual loops or ad-hoc unions.

## Requirements

### Requirement: Linear array

`linearArray(count, step)` SHALL place `count` copies at offsets `i·step` for `i = 0…count−1` and return their combined geometry; `count = 1` SHALL return the source geometry unchanged, and `count < 1` or non-finite `step` SHALL throw.

#### Scenario: Three copies in a row

- **WHEN** a unit cube is linearly arrayed with `count: 3` and `step: (5, 0, 0)`
- **THEN** the result contains three copies with bounds spanning `x = -1` to `x = 11` and volume equal to three cube volumes

#### Scenario: Single copy

- **WHEN** `count` is 1
- **THEN** the result has the same faces and vertices as the source and no boolean is invoked

#### Scenario: Invalid count

- **WHEN** `count` is 0 or negative
- **THEN** a descriptive error is thrown

### Requirement: Grid array

`gridArray(counts, spacing)` SHALL place copies at every integer grid position within `counts` along each axis with the given spacing and return their combined geometry; a count of 1 along an axis SHALL produce no duplication along that axis.

#### Scenario: Two by two grid

- **WHEN** a cube is gridded with counts `(2, 2, 1)` and spacing `(5, 5, 0)`
- **THEN** the result contains four copies and its volume is four cube volumes

#### Scenario: Unit grid

- **WHEN** counts are `(1, 1, 1)`
- **THEN** the result equals the source geometry without a boolean

### Requirement: Circular array

`circularArray(count, options)` SHALL rotate `count` copies around an axis through a center: a full turn (default `angle = 2π`) SHALL space copies by `angle / count` with no duplicate at the end, and an explicit partial angle SHALL space copies from `0` to `angle` inclusive by `angle / (count − 1)`.

#### Scenario: Full turn

- **WHEN** a box is circularly arrayed with `count: 4` around the Z axis
- **THEN** the result contains four copies at 0°, 90°, 180° and 270° and volume is four box volumes

#### Scenario: Partial sweep

- **WHEN** `count: 3` and `angle: π/2` are supplied
- **THEN** copies are placed at 0°, 45° and 90°

#### Scenario: Single copy

- **WHEN** `count` is 1
- **THEN** the result equals the source geometry

### Requirement: Mesh combine modes

Mesh patterns SHALL combine copies with boolean union by default and SHALL support `mode: 'merge'` to concatenate all copies into one mesh without boolean operations, with valid vertex indices and face count equal to `count × sourceFaceCount` for non-overlapping copies. Each copy SHALL keep its own vertex indices (no cross-copy vertex welding), so vertex count equals `count × sourceVertexCount` even when copies touch.

#### Scenario: Union mode merges touching copies

- **WHEN** two overlapping or touching boxes are arrayed in union mode
- **THEN** the result is a single boolean-merged solid

#### Scenario: Merge mode concatenates copies

- **WHEN** three disjoint boxes are arrayed with `mode: 'merge'`
- **THEN** the result has three times the source face count and no boolean backend is invoked

#### Scenario: Merge mode keeps touching copies' indices separate

- **WHEN** two copies of a one-triangle mesh that touch at a single vertex are merged
- **THEN** the result has six vertices and two faces, the second face indexing vertices 3–5

### Requirement: Contour patterns

`AContour` SHALL provide `linearArray`, `gridArray` and `circularArray` with the same placement semantics as mesh patterns, combining copies with the contour boolean backend.

#### Scenario: Linear array of squares

- **WHEN** two squares are linearly arrayed with a step larger than their size
- **THEN** the resulting contour contains both shapes and its triangulated area equals twice the square area

### Requirement: Computed pattern access

Pattern methods SHALL be exposed on the computed mesh and contour facades and resolve to the same geometry as the base methods.

#### Scenario: Computed mesh pattern

- **WHEN** `box({}).linearArray(3, v3(5, 0, 0))` is called
- **THEN** the result is computed geometry that resolves to the three-copy union

#### Scenario: Computed contour pattern

- **WHEN** `square({ size: 1 }).linearArray(2, v2(2, 0))` is called
- **THEN** the result is computed geometry that resolves to the two-shape contour
