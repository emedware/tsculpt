---
name: tsculpt-csg
description: "Use tsculpt mesh expressions for unions, differences and intersections. Diagnose missing holes, slivers or disconnected features."
---

# Cut and join solids with tsculpt booleans

Interpolate actual meshes in the tagged template. Use | for union, - for difference and & for intersection. Parenthesize mixed expressions. Group cutters with `union(a,b)` when they affect the same stock. Choose whether a cut should pass through added bosses before ordering the operations.

Extend through-cutters beyond both faces. Keep blind cut bottoms at the specified depth. Give joined solids real overlap inside the intended envelope. If a boolean fails, compile the stock and cutters separately, verify shared coordinates, then restore one operation at a time. Avoid coincident walls and tangent-only joints.

The example creates a fork by cutting a slot open at the positive X end and drilling the opposite end.

## Working example

Save as `src/part.tsculpt.ts` in the project and run `npx tsculpt compile src/part.tsculpt.ts -f stl -o part.stl`. Use a fresh filename when needed.

```ts
import { box, cylinder, mesh, v3 } from 'tsculpt'

export default function fork() {
  const stock = box({ radius: v3(20, 10, 2) })
  const slot = box({ radius: v3(11, 4, 3) }).translate(v3(11, 0, 0))
  const pin = cylinder({ radius: 3, height: 6, center: v3(-12, 0, 0) })
  return mesh`${stock} - (${slot} | ${pin})`
}
```
