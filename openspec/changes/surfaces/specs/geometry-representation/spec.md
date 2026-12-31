## MODIFIED Requirements

### Requirement: Vertex-only representation

Constructed contours SHALL expose polygon rings of `Vector2` vertices and meshes SHALL expose indexed triangles over `Vector3` vertices. Geometry SHALL expose logical membership metadata alongside these elements. No geometry API SHALL return, accept or retain an analytic curve, spline, B-rep or exact surface object, and no constructor, operation or export SHALL preserve an exact curve alongside vertex data.

#### Scenario: Curve constructors return vertex contours

- **WHEN** `circle`, `bezier`, `catmullRom` or `bspline` is constructed
- **THEN** the result is a `Contour` whose rings are polygons of `Vector2` vertices with straight edges between consecutive vertices
- **AND** the result exposes no analytic curve object

#### Scenario: Meshes are triangle vertex data

- **WHEN** a primitive or extrusion produces a mesh
- **THEN** the mesh exposes `vectors` (`Vector3`) and indexed `faces` (triangles) with surface membership
