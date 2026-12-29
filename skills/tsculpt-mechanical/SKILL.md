---
name: tsculpt-mechanical
description: "Model tsculpt enclosures, plates, holes, posts, clearances and mating parts; hollow solids with shell(), round or bevel solid edges with fillet()/chamfer() including edge selection, and use optional manufacturing profiles (printer/material catalogs, calibrated fits, gap coupons, one-time compensation) from tsculpt/manufacturing."
---

# Design fitted tsculpt parts and mounts

Look up signatures, option types, and methods in the local [tsculpt API reference](../tsculpt-modeling/api-reference.md).

Choose a shared datum for the part and its mate. Drive hole patterns from the same centers. For four corner holes use ±(width/2-inset) and ±(depth/2-inset). Verify inset exceeds the hole radius plus the required edge material. Check screw head and tool access as well as shaft clearance.

For a tray subtract an inner box reduced by twice the wall in X and Y. Start the cavity at floor thickness and overshoot the rim. For a lid lip subtract twice the per-side clearance from each cavity dimension. Keep the lid and tray as separate functions. Inspect their assembled sections for interference. Use the specified process tolerance or document an assumed clearance.

Hollow instead of hand-subtracting a cavity: `shell(thickness)` on a closed mesh keeps the outer surface unchanged and appends an inward-offset, reversed cavity shell at uniform perpendicular wall thickness (volume = outer − cavity). Input must be closed, manifold, consistently oriented with positive volume; thickness must be positive/finite and fit the smallest feature — too thick, open, or collapsing input throws with no geometry, and the source is not mutated. Cut drain/access holes afterwards with ordinary subtractions (see [CSG](../tsculpt-csg/SKILL.md)). On curved tessellations the wall is facet-wise, so check `analyze()` volume/bounds after shelling.

Round or bevel solid edges with `fillet(radius, segmentsOrOptions?)` / `chamfer(distance, options?)` (also standalone `filletMesh`/`chamferMesh`). Both need a closed, oriented, manifold solid; size 0 returns an unchanged copy, negative/non-finite size (or non-positive-integer fillet segments) throws. An oversize request is reduced toward the largest size with fitting room (on the legacy/simple path this is bounded by half the shortest facet edge), but do not assume clamping always succeeds: if trims still collide or the built result fails post-validation the operation throws naming the rejected edge/result instead of returning geometry or a near-zero sliver. Default selection takes every feature edge (facet turn ≥30°) and excludes coplanar diagonals and seams strictly below that threshold — so a finely tessellated sphere or cylinder side seams (turn <30°) are excluded, while a coarse tessellation qualifies (e.g. a 10-segment cylinder's 36° side seams, exactly-30° seams of a 12-sided prism/cylinder, and a low-segment sphere's edges are selected); concave edges add material. To target only some edges pass selection in the options (the criteria below are unioned): explicit `edges` (vertex-index pairs/`{a,b}`/`{endpoints}`; unknown edges throw), `at`/`position` + `tolerance` midpoint proximity, `minAngleDegrees` (turn threshold criterion), `connectedTo`/`chainFrom` seed edges with expansion to their connected feature-edge chain or closed loop (`connected`/`loop`), or a `predicate`/`where` over `SolidEdgeInfo` (endpoints, facets, `angleDegrees`, midpoint, length, `concave`). `creaseAngleDegrees` (default 30°) is different: it is a threshold *modifier*, not a unioned criterion — it sets the feature threshold for the default selection and for chain/loop expansion, so use it to raise/lower what counts as a feature edge, not to add edges by itself. Inspect candidates first with `analyzeSolidFacets(mesh)` / `selectSolidEdges(mesh, options)` when available in the installed version. Unselected edges stay sharp. Fillet sampling defaults from `generation.grain`; pass `{segments}` for a fixed count.

For mold and housing draft, select planar wall faces with persistent face handles and call `draftWalls(mesh, {selection, pull, neutral?, angle, tolerance?})` (computed; concrete `draftMesh`, method `mesh.draft`): vertices at signed axial distance `t` from the neutral plane perpendicular to `pull` move by `-t·tan(angle)` inward along the wall's horizontal normal, the neutral section stays fixed, incident neighbors retrim, and reversing `pull` reverses the slope. Collapsed/inverted walls, unresolved selections or walls parallel to `pull` return `report.ok: false`, `failedFace`/`failedName` and no `mesh`; invalid options or open/non-manifold inputs throw.

For optionally calibrated fits and compensation, import from `tsculpt/manufacturing` (never needed by plain models): `getPrinter(id)` / `getMaterial(id)` return frozen catalog entries (stable ids, mm units, density in g/cm3), `editablePrinterCopy` / `editableMaterialCopy` make user copies, and `manufacturingParameters()` — or the granular `printerParameters()` / `materialParameters()` / `fitParameters()` / `compensationParameters()` / `validationParameters()` exported as `libraryParameters` — publishes only the used controls to the viewer editor. A material-only model exports `materialParameters()` and gets no fit controls. Generate test pairs with `generateLabeledCoupons({ candidateGapsMm, orientation, featureClass })`, save a fit with `calibrationRecordFromCoupon(pair, { printerId, materialId, process, orientation, featureClass, fit }, measuredGapMm)` (user measurements stay separate from nominal gaps), and resolve allowances with `resolveInputAllowance` (explicit per-side allowance first, then calibrated fit — exact printer/material/process/orientation/feature match only, a miss is diagnosed, never reused — then bucket default, then zero). Apply process compensation separately and once with `compensateMesh(mesh, { xyShrinkage, zShrinkage, firstLayerReliefMm })` in build coordinates; `applyManufacturingCompensation` on a resolved mesh returns a report with nominal vs compensated sizes, and re-applying to an already-compensated mesh is a no-op. Declare any slicer compensation via `slicerDeclared` to get a `duplicate-slicer-compensation` warning — never infer slicer state. For a matched interface from one nominal profile, use `matingPair(profile, options)` (also in `tsculpt/manufacturing`): it offsets round, polygonal, keyed or tapered profiles along adjacent edge normals, splitting a positive gap `g` by `femaleShare` (default 1, male fixed; the socket expands by `f*g`, the male contracts by `(1-f)*g`; negative allowance is interference), with independent `axialClearance` at the seated stop and measurement at `seatingPlane` for tapers. In sculpt files build the profile concretely from plain numbers (`ContourBase.from(points)`) so the pair resolves synchronously; computed profiles return a `Computed` result to `.compute()`. Resolve the allowance with `resolveMatingAllowance` (explicit `clearance` first, then a calibrated `fit`, then `defaultClearance`, then zero; unknown fits throw). `matingSocketCutter(profile, options)` returns only the offset bore cutter. The result's `report` carries requested vs measured per-side clearance, nominal and sampled diameters, offsets, axial play and seating/socket depths — tessellation deviation is reported separately from fit. A collapsing offset or eliminated named feature (`features: [{ id, points }]`) throws naming the feature/member and failed allowance before either member is returned.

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
