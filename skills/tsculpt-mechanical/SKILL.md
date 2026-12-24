---
name: tsculpt-mechanical
description: "Model tsculpt enclosures, plates, holes, posts, clearances and separately exported mating parts."
---

# Design fitted tsculpt parts and mounts

Choose a shared datum for the part and its mate. Drive hole patterns from the same centers. For four corner holes use ±(width/2-inset) and ±(depth/2-inset). Verify inset exceeds the hole radius plus the required edge material. Check screw head and tool access as well as shaft clearance.

For a tray subtract an inner box reduced by twice the wall in X and Y. Start the cavity at floor thickness and overshoot the rim. For a lid lip subtract twice the per-side clearance from each cavity dimension. Keep the lid and tray as separate functions. Inspect their assembled sections for interference. Use the specified process tolerance or document an assumed clearance.

Here a 6 mm pin has 0.2 mm radial clearance in a 6.4 mm bore. Compile the pin separately with `-e pin`. Both parts share the origin for fit checks.

## Working example

Save as `src/part.tsculpt.ts` in the project and run `npx tsculpt compile src/part.tsculpt.ts -f stl -o part.stl`. Use a fresh filename when needed.

```ts
import { box, cylinder, mesh, v3 } from 'tsculpt'

const shaft = 3
const gap = 0.2

export function pin() {
  return cylinder({ radius: shaft, height: 16 })
}

export default function mount() {
  const plate = box({ radius: v3(20, 12, 3) })
  const tool = cylinder({ radius: shaft + gap, height: 8 })
  return mesh`${plate} - ${tool}`
}
```
