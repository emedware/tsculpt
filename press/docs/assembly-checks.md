---
title: assembly-checks
---

# Assembly checks

`checkAssemblyPath(options)` from `tsculpt/manufacturing` measures the
minimum signed gap along an insertion, sliding or rotation path and locates
collisions between a moving part and fixed obstacles. A final seated view
misses collisions during travel: this check samples poses along the path,
refines intervals near contact, and reports the pose, obstacle, gap and
witness points where interference occurs. Models that never import
`tsculpt/manufacturing` are unaffected.

<<< @/demos/travel.sculpt.ts

<Demo name="travel" />

## API

```ts
import { box, v3 } from 'tsculpt'
import { checkAssemblyPath } from 'tsculpt/manufacturing'

const report = checkAssemblyPath({
  moving: { id: 'pin', mesh: pin, tolerance: 0.1 },
  obstacles: [
    { id: 'rib', mesh: rib, tolerance: 0.1 },
    { id: 'hub', mesh: hub, pressZones: [{ id: 'bore', min: [-2, -2, -2], max: [4, 2, 2] }] },
  ],
  path: { kind: 'slide', from: v3(-6, 0, 0), to: v3(6, 0, 0) },
})
console.log(report.status, report.minimumGapMm, report.minimumGap?.poseT)
```

`moving` and each entry in `obstacles` carry a mesh and an optional stable
`id` (defaults: `moving`, `obstacle-<index>`). `path` accepts a translation
(`slide`, `sliding`, `insert`, `insertion`, `translate` or `translation`
with `from` and `to` offsets) or a rotation (`rotate` or `rotation` with
`axis`, optional `origin`, `fromAngle` and `toAngle` in radians).

### Defaults and sampling

- `samples` — coarse path subdivisions before refinement. Default `16`.
- `samplingBudget` — maximum pose evaluations across all tolerance
extremes. Default `2048`.
- `minPoseSpacing` — refinement stops once an interval is no wider than
this t span. Default `0.01`.
- `nearContact` — positive gaps at or below this distance (mm) trigger
refinement. Default `0.25`.
- `maxRefinementDepth` — maximum bisection depth per interval. Default `12`.
- `tolerance` — default symmetric tolerance half-width (mm) for parts that
omit `tolerance`; default `0`.
- `contactTolerance` — numerical triangle contact tolerance (mm); defaults
to `max(1e-9, diagonal × 1e-9)`.
- `partFrame` — coordinate frame for reported measurements; default
identity (build coordinates).

Each part is stored as its own triangle bounding hierarchy. The moving
hierarchy is placed and traversed against every obstacle hierarchy at each
sampled pose. When any part tolerance is non-zero, the check evaluates the
contracted `min`, `nominal` and expanded `max` tolerance extremes along
averaged vertex normals. Near-contact intervals and coarse intervals whose
tolerance-aware swept bounds approach an obstacle are bisected until they are
clear or reach `minPoseSpacing`; rotation intervals use the exact vertex arc
bounds so collisions between sampled angles are still refined and located.

### Signed separation and witness points

`minimumGap` (and `minimumGapMm`) reports the smallest signed separation found:
positive is a clear gap in mm, negative is interference depth, and `0` is
contact. For each pair of connected components with crossing surfaces, the
check takes the smallest projection overlap along that pair's face normals.
It reports the deepest interference and its witnesses, not the projection
of all colliding components together. Two separate 0.05 mm overlaps report
`-0.05`, and crossing bars with a 1 mm overlap report `-1` even when a
vertex lies on a boundary. Contained solids
without surface crossing fall back to the deepest vertex containment depth.
`collisions` lists every colliding sample sorted by gap, while
`intentionalInterferences` lists allowed press overlaps separately. Each
entry carries `classification`, `obstacleId`, `zoneId`/`zoneLabel` for press
zones, `poseT`, `pose` (translation vector or rotation axis/origin/angle),
`toleranceExtreme`, `measuredGapMm`, `signedSeparationMm` and witness points
on both surfaces in the part frame (`movingPartFrame`/`fixedPartFrame`) and
build frame (`movingBuildFrame`/`fixedBuildFrame`).

`obstacles` summarizes each obstacle's status (`clear`, `intentional`,
`collision` or `unresolved`), minimum gap and contact counts. `sampling`
reports the initial sample count, distinct sampled poses, evaluations used,
budget, global `poseSpacing` (largest t gap between sampled poses) and
`uncertaintyMm` (largest moving-part displacement between adjacent sampled
poses). All calibration and sampling state is scoped to the call: no state
is shared between evaluations.

### Diagnostics

`checkAssemblyPath` accepts an optional `diagnostics` mode: `'auto'` (default),
`'warn'` and `'silent'`. A collision records an `error` (`assembly-collision`)
identifying the obstacle, pose and signed gap in millimetres at the reported
minimum; unresolved travel intervals record a `warning`
(`assembly-unresolved`) reporting the unresolved intervals and uncertainty
without claiming clearance. Clear travel and intentional press contacts stay
quiet. Warning mode downgrades the collision to a warning so an intentional
failure can still compile; return values stay unchanged. See
[Model diagnostics](./model-diagnostics.md).

### Press fits and tolerance extremes

Interference is classified as `intentional` when its witness midpoint lies
inside a `pressZones` axis-aligned box (build coordinates) on that obstacle,
or when the obstacle declares `pressFit: true` (optionally
`{ id, label }`). Any other interference is a `collision`. Press zones do not
mask unrelated obstructions: when a press-fit region and another obstacle
both overlap at a tolerance extreme, the report lists them in separate
fields with separate obstacle statuses.

## Failure behavior

Malformed options throw before geometry is built: missing moving part or
obstacles, duplicate obstacle ids, non-finite vectors, zero rotation axes,
negative tolerances, non-positive `samples`/`samplingBudget`, a
`minPoseSpacing` outside `(0, 1]`, negative `nearContact`, non-positive
`contactTolerance`, reversed press-zone bounds, or a `samplingBudget` too
small for the initial pose grid. A valid check never throws for interference.
When the sampling budget runs out while an interval still needs refinement,
the check does not declare the path clear: it reports `status: 'unresolved'`,
`ok: false`, and `unresolvedIntervals` entries with `fromT`, `toT`, affected
`obstacleIds`, `toleranceExtreme` and `reason: 'sampling-budget'`. The same
applies at the resolution limit: a leaf interval at `minPoseSpacing` (or
`maxRefinementDepth`) is checked separately for each obstacle. If its bounds
overlap the swept bounds without `nearContact` padding and neither endpoint
shows contact with that obstacle, the interval is reported with
`reason: 'sampling-resolution'`. A collision takes precedence in the
top-level status but does not remove unresolved intervals.

## Example and commands

The default export of `example/manufacturing/travel.sculpt.ts` slides a pin
from `-6` to `+6` past a rib that is clear at both endpoints and collides
halfway. It reports the status, intermediate pose, obstacle, minimum gap,
tolerance extremes, pose spacing, uncertainty and unresolved count as `info`
findings, uses warning mode for the intentional collision diagnostic, and
returns the rib with the pin shown at both clear endpoints. The
`example/manufacturing` directory also includes the mating-fits and
manufacturing-profile examples. Compile the demo geometry with:

```
node bin/tsculpt.cjs compile example/manufacturing/travel.sculpt.ts -o travel.stl
```
