---
name: tsculpt-mechanical
description: "Model tsculpt enclosures, plates, holes, posts, clearances and mating parts; hollow solids with shell(), and round or bevel solid edges with fillet()/chamfer() including edge selection."
---

# Design fitted tsculpt parts and mounts

Look up signatures, option types, and methods in the local [tsculpt API reference](../tsculpt-modeling/api-reference.md).

Choose a shared datum for the part and its mate. Drive hole patterns from the same centers. For four corner holes use ±(width/2-inset) and ±(depth/2-inset). Verify inset exceeds the hole radius plus the required edge material. Check screw head and tool access as well as shaft clearance.

For a tray subtract an inner box reduced by twice the wall in X and Y. Start the cavity at floor thickness and overshoot the rim. For a lid lip subtract twice the per-side clearance from each cavity dimension. Keep the lid and tray as separate functions. Inspect their assembled sections for interference. Use the specified process tolerance or document an assumed clearance.

Hollow instead of hand-subtracting a cavity: `shell(thickness)` on a closed mesh keeps the outer surface unchanged and appends an inward-offset, reversed cavity shell at uniform perpendicular wall thickness (volume = outer − cavity). Input must be closed, manifold, consistently oriented with positive volume; thickness must be positive/finite and fit the smallest feature — too thick, open, or collapsing input throws with no geometry, and the source is not mutated. Cut drain/access holes afterwards with ordinary subtractions (see [CSG](../tsculpt-csg/SKILL.md)). On curved tessellations the wall is facet-wise, so check `analyze()` volume/bounds after shelling.

Round or bevel solid edges with `fillet(radius, segmentsOrOptions?)` / `chamfer(distance, options?)` (also standalone `filletMesh`/`chamferMesh`). Both need a closed, oriented, manifold solid; size 0 returns an unchanged copy, negative/non-finite size (or non-positive-integer fillet segments) throws. An oversize request is reduced toward the largest size with fitting room (on the legacy/simple path this is bounded by half the shortest facet edge), but do not assume clamping always succeeds: if trims still collide or the built result fails post-validation the operation throws naming the rejected edge/result instead of returning geometry or a near-zero sliver. Default selection takes every feature edge (facet turn ≥30°) and excludes coplanar diagonals and seams strictly below that threshold — so a finely tessellated sphere or cylinder side seams (turn <30°) are excluded, while a coarse tessellation qualifies (e.g. a 10-segment cylinder's 36° side seams, exactly-30° seams of a 12-sided prism/cylinder, and a low-segment sphere's edges are selected); concave edges add material. To target only some edges pass selection in the options (the criteria below are unioned): explicit `edges` (vertex-index pairs/`{a,b}`/`{endpoints}`; unknown edges throw), `at`/`position` + `tolerance` midpoint proximity, `minAngleDegrees` (turn threshold criterion), `connectedTo`/`chainFrom` seed edges with expansion to their connected feature-edge chain or closed loop (`connected`/`loop`), or a `predicate`/`where` over `SolidEdgeInfo` (endpoints, facets, `angleDegrees`, midpoint, length, `concave`). `creaseAngleDegrees` (default 30°) is different: it is a threshold *modifier*, not a unioned criterion — it sets the feature threshold for the default selection and for chain/loop expansion, so use it to raise/lower what counts as a feature edge, not to add edges by itself. Inspect candidates first with `analyzeSolidFacets(mesh)` / `selectSolidEdges(mesh, options)` when available in the installed version. Unselected edges stay sharp. Fillet sampling defaults from `generation.grain`; pass `{segments}` for a fixed count.

Here a 6 mm pin has 0.2 mm radial clearance in a 6.4 mm bore. Compile the pin separately with `-e pin`. Both parts share the origin for fit checks.

## Working example

Save as `src/part.sculpt.ts` in the project and run `npx tsculpt compile src/part.sculpt.ts -f stl -o part.stl`. Use a fresh filename when needed.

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
