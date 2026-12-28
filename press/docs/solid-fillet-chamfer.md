---
title: solid-fillet-chamfer
---

# solid-fillet-chamfer

Bevel or round every edge of a qualifying planar-faceted solid with a uniform size, replacing sharp edges and vertices with flat bands or tangent arc surfaces while keeping the result closed and printable.

## How it works

### Solid chamfer

On a qualifying solid, `AMesh.chamfer(distance)` replaces selected feature edges with planar bevel bands and closes all affected junctions into a printable solid.

When a 10×10×10 cube is chamfered with distance 1, the result has 24 vertices and 44 triangles, `analyze()` reports `printable`, and its volume is smaller than 1000.

When a convex straight-sided prism has a shortest edge of length 4 and is chamfered with distance 5, the distance is clamped to 2 and the operation succeeds.

When a tetrahedron is chamfered with a distance far larger than its edges, the effective size is clamped to the available in-plane room (so inset/tangent segments keep non-negative length; this bound can be smaller than half the shortest edge) and the operation succeeds with a `printable` result.

When `distance` is 0, the result has the same vertices and faces as the source without an error.

### Solid fillet

On a qualifying solid, `AMesh.fillet(radius, segments?)` replaces selected feature edges with tangent arc strips with explicit or grain-derived sampling and closes all affected junctions into a printable solid.

When a 10×10×10 cube is filleted with radius 1 and `segments: 4`, `analyze()` reports `printable` and the volume lies between a chamfer of size 1 and the source cube.

When no `segments` value is supplied and `generation.grain` is reduced, the fillet surfaces have more faces.

When `radius` is 0, the result has the same vertices and faces as the source without an error.

### Qualification and rejection

Both operations accept closed oriented manifold solids including curved tessellations, concave edges and arbitrary vertex valence. Selection supports position, angle, connected chains, loops and explicit edge sets. Default selection includes all feature edges and excludes smooth seams and coplanar diagonals. Unselected edges remain sharp outside junction trims. Rim size is independent of sampling chord length.

When a radius 3 fillet or distance 3 bevel targets only the upper loop of a 96-sided diameter 50 cylinder of height 8, the lower rim stays sharp, the upper setback is 3 within sampling tolerance and the solid remains printable.

When both operations run separately on an L recess and a four-edge pyramid apex, concave bands add material where appropriate, junctions close and no internal triangulation diagonal becomes a crease.

When the caller supplies open or nonmanifold input, an unknown edge or colliding trims after size resolution, the operation identifies the offending input and returns no partial geometry.

When the operation is called on a prism whose caps have fan-centre vertices, or on a cube whose edges are midpoint-subdivided, the operation succeeds and matches the result for the same solid without those vertices.

When the operation is called on a mesh whose faces reference out-of-range vertices, an error states that a closed manifold solid is required.

### Chamfer and fillet input validation

`chamfer` and `fillet` throw a descriptive error for negative or non-finite sizes and for `segments` values that are not positive integers, returning no geometry.

When `chamfer(-1)` or `fillet(Number.NaN)` is called, an error naming the size is thrown.

When `fillet(1, 0)` or `fillet(1, 1.5)` is called, an error stating that segments must be a positive integer is thrown.

### Computed chamfer and fillet access

The computed `Mesh` facade exposes `chamfer` and `fillet` with the same behavior as the base class, as computed methods like `smooth` and `section`.

When `box({}).chamfer(0.1)` is called on a public constructor result, the result is computed geometry that resolves to the chamfered mesh.

### Feature edge classification

Both methods use the 30° threshold with the existing coordinate tolerance to exclude shallow tessellation seams from default selection while retaining sharper edges. Explicit selection allows shallow creases. Computed and concrete inputs agree. Results pass post-validation.

When default selection examines a finely tessellated cylinder or a sphere with no qualifying creases, the cylinder rims qualify without side seams and the sphere returns an unchanged copy.

When either operation runs with feasible size on a 10-segment cylinder or 12-sided prism, the 36° and 30° turns qualify and the result is printable.

When the built result fails post-build validation, the operation throws an error stating that the result failed validation and returns no geometry.

When the operation is called on a mesh with a missing face or an edge shared by more than two faces, an error states that a closed manifold solid is required.

## Example

<<< @/demos/edge-rounding.sculpt.ts

<Demo name="edge-rounding" />

## See also

- [Getting started](./quickstart.md)
