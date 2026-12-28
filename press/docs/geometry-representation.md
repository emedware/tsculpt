---
title: geometry-representation
---

# geometry-representation

Define tsculpt's tessellation-first geometry model: primitives and curves are sampled into vertices before operations, operations consume those vertices, precision is fixed up front, and cached nodes hold concrete vertex geometry. Cache reuse is per computed node; content-addressed partial-result caching across parameter edits is outside this capability.

## How it works

### Vertex-only representation

Constructed contours expose polygon rings of `Vector2` vertices and meshes expose indexed triangles over `Vector3` vertices. No geometry API returns, accept or retain an analytic curve, spline, B-rep or exact surface object, and no constructor, operation or export preserves an exact curve alongside vertex data.

When `circle`, `bezier`, `catmullRom` or `bspline` is constructed, the result is a `Contour` whose rings are polygons of `Vector2` vertices with straight edges between consecutive vertices; the result exposes no analytic curve object.

When a primitive or extrusion produces a mesh, the mesh exposes only `vectors` (`Vector3`) and indexed `faces` (triangles).

### Sampling happens at construction

Curve and primitive samplers choose vertex counts when geometry is constructed, using `generation.grain` (chordal tolerance), per-constructor `segments`, or `generation.maxEdgeLength` for adaptive extrusion paths. Changing `generation.grain` after construction does not change an existing contour or mesh; refining geometry requires reconstructing it from source at the new density.

When a circle contour is constructed while `generation.grain` is 1 and the global is later lowered to 0.1 without reconstructing it, the existing contour's vertex count is unchanged.

When the same circle or curve is reconstructed with a smaller `generation.grain`, the resulting polygon has more vertices.

When a curve or shape constructor receives `segments`, the resulting vertex count follows that value instead of the grain estimate.

### Operations consume vertices

2D operations (booleans, offset, triangulation, transforms, patterns, mirror, smoothing, simplification, fillet and chamfer) consume the operand polygon's existing vertices, and 3D operations (booleans, hull, extrusion, transforms, section, smoothing and normals) consume the mesh's existing vertices and triangles. Operations do not re-evaluate or re-sample the curve or primitive that originally produced an operand.

When a boolean operation combines contours produced from curved primitives, the result boundary is formed from the operands' existing polygon vertices and boolean intersection vertices only; the operands are not re-sampled.

When a cylinder built with a given segment count is subtracted from a box, the curved boundary of the result derives from the cylinder's sampled segments; additional vertices come only from boolean intersection and splitting, not from curve sampling.

When a mesh is transformed, smoothed, sectioned or analyzed, the operation reads or updates its existing vertices and faces without re-tessellating the source primitive.

### Approximation is inherited and irreversible

Operation results inherit operand approximation; no operation restores a nominal analytic boundary or surface. Curved bounds may therefore undershoot nominal dimensions, and no operation track approximation error per feature. Re-tessellating a result at higher resolution requires rebuilding the operands and operation from source at the desired density.

When a circle contour is extruded, the extruded wall consists of the polygon's straight segments; its curved extent may be smaller than the nominal diameter.

When a boolean result was built from low-density operands and `generation.grain` is later lowered, the existing result keeps its original tessellation until the operands and operation are recomputed from source.

### Cacheable vertex results

Resolved geometry computation nodes cache concrete vertex or mesh results so an unchanged branch can be reused without repeating its sampling or operations. A cached value is resolved geometry rather than an analytic definition. Content-addressed partial-result reuse across parameter edits is not required.

When a computed contour or mesh is computed twice without invalidation, both computes resolve to the same cached vertex geometry without rerunning its constructor or operation.

When a derived geometry node is invalidated directly but its upstream operand node is not invalidated, recomputing the derived node reuses the upstream operand's cached resolved vertices.

## See also

- [Getting started](./quickstart.md)
