---
title: local-coordinate-frames
---

# local-coordinate-frames

Authors repeat trigonometry and reverse triangles by hand for inclined or mirrored parts. Place geometry in reusable local frames through the public modeling API.

## How it works

### Place geometry in reusable local frames

frame({origin,z,xHint}) with optional xHint provides orthonormal placement, point and direction transforms, inverse, composition, reflection and winding-preserving mesh placement. The default X hint is the least parallel coordinate axis with XYZ tie order. Computed inputs resolve with the same semantics as concrete inputs.

When a parent translates by (2,0,0) and its child rotates X onto Y, local (1,0,0) maps to (2,1,0), directions omit translation and inverse recovers the input.

When a closed asymmetric part is reflected twice, each result keeps positive signed volume and the second restores original coordinates.

When the caller supplies zero Z, a parallel hint or a nonfinite origin, the operation identifies the offending input and returns no partial geometry.

## Rotating about an arbitrary axis

To turn a part about a chosen axis, use the axis-angle form `rotate(axis)`, where the axis vector's direction is the axis and its magnitude is the angle: rotating about `(-1, 0, 0)` through angle `a` agrees with `rotateX(-a)`. The snippet rotates a block 90° about the -X axis with the axis form, then places it with a translation frame; the named `turnedByRotateX` export shows the equivalent `rotateX` call.

```ts
import { box, frameBase, v3 } from 'tsculpt'

export default async function turnedBlock() {
  const block = await box({ radius: v3(1, 2, 3) }).rotate(v3(-Math.PI / 2, 0, 0)).compute()
  return frameBase({ origin: v3(2, 0, 0) }).place(block)
}

export function turnedByRotateX() {
  return box({ radius: v3(1, 2, 3) }).rotateX(-Math.PI / 2)
}
```

The placed block spans x from 1 to 3, y from -3 to 3 and z from -2 to 2 (the y/z extents swap under the quarter turn). Rotate twice by opposite angles, or compose a frame with its inverse , to recover the original placement.

## See also

- [Getting started](./quickstart.md)
