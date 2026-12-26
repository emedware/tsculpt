# polygon-simplification Specification

## Purpose

Reduce redundant vertices in polygons and contours with Douglas–Peucker simplification while keeping valid closed rings for downstream modeling.

## Requirements

### Requirement: Douglas–Peucker simplification

`APolygon.simplify(tolerance)` SHALL remove vertices whose perpendicular distance to the retained boundary is within `tolerance`, returning a new polygon with at least 3 vertices in which every removed vertex lies within `tolerance` of the simplified boundary.

#### Scenario: Collinear vertices are removed

- **WHEN** a square with mid-edge vertices is simplified with a small positive tolerance
- **THEN** the result has 4 vertices

#### Scenario: Error bound on a circle

- **WHEN** a 64-segment circle is simplified with `tolerance: 0.1`
- **THEN** every original vertex lies within 0.1 of the simplified boundary and the vertex count decreases

#### Scenario: Zero tolerance

- **WHEN** `tolerance` is 0
- **THEN** the result has the same vertices as the source

#### Scenario: Invalid tolerance

- **WHEN** `tolerance` is negative, NaN or infinite
- **THEN** a descriptive error is thrown

### Requirement: Closed ring stability

Simplification SHALL treat the polygon as a closed ring, keeping a deterministic anchor so the result remains a simple closed polygon with at least 3 vertices even for large tolerances.

#### Scenario: Large tolerance keeps a valid ring

- **WHEN** a square is simplified with a tolerance larger than its diagonal
- **THEN** the result has at least 3 vertices and no duplicate consecutive vertices

#### Scenario: Anchor is deterministic

- **WHEN** the same polygon is simplified twice
- **THEN** both results have identical vertices in the same order

### Requirement: Contour simplification

`AContour.simplify(tolerance)` SHALL simplify every shape's outer polygon and holes, preserving shape count, hole count and winding so triangulation and boolean operations remain valid. If simplification would move a hole outside its simplified outer polygon (for example, it removed a shallow protrusion holding the hole), that shape SHALL keep copies of its source rings.

#### Scenario: Simplify an annulus

- **WHEN** an annulus contour is simplified with a tolerance below the wall thickness
- **THEN** outer and hole rings are simplified, the hole remains inside and triangulation succeeds

#### Scenario: Simplification that would break hole containment

- **WHEN** a shallow protrusion holding a hole is simplified away
- **THEN** the shape keeps copies of its source rings, the hole stays inside the outer polygon and triangulation succeeds

### Requirement: Computed simplification access

`simplify` SHALL be exposed on computed polygon and contour facades with the same behavior as the base classes.

#### Scenario: Computed contour simplification

- **WHEN** a computed 64-segment circle contour is simplified with a positive tolerance
- **THEN** the result is computed geometry resolving to fewer vertices
