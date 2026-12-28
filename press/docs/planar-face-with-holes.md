---
title: planar-face-with-holes
---

# planar-face-with-holes

Contour triangulation works in 2D. Fitting a perforated face to neighboring 3D surfaces still requires manual stitching. Build oriented surface patches from spatial loops through the public modeling API.

## How it works

### Build oriented surface patches from spatial loops

planarFace({outer,holes,normal}) produce an oriented open mesh from simple coplanar spatial loops with optional disjoint interior holes, preserving every boundary segment. Without a normal the outer winding determines orientation. Computed inputs resolve with the same semantics as concrete inputs.

When a tilted concave plate has two disjoint cutouts with mixed winding, area equals outer minus cutouts, normals agree and every input boundary segment occurs once.

When a patch with a subdivided straight edge joins matching walls and a bottom, the assembled solid has zero unmatched edges without welding or Boolean cuts.

When the caller supplies a nonplanar outline, touching boundaries or nested holes, the operation identifies the offending input and returns no partial geometry.

## Try it

Build an inclined perforated plate from spatial loops: give the outer loop, disjoint hole loops, and optionally an explicit normal; winding alone orients the patch when no normal is given. All points must lie in one plane (here `z = 0.2x + 1`).

```ts
import { planarFace, v3 } from 'tsculpt'

export default function inclinedPlate() {
  const outer = [v3(-5, -5, 0), v3(5, -5, 2), v3(5, 5, 2), v3(-5, 5, 0)]
  const hole = [v3(-1, -1, 0.8), v3(1, -1, 1.2), v3(1, 1, 1.2), v3(-1, 1, 0.8)]
  return planarFace({ outer, holes: [hole] })
}
```

Preview it in `npx tsculpt dev` and observe one open patch whose area is the outer area minus the hole; stitch it to neighbouring walls along the shared boundary segments.

## See also

- [Getting started](./quickstart.md)
