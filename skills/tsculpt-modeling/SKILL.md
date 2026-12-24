---
name: tsculpt-modeling
description: "Create or revise a complete tsculpt TypeScript model from a description, sketch or measurements. Use for .tsculpt.ts projects and multi-feature parts."
---

# Build a model from a dimensional brief

Read nearby sculpt files, package scripts and `tsculpt.config.json`. Use the project's installed version and sculpt directory. For a new npm project add `tsculpt` as a dependency. Import from 'tsculpt' directly. The CLI transpiles a single scene file, so keep helpers there unless the project already handles external modules.

1. Record units, reference origin, outer dimensions, symmetry and mating faces. Follow project units or state an assumption such as millimeters. Separate fixed dimensions from derived ones.
2. Start with a function returning one solid. Use named functions for separately manufactured parts. Keep the default export useful for preview. Build in local coordinates and place each finished feature once.
3. For placement read [primitives](../tsculpt-primitives/SKILL.md), for cuts and joins read [CSG](../tsculpt-csg/SKILL.md), and for shaped sections read [profiles](../tsculpt-profiles/SKILL.md). Use [mechanical](../tsculpt-mechanical/SKILL.md) for fits and [parametric](../tsculpt-parametric/SKILL.md) for editable controls.
4. Compile early, then add detail. Follow [validation](../tsculpt-validation/SKILL.md) to check dimensions and inspect the preview. Use [export](../tsculpt-export/SKILL.md) for deliverables. Report the source, actual outputs, assumptions and checks performed.

The example rests on Z=0 and measures 40 × 24 × 6.

## Working example

Save as `src/part.tsculpt.ts` in the project and run `npx tsculpt compile src/part.tsculpt.ts -f stl -o part.stl`. Use a fresh filename when needed.

```ts
import { box, v3 } from 'tsculpt'

export default function part() {
  const block = box({ radius: v3(20, 12, 3) })
  return block.translate(v3(0, 0, 3))
}
```
