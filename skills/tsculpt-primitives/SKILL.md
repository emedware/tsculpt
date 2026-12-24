---
name: tsculpt-primitives
description: "Choose tsculpt primitives, correct half-size or axis errors, and place or repeat geometry with vectors and transforms."
---

# Size and position tsculpt solids

For a centered box use `radius: v3(width/2, depth/2, height/2)`. A scalar radius gives a cube with twice that side radius. A sphere takes a radius. A Z-axis cylinder takes a radius and full height. Convert diameters once at the input boundary.

For a feature spanning [a,b] use center (a+b)/2 and extent b-a. Translate with `.translate(v3(x,y,z))` and retain the result. Rotate about the intended local origin before translating. Check the installed type declarations for rotation signatures. To repeat a feature N times at pitch p about zero, place index i at (i-(N-1)/2)*p.

Here the foot spans Z=0..4 and the offset boss spans Z=3..12, giving one unit of overlap.

## Working example

Save as `src/part.tsculpt.ts` in the project and run `npx tsculpt compile src/part.tsculpt.ts -f stl -o part.stl`. Use a fresh filename when needed.

```ts
import { box, cylinder, union, v3 } from 'tsculpt'

export default function stand() {
  const foot = box({ radius: v3(16, 10, 2) }).translate(v3(0, 0, 2))
  const boss = cylinder({ radius: 5, height: 9, center: v3(8, 0, 7.5) })
  return union(foot, boss)
}
```
