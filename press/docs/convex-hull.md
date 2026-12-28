---
title: convex-hull
---

# convex-hull

Provide complete three-dimensional convex envelopes for mesh vertices so generated solids reliably enclose every supplied point.

## How it works

### Complete convex envelope
For finite full-dimensional inputs, the hull encloses every supplied vertex within numerical tolerance and retains every geometrically distinct extreme point. Interior points do not enlarge the envelope.

When the eight corners of a cube of side length two are supplied, the hull has eight extreme vertices, twelve triangles, and volume eight within numerical tolerance.

When duplicate corners and interior points are added to a cube, the envelope remains the same cube.

When the same point set is permuted, translated, or uniformly scaled within representable precision, the resulting envelope represents the corresponding geometry within numerical tolerance.

### Valid solid surface
A full-dimensional hull has finite coordinates, valid indices, nonzero-area triangles, outward winding, positive volume, and exactly two oppositely oriented incident triangles per edge.

When a full-dimensional asymmetric point set is supplied, its hull is closed and convex with consistent outward winding and no duplicate triangles.

### Lower-dimensional inputs
Empty, coincident, collinear, and coplanar inputs return no triangles and do not fabricate a three-dimensional solid or panic.

When an input is empty, contains fewer than four distinct points, or lies entirely on a line or plane within numerical tolerance, the result has no triangles and no invalid coordinates or indices.

### Combined mesh envelope
The existing hull API computes the envelope of all vertices across its supplied meshes, including transformed, disjoint, overlapping, and contained meshes, without requiring successful boolean union geometry.

When several translated and rotated cylindrical meshes are supplied together, the result encloses every source vertex and is a valid convex solid.

When an additional mesh lies entirely inside another mesh's convex envelope, adding that mesh leaves the envelope unchanged.

## Example

<<< @/demos/hull.sculpt.ts

<Demo name="hull" />

## See also

- [Getting started](./quickstart.md)
