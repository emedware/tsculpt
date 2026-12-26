# parametric-curves Specification

## Purpose

Let users build smooth 2D contours from parametric curves (cubic Bezier, Catmull-Rom, cubic B-spline) with grain-controlled tessellation. Curves are sampled to polygon vertices at construction; subsequent contour and solid operations consume those vertices without re-evaluating the curve.

## Requirements

### Requirement: Cubic Bezier contour

`bezier(controlPoints, options?)` SHALL evaluate a cubic Bezier from four control points and return a `Contour` whose polygon starts at the first control point and ends at the last, sampled by `options.segments` or by `generation.grain`.

#### Scenario: Endpoints are interpolated

- **WHEN** `bezier` is called with four control points
- **THEN** the first sampled vertex equals the first control point and the last sampled vertex equals the fourth control point

#### Scenario: Fixed segment count

- **WHEN** `bezier` is called with `segments: 8`
- **THEN** the polygon has 9 vertices

#### Scenario: Grain controls sampling density

- **WHEN** the same Bezier is sampled with a smaller `generation.grain`
- **THEN** the resulting polygon has more vertices

#### Scenario: Invalid control point count

- **WHEN** `bezier` is called with fewer or more than four points
- **THEN** a descriptive error is thrown

### Requirement: Catmull-Rom contour

`catmullRom(points, options?)` SHALL return a `Contour` that passes through every supplied point in order, supporting `closed` mode; closed curves SHALL return one loop without duplicating the starting vertex at the end.

#### Scenario: Interpolates supplied points

- **WHEN** `catmullRom` is called with a list of points and no `closed` option
- **THEN** every supplied point appears in the sampled polygon and the first and last points are the curve endpoints

#### Scenario: Closed spline

- **WHEN** `catmullRom` is called with `closed: true`
- **THEN** the polygon is a single closed loop whose last vertex differs from the first and whose sampled points wrap around all control points

### Requirement: Cubic B-spline contour

`bspline(points, options?)` SHALL return a `Contour` sampled from a cubic B-spline; open curves SHALL be clamped so the curve interpolates the first and last control points, and `closed` curves SHALL form a periodic closed loop.

#### Scenario: Open clamped spline

- **WHEN** `bspline` is called with at least four control points and no `closed` option
- **THEN** the first and last sampled vertices equal the first and last control points

#### Scenario: Closed periodic spline

- **WHEN** `bspline` is called with `closed: true`
- **THEN** the result is a single closed loop with no duplicated start/end vertex

#### Scenario: Collinear control points stay collinear

- **WHEN** all control points lie on a line
- **THEN** every sampled vertex lies on that line within numerical tolerance

### Requirement: Sampling and input validation

Curve constructors SHALL accept `segments` to override grain-based sampling and SHALL reject too few points or non-finite coordinates with descriptive errors; `segments` SHALL be a positive integer. Sampling SHALL use exactly the requested number of segments: `catmullRom` (which interpolates every control point) SHALL reject an explicit count below one segment per span, while `bspline` SHALL sample the full parameter domain for any positive count.

#### Scenario: Segments override grain

- **WHEN** `segments: 12` is supplied on a spline
- **THEN** the total number of sampled segments matches 12

#### Scenario: Catmull-Rom rejects fewer segments than spans

- **WHEN** `catmullRom` is called with four points (three open spans) and `segments: 2`
- **THEN** a descriptive error naming the minimum segment count is thrown

#### Scenario: B-spline segments below the span count

- **WHEN** `bspline` is called with five points and `segments: 1`
- **THEN** the sampled polygon is a single segment (two vertices: the two control-point endpoints)

#### Scenario: Too few points

- **WHEN** `bspline` is called with fewer than four points in open mode
- **THEN** a descriptive error is thrown

#### Scenario: Non-finite coordinate

- **WHEN** a control point contains NaN or Infinity
- **THEN** a descriptive error is thrown

### Requirement: Computed curve access

The public curve constructors SHALL be computed functions returning computed contours usable in contour expressions alongside existing shapes.

#### Scenario: Computed constructor

- **WHEN** `bezier` is called through the public surface
- **THEN** the result is computed geometry that resolves to a `Contour`

#### Scenario: Use in a contour expression

- **WHEN** a curve constructor result is combined with `circle(...)` in a contour expression
- **THEN** the expression resolves to a contour without error

### Requirement: Curve sampling precedes contour operations

Curve constructors SHALL sample to a fixed vertex list at construction. Contour expressions, contour operations and extrusions SHALL consume those polygon vertices and SHALL NOT re-evaluate or re-sample the curve definition.

#### Scenario: Constructed curve is a vertex polygon

- **WHEN** `bezier`, `catmullRom` or `bspline` returns a contour
- **THEN** its polygon contains the sampled `Vector2` vertices and straight edges between consecutive vertices

#### Scenario: Contour operations consume the sampled curve

- **WHEN** a curve contour created with `segments: 8` is used in a contour expression or boolean
- **THEN** the operation uses its sampled vertices and does not resample the curve
