# Tessellation controls

Tune the resolution before constructing a curve, primitive, or extrusion. More samples give a smoother outline and a larger mesh.

## Try it

Save this as `src/parts/coarse-ring.sculpt.ts` and open it in the [dev viewer](./quickstart.md). The explicit count of four produces a square prism.

```ts
import { circle, linearExtrude } from 'tsculpt'

// Exactly this many segments, whatever the global tolerance is set to
// (use segments: 96 for a round disc instead of this square prism).
export default function coarseRing() {
  return linearExtrude(circle({ radius: 10, segments: 4 }), { height: 2 })
}
```

Remove `segments: 4` to let the viewer’s generation controls set the resolution. With automatic sampling enabled, set **Tolerance** or **Angle tolerance** to a positive value, then lower it and compare the rim and triangle count in the Status panel.

## Choose a control

| Control | Use it to |
| --- | --- |
| `grain` | Set the baseline sampling resolution. The viewer defaults to 0.5. |
| `tolerance` | Limit chordal deviation in model units when sampling curves, arcs and curved primitives. |
| `angleTolerance` | Limit the angle between samples in radians, including around a rim or along a twisted extrusion. |
| `minEdgeLength` | Reduce oversampling by capping the sample count. The constructor still keeps its minimum number of segments. |
| `maxEdgeLength` | Limit the distance between adaptive extrusion samples and bound chord lengths on supported curved primitives. |

The last four controls default to zero, which disables them. Out-of-range, negative or non-finite overrides are rejected by explicit scope validation. Set controls in the viewer’s generation parameters or use `withGlobalParameters(generation, { grain: 0.25 }, fn)` (or `withGlobals(fn, { grain: 0.25 })`) to scope typed overrides to a model computation. Previous values are restored when the scope ends, and reads outside a managed evaluation return the registered declaration defaults.

## Sampling precedence

| Where | Which setting wins |
| --- | --- |
| Constructor with explicit `segments` | The explicit count takes precedence over global controls. |
| Automatic curved sampling | The grain estimate and active upper bounds determine the required segment count. The largest requirement wins, subject to the `minEdgeLength` cap and the constructor’s minimum count. |
| Adaptive extrusion path | An explicit `sampling.maxSegmentLength` takes precedence, followed by a positive `generation.maxEdgeLength`, then `generation.grain`. With `maxEdgeLength` active, sampling refines until neighboring path origins fit the bound, including on closed and unevenly parameterized paths. |

If changing a global setting has no effect, check for an explicit segment count or sampling distance first. If a small shape still has short edges, it may already be at the constructor’s minimum segment count.
