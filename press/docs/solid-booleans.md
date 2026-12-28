---
title: solid-booleans
---

# solid-booleans

Combine solid meshes through the computed geometry API. Operands are already-tessellated triangle meshes; results inherit operand tessellation and no analytic curve is retained. This baseline describes operand handling and basic set operations. Intersection robustness is tracked separately.

## How it works

### Union and intersection

`union` and `intersect` accept one or more mesh inputs and return a computed mesh. The ts-csg backend combines successive operands with the accumulated union or intersection.

When either operation is computed with one mesh, the resulting geometry is unchanged.

When three mutually disjoint closed boxes are unioned, the resulting mesh contains all three solids.

When three meshes A, B and C are intersected, the backend intersects A with B and uses that result as the first operand against C.

### Ordered subtraction

`subtract(A, B)` returns a computed mesh representing the part of A outside B for simple closed solids.

When a box is subtracted from a second box separated from it by a gap, the second box remains unchanged and the cutter is absent.

When a centered cylinder of radius 3 and height 30 is subtracted from a centered 20×20×20 box using ts-csg, the resulting mesh has a through-hole and no degenerate triangles; every undirected edge has exactly two incident faces with opposite traversal.

### Degenerate-face cleanup

The ts-csg adapter omits zero-area faces and faces with invalid or repeated indices from union, intersection, subtraction and hull results, using the same scale-independent collinearity test as mesh repair.

When a boolean backend returns a valid triangle alongside a zero-area triangle, the resulting mesh keeps the valid face and exposes no zero-area, invalid-index or repeated-index faces.

### Booleans consume tessellated operands

Boolean operands are treated as already-tessellated triangle meshes. Union, intersection, subtraction and hull consume the operands' existing vertices and faces without resampling or refining operand curves, and yield results that inherit operand tessellation with additional vertices only from boolean intersection and splitting.

When a through-cylinder is subtracted from a box, the curved wall of the result is bounded by the cylinder's sampled segments and boolean intersection vertices; the operation does not resample the cylinder at higher resolution.

When a boolean is computed from low-density curved operands, the result's curved boundaries follow those operands' straight segments and are not replaced by a smoother analytic boundary.

### Closed planar truncation by a box

To truncate a tip along one box face, subtract the box from a closed, consistently oriented solid: the surface above the cut is retained and the result closes along the cut plane. This only works cleanly when the plane crosses the tip in a simple loop and clears the solid's other features.

For the pointed coat-rack hub, span a box from the underside up to the intended horizontal sole plane and subtract it with ts-csg. The hub comes out flattened — a triangular sole lies on the cut plane, the removed tip is gone, and the socket mouths, walls and blind stops are preserved, with every undirected edge still having exactly two incident faces with opposite traversal. If the sole is not flat or a socket is cut, the box is probably not clearing the hub or the plane is not crossing the tip in a simple loop; adjust the box instead of accepting the result.

### Deterministic closed subtraction with disconnected cutters

Subtracting a disconnected union of separated cylinders from a closed plate produces a deterministic closed mesh for equivalent cutter component orders.

When a plate is cut by the union of four separated through-cylinders, all four bores are clear, each edge has two oppositely directed incidences, and component order does not change canonical geometry.

### Capped plane clipping

Mesh and computed mesh cutByPlane(normal, origin?) retains the closed portion on the positive side of the plane including its boundary, defaulting the origin to zero. A zero or nonfinite normal or nonfinite origin raises a descriptive error.

When a horizontal plane through the cavity cuts a closed hollow box with upward normal, the upper half has a downward-facing annular cap and every edge has two opposite incidences.

When the solid lies strictly on one side, the positive side returns the unchanged solid and the negative side returns an empty mesh.

### Equivalent planar subtraction

Optimized box subtraction preserves ordered subtraction and uses general CSG whenever a single clipping plane cannot be proven equivalent.

When a cutter side also crosses the operand, the bounded cut preserves material outside the cutter footprint.

When only the top face of a spanning box crosses the pointed hub transversely, the accelerated result matches the general cut in volume, sole plane, closed topology and socket geometry.

## Example

<<< @/demos/plate.sculpt.ts

<Demo name="plate" />

## Trimming with intersection

Keep only the part of a solid that lies inside a second solid, for example trimming a hub tip with a keep-box: `intersect(a, b)` (also exposed as `a & b` in a `mesh` expression). The result is a closed solid bounded by the keep-box face, so intersecting is the way to flatten a tip at an exact plane while preserving features above it. Save the snippet as a `.sculpt.ts` file — the CLI compiler needs a default (or function) export, not a bare computed const.

```ts
import { box, intersect, v3 } from 'tsculpt'

// The slab of `a` that also lies inside `b`: x from 2 to 3, volume 4 for
// the boxes below (see “Choosing an operation” below).
export default function slab() {
  return intersect(
    box({ radius: v3(1.5, 1, 1), center: v3(1.5, 1, 1) }),
    box({ radius: v3(1.5, 1, 1), center: v3(3.5, 1, 1) }),
  )
}
```

Preview it with `npx tsculpt dev` or compile it with `npx tsculpt compile slab.sculpt.ts -o slab.stl`; observe that the result spans only the overlap (x from 2 to 3) and `analyze()` reports it printable.

## See also

- [Getting started](./quickstart.md)
