---
title: solid-shell
---

# solid-shell

Hollow a closed solid to a uniform wall thickness while keeping the outer surface unchanged, producing a closed solid whose interior cavity is expressed as an inward-offset, reversed shell.

## How it works

### Shell a closed solid

`AMesh.shell(thickness)` returns a new mesh that keeps the source outer surface and adds an inward-offset cavity shell with reversed orientation, forming a closed, consistently oriented solid whose signed volume equals the outer volume minus the cavity volume. The source mesh is not mutated.

When a 20×10×6 box is shelled with thickness 1, `analyze()` reports `printable`, the volume is approximately 1200 − 576 = 624 and the outer bounds are unchanged.

When a cylinder of radius 5 and height 10 is shelled with thickness 1, the result is watertight and manifold with positive volume smaller than the source.

When `shell` is called on a mesh, the source mesh still has its original vertices, faces and volume.

### Uniform wall thickness on planar faces

For planar-faceted solids, each inner face is parallel to its corresponding outer face at a perpendicular distance of `thickness`, and inner corners lie at the intersection of the offset face planes so the wall is not thinned at edges or corners.

When a 20×10×6 box centred at the origin is shelled with thickness 1, the inner cavity bounds are 18×8×4 and concentric with the outer bounds.

When the wall at a box corner is measured perpendicular to each incident outer face, each distance equals the requested thickness.

### Shell input validation

`shell` throws a descriptive error and returns no geometry when `thickness` is non-positive or non-finite, when the input mesh is not closed, manifold and consistently oriented with positive volume, or when the inward offset collapses or inverts an inner face.

When `shell(0)`, `shell(-1)` or `shell(Number.NaN)` is called, an error naming the shell thickness is thrown.

When `shell` is called on a mesh with a missing face or an edge shared by more than two faces, an error stating that shell requires a closed manifold solid is thrown.

When a 2×2×2 box is shelled with thickness 2, an error stating that the thickness exceeds the solid's feature size is thrown.

When a 2×2×2 box is shelled with thickness 0.5, the result is printable and its volume is approximately 8 − 1 = 7.

### Computed shell access

The computed `Mesh` facade exposes `shell` with the same behavior as the base class, as a computed method like `smooth`.

When `shell(0.1)` is called on a public box constructor result, the result is computed geometry that resolves to the hollowed mesh.

## Try it

Hollow a closed solid to a uniform wall: a 20×10×6 box shelled with thickness 1 keeps its outer bounds, gains an 18×8×4 cavity, and `analyze()` still reports printable (volume ≈ 624).

```ts
import { box, v3 } from 'tsculpt'

export default function hollowBox() {
  return box({ radius: v3(10, 5, 3) }).shell(1)
}
```

Thickness must be positive and fit the smallest feature; too-thick shells throw instead of returning partial geometry.

## See also

- [Getting started](./quickstart.md)
