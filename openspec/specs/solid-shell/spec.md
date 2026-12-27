# solid-shell Specification

## Purpose

Hollow a closed solid to a uniform wall thickness while keeping the outer surface unchanged, producing a closed solid whose interior cavity is expressed as an inward-offset, reversed shell.

## Requirements

### Requirement: Shell a closed solid

`AMesh.shell(thickness)` SHALL return a new mesh that keeps the source outer surface and adds an inward-offset cavity shell with reversed orientation, forming a closed, consistently oriented solid whose signed volume equals the outer volume minus the cavity volume. The source mesh SHALL NOT be mutated.

#### Scenario: Hollow a box

- **WHEN** a 20×10×6 box is shelled with thickness 1
- **THEN** `analyze()` reports `printable`, the volume is approximately 1200 − 576 = 624 and the outer bounds are unchanged

#### Scenario: Hollow a cylinder

- **WHEN** a cylinder of radius 5 and height 10 is shelled with thickness 1
- **THEN** the result is watertight and manifold with positive volume smaller than the source

#### Scenario: Source is untouched

- **WHEN** `shell` is called on a mesh
- **THEN** the source mesh still has its original vertices, faces and volume

### Requirement: Uniform wall thickness on planar faces

For planar-faceted solids, each inner face SHALL be parallel to its corresponding outer face at a perpendicular distance of `thickness`, and inner corners SHALL lie at the intersection of the offset face planes so the wall is not thinned at edges or corners.

#### Scenario: Inner bounds of a box

- **WHEN** a 20×10×6 box centred at the origin is shelled with thickness 1
- **THEN** the inner cavity bounds are 18×8×4 and concentric with the outer bounds

#### Scenario: Corner thickness

- **WHEN** the wall at a box corner is measured perpendicular to each incident outer face
- **THEN** each distance equals the requested thickness

### Requirement: Shell input validation

`shell` SHALL throw a descriptive error and return no geometry when `thickness` is non-positive or non-finite, when the input mesh is not closed, manifold and consistently oriented with positive volume, or when the inward offset collapses or inverts an inner face.

#### Scenario: Non-positive or non-finite thickness

- **WHEN** `shell(0)`, `shell(-1)` or `shell(Number.NaN)` is called
- **THEN** an error naming the shell thickness is thrown

#### Scenario: Open or non-manifold input

- **WHEN** `shell` is called on a mesh with a missing face or an edge shared by more than two faces
- **THEN** an error stating that shell requires a closed manifold solid is thrown

#### Scenario: Thickness exceeds the feature size

- **WHEN** a 2×2×2 box is shelled with thickness 2
- **THEN** an error stating that the thickness exceeds the solid's feature size is thrown

#### Scenario: Thickness that fits

- **WHEN** a 2×2×2 box is shelled with thickness 0.5
- **THEN** the result is printable and its volume is approximately 8 − 1 = 7

### Requirement: Computed shell access

The computed `Mesh` facade SHALL expose `shell` with the same behavior as the base class, as a computed method like `smooth`.

#### Scenario: Computed shell

- **WHEN** `shell(0.1)` is called on a public box constructor result
- **THEN** the result is computed geometry that resolves to the hollowed mesh
