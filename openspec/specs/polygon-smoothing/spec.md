# polygon-smoothing Specification

## Purpose

Round polygon and contour corners with Chaikin corner cutting while keeping closed rings valid for extrusion, triangulation and boolean operations.

## Requirements

### Requirement: Chaikin corner cutting

`APolygon.smooth(iterations)` SHALL replace every edge of a closed polygon with its quarter points (`0.75·p + 0.25·q` and `0.25·p + 0.75·q`) for the given number of iterations, returning a new polygon with `2^iterations × n` vertices and unchanged winding.

#### Scenario: One iteration on a square

- **WHEN** a 4-vertex square is smoothed once
- **THEN** the result has 8 vertices located at the quarter points of the original edges

#### Scenario: Repeated iterations

- **WHEN** the square is smoothed twice
- **THEN** the result has 16 vertices

#### Scenario: Convex hull property

- **WHEN** a convex polygon is smoothed
- **THEN** every smoothed vertex lies inside the original polygon bounds

#### Scenario: Zero iterations

- **WHEN** `iterations` is 0
- **THEN** the result has the same vertices as the source

### Requirement: Contour smoothing

`AContour.smooth(iterations)` SHALL smooth every shape's outer polygon and every hole, preserving shape count, hole count and winding (outer CCW, holes CW) so triangulation remains valid.

#### Scenario: Smooth a square contour

- **WHEN** a square contour is smoothed once
- **THEN** the outer polygon has 8 vertices and triangulation succeeds

#### Scenario: Smooth an annulus

- **WHEN** an annulus contour (outer polygon plus hole) is smoothed
- **THEN** both rings are smoothed, the hole remains inside the outer polygon and triangulation succeeds

### Requirement: Invalid iteration counts

Non-integer or negative iteration counts SHALL throw a descriptive error, and smoothing SHALL NOT mutate the source polygon or contour.

#### Scenario: Negative iterations

- **WHEN** `smooth(-1)` is called
- **THEN** a descriptive error is thrown

#### Scenario: Fractional iterations

- **WHEN** `smooth(1.5)` is called
- **THEN** a descriptive error is thrown

#### Scenario: Source is preserved

- **WHEN** a contour is smoothed
- **THEN** the original contour's vertices are unchanged

### Requirement: Computed smoothing access

`smooth` SHALL be exposed on computed polygon and contour facades with the same behavior as the base classes.

#### Scenario: Computed contour smoothing

- **WHEN** `square({ size: 2 }).smooth(1)` is called
- **THEN** the result is computed geometry that resolves to an 8-vertex polygon contour
