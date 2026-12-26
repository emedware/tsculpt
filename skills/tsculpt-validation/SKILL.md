---
name: tsculpt-validation
description: "Check compiled tsculpt models for size, volume, open edges and visible defects. Use when debugging failed builds or validating printable parts."
---

# Verify tsculpt geometry and dimensions

Run the project's type check if available. The CLI transpiles without a full type check. Compile to a fresh binary STL. Run `node <skill-directory>/scripts/check-stl.mjs part.stl 20 10 4` using this skill's actual path and expected XYZ dimensions. Omit the three numbers for diagnostics. The example should have volume 800.

Allow for serialization rounding (the dimension check accepts the larger of 0.001 model units or 0.001%). Curved surfaces can undershoot nominal bounds because curves are approximated as vertices before operations; choose a finer `grain` or per-shape `segments` and recompile rather than expecting an operation to refine them. The [checker](scripts/check-stl.mjs) compares exact STL vertex coordinates, checks opposite edge use and positive total signed volume. Boolean outputs can contain split edges and zero-area triangles. Treat these flags as unresolved until inspected. Passing does not establish absence of intersections, correct clearances or manufacturability. Inspect unexpected boundaries before repairing geometry.

Run `npx tsculpt dev -d .` from the model directory or use the existing preview. Inspect top, side and oblique views, check open bores and count repeated features. Compare extremes of editable controls. If a defect appears, isolate the first failing feature and recompile after correcting it. Report any unavailable checks explicitly.

## Working example

Save as `src/part.sculpt.ts` in the project and run `npx tsculpt compile src/part.sculpt.ts -f stl -o part.stl`. Use a fresh filename when needed.

```ts
import { box, v3 } from 'tsculpt'

export default function gauge() {
  return box({ radius: v3(10, 5, 2) })
}
```
