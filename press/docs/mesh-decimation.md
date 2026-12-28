---
title: mesh-decimation
---

# mesh-decimation

Decimation can reduce triangle counts toward the requested target while preserving boundary loops and manifold topology on supported inputs.

## How it works

### Topology-preserving triangle reduction

Decimation reduces triangle counts toward the requested target while preserving boundary loops and manifold topology on supported inputs.

When a closed manifold mesh is decimated, the result remains closed and reports if further collapses would violate topology before the target is reached.

## Try it

Reduce triangle count toward a target while preserving boundary loops and manifold topology; the detailed result reports where it stopped. The snippet mirrors the `simplified` export of the repository sculpt `example/features/mesh-resolution.sculpt.ts`: it logs the source/achieved triangle counts (12 → 48 on subdivision, then toward the 24 target) and its default export is the decimated *mesh*, so it previews and compiles like any other sculpt.

```ts
import { decimateMeshDetailed, subdivideMesh } from 'tsculpt'
import { box, v3 } from 'tsculpt'

export default async function simplified() {
  const refined = subdivideMesh(await box({ radius: v3(10, 6, 4) }).compute(), 1)
  const result = decimateMeshDetailed(refined, 24)
  console.warn(
    `decimate: ${result.sourceTriangles} -> ${result.achievedTriangles} triangles` +
      ` (target ${result.targetTriangles}, stopped: ${result.stoppedReason}, collapses: ${result.collapses})`,
  )
  return result.mesh
}
```

Preview `simplified.sculpt.ts` in `npx tsculpt dev` or compile it with `npx tsculpt compile simplified.sculpt.ts -o simplified.stl`: the console reports the achieved count, and the exported mesh is the reduced solid (the `openBox` export of the linked example keeps the rim boundary loop the same way).

## See also

- [Getting started](./quickstart.md)
