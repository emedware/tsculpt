---
name: tsculpt-parametric
description: "Add tsculpt parameter controls, Decimal ranges, named inputs and CLI overrides, or debug invalid parameter combinations."
---

# Expose editable tsculpt dimensions

Use literal property labels and numeric defaults in the exported function parameter. Keep labels stable because CLI JSON uses them exactly. Place `// @group Dimensions` above related inputs. Derive radii, offsets and wall thicknesses inside the function. Validate coupled constraints in code. Type assertions alone cannot enforce runtime ranges.

Compile defaults, both valid ends and an invalid combination. Try `--params '{"Outer diameter":30,"Bore":10}'` and verify the XY envelope approaches 30 within tessellation tolerance; the envelope approaches that bound at the sampling density fixed before the operation, so use a finer `grain` or explicit `segments` if a tighter bound is needed. A bore equal to the outer diameter must fail.

## Working example

Save as `src/part.sculpt.ts` in the project and run `npx tsculpt compile src/part.sculpt.ts -f stl -o part.stl`. Use a fresh filename when needed.

```ts
import { type Decimal, cylinder, mesh } from 'tsculpt'

export default function spacer({
  // @group Dimensions
  'Outer diameter': outer = 20 as Decimal<5, 80>,
  Bore: bore = 6 as Decimal<1, 50>,
} = {}) {
  if (!(bore > 0 && outer > bore)) throw new Error('Require 0 < bore < outer diameter')
  const body = cylinder({ radius: outer / 2, height: 8 })
  const tool = cylinder({ radius: bore / 2, height: 10 })
  return mesh`${body} - ${tool}`
}
```
