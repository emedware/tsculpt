---
title: contour-offset
---

# contour-offset

Create clearances and wall profiles by moving the boundary of a closed planar contour.

## How it works

### Signed offset distance

The Clipper2 offset operation expands closed polygons for positive distances and contract them for negative distances, using miter joins with a miter limit of 2.

When a 10 by 10 square is offset by 3, the result is a concentric 16 by 16 square with sharp corners.

When a 10 by 10 square is offset by -2, the result is a concentric 6 by 6 square.

### Computed contour access

The computed function `offset(contour, delta)` and the computed contour method `contour.offset(delta)` applies the same operation as `offsetBase` on the resolved contour.

When a computed square changes from side 10 to side 12 and is invalidated, recomputing either form with delta -2 yields a square of side 8.

## Try it

Offset a square profile outward by 3 (a 10×10 square becomes 16×16) or inward by −2 (6×6) to make clearance or wall profiles; positive expands, negative contracts, joins are mitered. A contour alone has nothing for the viewer or CLI to emit, so the example extrudes the offset profile into a mesh (use `offset(square({ size: 10 }), -2)` for the 6×6 inset).

```ts
import { linearExtrude, square } from 'tsculpt'

export default function outsetPlate() {
  return linearExtrude(square({ size: 10 }).offset(3), { height: 2, center: true })
}
```

Save it as a `.sculpt.ts` file, preview it in `npx tsculpt dev`, or compile it with `npx tsculpt compile outset.sculpt.ts -o outset.stl`, and observe the concentric 16×16 plate.

## See also

- [Getting started](./quickstart.md)
