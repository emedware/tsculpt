# polygon-fillet-chamfer Specification

## Purpose

Round or bevel polygon and contour corners with tangent arcs or straight cuts while preserving valid closed rings for extrusion and boolean operations.

## Requirements

### Requirement: Polygon chamfer

`APolygon.chamfer(distance)` SHALL replace every vertex with two points at `distance` along its two adjacent edges, clamped to half the shorter adjacent edge, returning a new polygon with winding preserved.

#### Scenario: Chamfer a square

- **WHEN** a 4-vertex square is chamfered with distance 0.2
- **THEN** the result has 8 vertices, its area is smaller than the source and its winding is unchanged

#### Scenario: Clamping

- **WHEN** the chamfer distance exceeds half the shorter adjacent edge
- **THEN** the distance is clamped so no self-intersection or negative edge length is produced

#### Scenario: Zero distance

- **WHEN** `distance` is 0
- **THEN** the result has the same vertices as the source

#### Scenario: Invalid distance

- **WHEN** `distance` is negative, NaN or infinite
- **THEN** a descriptive error is thrown

### Requirement: Polygon fillet

`APolygon.fillet(radius, segments?)` SHALL replace every vertex with a tangent circular arc of the given radius clamped to half the shorter adjacent edge, sampled by `segments` or by `generation.grain`, returning a new polygon with winding preserved.

#### Scenario: Fillet a square

- **WHEN** a square is filleted with radius 0.2 and `segments: 4`
- **THEN** each corner is replaced by a 4-segment arc, the result stays inside the original square and its area is smaller

#### Scenario: Fillet a concave corner

- **WHEN** an L-shaped (concave) polygon is filleted
- **THEN** the reflex vertex is also replaced by a tangent circular arc (with its centre on the exterior/notch side of the corner, adding material into the notch), rather than being left sharp — in either winding

#### Scenario: Grain-controlled arc sampling

- **WHEN** no `segments` value is supplied and `generation.grain` is reduced
- **THEN** the fillet arcs have more vertices

#### Scenario: Radius clamping and zero radius

- **WHEN** the radius exceeds half the shorter adjacent edge, or is 0
- **THEN** large radii are clamped without self-intersection and radius 0 returns the source vertices

#### Scenario: Invalid radius

- **WHEN** `radius` is negative, NaN or infinite
- **THEN** a descriptive error is thrown

### Requirement: Contour fillet and chamfer

`AContour.fillet(...)` and `AContour.chamfer(...)` SHALL apply to every shape's outer polygon and holes, preserving shape count, hole count and winding so triangulation remains valid. If a shape's treated rings would move a hole outside its treated outer polygon, that shape SHALL keep copies of its source rings.

#### Scenario: Fillet a contour

- **WHEN** a square contour is filleted
- **THEN** the resulting contour triangulates successfully

#### Scenario: Chamfer an annulus

- **WHEN** an annulus contour is chamfered
- **THEN** outer and hole rings are chamfered, the hole remains inside and triangulation succeeds

#### Scenario: Corner treatment that would break hole containment

- **WHEN** a 10×10 square contour with a hole at its `(0.1, 0.1)` corner is chamfered with distance 2 or filleted with radius 2
- **THEN** the shape keeps copies of its source rings, the hole stays inside the outer polygon and triangulation succeeds

### Requirement: Computed corner treatment access

`fillet` and `chamfer` SHALL be exposed on computed polygon and contour facades with the same behavior as the base classes.

#### Scenario: Computed fillet

- **WHEN** `square({ size: 2 }).fillet(0.2, 4)` is called
- **THEN** the result is computed geometry that resolves to a filleted contour
