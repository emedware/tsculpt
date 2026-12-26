# geometry-representation Specification

## Purpose

Define tsculpt's tessellation-first geometry model: primitives and curves are sampled into vertices before operations, operations consume those vertices, precision is fixed up front, and cached nodes hold concrete vertex geometry. Cache reuse is per computed node; content-addressed partial-result caching across parameter edits is outside this capability.

## Requirements

### Requirement: Vertex-only representation

Constructed contours SHALL expose polygon rings of `Vector2` vertices and meshes SHALL expose indexed triangles over `Vector3` vertices. No geometry API SHALL return, accept or retain an analytic curve, spline, B-rep or exact surface object, and no constructor, operation or export SHALL preserve an exact curve alongside vertex data.

#### Scenario: Curve constructors return vertex contours

- **WHEN** `circle`, `bezier`, `catmullRom` or `bspline` is constructed
- **THEN** the result is a `Contour` whose rings are polygons of `Vector2` vertices with straight edges between consecutive vertices
- **AND** the result exposes no analytic curve object

#### Scenario: Meshes are triangle vertex data

- **WHEN** a primitive or extrusion produces a mesh
- **THEN** the mesh exposes only `vectors` (`Vector3`) and indexed `faces` (triangles)

### Requirement: Sampling happens at construction

Curve and primitive samplers SHALL choose vertex counts when geometry is constructed, using `generation.grain` (chordal tolerance), per-constructor `segments`, or `generation.maxEdgeLength` for adaptive extrusion paths. Changing `generation.grain` after construction SHALL NOT change an existing contour or mesh; refining geometry SHALL require reconstructing it from source at the new density.

#### Scenario: Existing geometry is not re-sampled

- **WHEN** a circle contour is constructed while `generation.grain` is 1 and the global is later lowered to 0.1 without reconstructing it
- **THEN** the existing contour's vertex count is unchanged

#### Scenario: Finer grain produces more vertices

- **WHEN** the same circle or curve is reconstructed with a smaller `generation.grain`
- **THEN** the resulting polygon has more vertices

#### Scenario: Explicit segments control sampling

- **WHEN** a curve or shape constructor receives `segments`
- **THEN** the resulting vertex count follows that value instead of the grain estimate

### Requirement: Operations consume vertices

2D operations (booleans, offset, triangulation, transforms, patterns, mirror, smoothing, simplification, fillet and chamfer) SHALL consume the operand polygon's existing vertices, and 3D operations (booleans, hull, extrusion, transforms, section, smoothing and normals) SHALL consume the mesh's existing vertices and triangles. Operations SHALL NOT re-evaluate or re-sample the curve or primitive that originally produced an operand.

#### Scenario: Contour boolean uses operand vertices

- **WHEN** a boolean operation combines contours produced from curved primitives
- **THEN** the result boundary is formed from the operands' existing polygon vertices and boolean intersection vertices only
- **AND** the operands are not re-sampled

#### Scenario: Boolean result inherits operand tessellation

- **WHEN** a cylinder built with a given segment count is subtracted from a box
- **THEN** the curved boundary of the result derives from the cylinder's sampled segments
- **AND** additional vertices come only from boolean intersection and splitting, not from curve sampling

#### Scenario: Mesh operations keep triangle data

- **WHEN** a mesh is transformed, smoothed, sectioned or analyzed
- **THEN** the operation reads or updates its existing vertices and faces without re-tessellating the source primitive

### Requirement: Approximation is inherited and irreversible

Operation results SHALL inherit operand approximation; no operation SHALL restore a nominal analytic boundary or surface. Curved bounds may therefore undershoot nominal dimensions, and no operation SHALL track approximation error per feature. Re-tessellating a result at higher resolution SHALL require rebuilding the operands and operation from source at the desired density.

#### Scenario: Extruded curved wall follows sampled vertices

- **WHEN** a circle contour is extruded
- **THEN** the extruded wall consists of the polygon's straight segments
- **AND** its curved extent may be smaller than the nominal diameter

#### Scenario: Refinement requires a rebuild

- **WHEN** a boolean result was built from low-density operands and `generation.grain` is later lowered
- **THEN** the existing result keeps its original tessellation until the operands and operation are recomputed from source

### Requirement: Cacheable vertex results

Resolved geometry computation nodes SHALL cache concrete vertex or mesh results so an unchanged branch can be reused without repeating its sampling or operations. A cached value SHALL be resolved geometry rather than an analytic definition. Content-addressed partial-result reuse across parameter edits is not required.

#### Scenario: Reused node keeps resolved geometry

- **WHEN** a computed contour or mesh is computed twice without invalidation
- **THEN** both computes resolve to the same cached vertex geometry without rerunning its constructor or operation

#### Scenario: Cached branch survives an unrelated invalidation

- **WHEN** a derived geometry node is invalidated directly but its upstream operand node is not invalidated
- **THEN** recomputing the derived node reuses the upstream operand's cached resolved vertices
