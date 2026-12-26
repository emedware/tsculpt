# Spec Delta

## ADDED Requirements

### Requirement: Curve sampling precedes contour operations

Curve constructors SHALL sample to a fixed vertex list at construction. Contour expressions, contour operations and extrusions SHALL consume those polygon vertices and SHALL NOT re-evaluate or re-sample the curve definition.

#### Scenario: Constructed curve is a vertex polygon

- **WHEN** `bezier`, `catmullRom` or `bspline` returns a contour
- **THEN** its polygon contains the sampled `Vector2` vertices and straight edges between consecutive vertices

#### Scenario: Contour operations consume the sampled curve

- **WHEN** a curve contour created with `segments: 8` is used in a contour expression or boolean
- **THEN** the operation uses its sampled vertices and does not resample the curve
