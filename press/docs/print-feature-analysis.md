---
title: print-feature-analysis
---

# Print feature analysis

`analyzePrintFeatures(mesh, options?)` from `tsculpt/manufacturing` measures
thin walls, weak pin sections, narrow slots and undersized embossed or engraved
details in build coordinates, compares each measurement to a selected process
profile's per-feature minima, and reports the measured value, part-frame
location, bounds, deficit and sampling uncertainty. Mesh validity is reported
separately, so a thin wall is still highlighted on an open or non-watertight
mesh.

<<< @/demos/print-feature-gauge.sculpt.ts

<Demo name="print-feature-gauge" />

## API

```ts
import { analyzePrintFeatures } from 'tsculpt/manufacturing'

const report = analyzePrintFeatures(part, {
  profile: {
    minWallMm: 1,
    minPinMm: 1,
    minSlotMm: 0.5,
    minEmbossMm: 0.5,
    minEngraveMm: 0.5,
  },
  resolutionMm: 0.1,
  partFrame: frame, // optional part→build transform
})
for (const finding of report.findings) {
  console.log(finding.kind, finding.measuredMm, finding.deficitMm, finding.location)
}
```

`analyzePrintFeatures` also accepts a single options object with `mesh` (and is
aliased as `analyzePrintFeature` and `printFeatureAnalysis`). The default
export of the demo gauge sweeps wall, pin, slot and lettering sizes across the
profile minima and can make the narrow slot unresolved by raising the sample
resolution.

## Host-managed reporting

A sculpt can explicitly opt a model control into host analysis with
`export const printFeatureAnalysis = { processProfile: 'Process profile' }`.
The selected value is resolved from that declared control in the chosen
export; an unrelated model parameter that happens to be named `Process profile`
does not trigger preset lookup. The CLI waits for the report, while the viewer
delivers geometry first and attaches the report to the matching render from its
deferred analysis worker.

### Options

- `profile` (or `processProfile`) — a preset id (`'fdm'`, `'fdm-fine'`,
  `'sla'`) or an object with per-feature minima: `minWallMm`, `minPinMm`
  (aliases `minPinSectionMm`, `minPinDiameterMm`), `minSlotMm` (alias
  `minSlotWidthMm`), `minEmbossMm` (aliases `minEmbossedMm`,
  `minEmbossedDetailMm`, `minRaisedMm`), `minEngraveMm` (aliases
  `minEngravedMm`, `minEngravedDetailMm`, `minRecessedMm`) and `minDetailMm`
  as a fallback for both mark kinds. Thresholds may also be passed directly on
  the options object, and override the selected profile. Under an active
  viewer/CLI printing context, omitted wall and slot/detail minima default to
  the shared validation guidance (`Minimum wall`/material guidance and
  `Minimum feature size`) before the built-in defaults apply. Defaults are wall
  and pin `0.8` mm, slot `0.4` mm and embossed/engraved details `0.4` mm.
- `partFrame` (or `frame`) — frame mapping part coordinates into the build
  coordinates of `mesh`. Measurements and bounds are reported in the part
  frame, with `locationBuildFrame` alongside. Default identity.
- `resolutionMm` (aliases `resolution`, `samplingResolutionMm`) — measurement
  and sampling resolution in mm. Default `0.1`. Slots at or below this width
  are returned as unresolved with `requiredRefinementMm` instead of being
  dropped or accepted.
- `sliceSpacingMm` — cross-section spacing along each mesh component's
  principal slicing axes for pin section sampling. Default
  `max(0.25, resolutionMm)`, capped by `maxSlices` (default `48` per axis).
- `maxDetailHeightMm` / `minDetailHeightMm` — parallel-plane separation range
  treated as an embossed/engraved detail height. Default maximum
  `max(2, 4 × emboss/engrave minima)`.
- `diagnostics` — `'auto'` (default), `'warn'` or `'silent'` for automatic
  findings.

## Measurement model

Walls and pins use opposing surface distances sampled at mesh face centroids in
build coordinates; a face-to-face pair with opposing normals measures material
thickness. Pin sections are also measured from closed loops cut by sampled
cross sections perpendicular to each mesh component's principal axes, derived
from surface-area covariance in build coordinates, so pin widths, counts and
bounds stay measurable and invariant when the assembly is tested in a rotated
build frame. Narrow slots come from outward opposing
surface pairs across a void, grouped by the pair of facing planes. Raised and
recessed marks come from parallel coplanar face patches separated along their
common normal; the smaller contained patch is the detail and the sign of the
separation says embossed or engraved.

Every measurement carries its applicable profile minimum, measured value,
positive deficit when below the minimum, part-frame `location` and `bounds`,
and `uncertaintyMm` from the sampling resolution. Measurements at or below
`resolutionMm` for a slot are marked `status: 'unresolved'` with a
`requiredRefinementMm` and warning diagnostics.

## Report

`analyzePrintFeatures` returns:

- `ok`, `status` (`'ok'`, `'below-minimum'` or `'unresolved'`), `profileName`,
  normalized `profile`, `partFrame`, `resolutionMm`, `sliceSpacingMm` and
  `message`.
- `measurements` — every detected feature measurement, including passing ones.
  Each entry has `id`, `kind` (`'wall'`, `'pin'`, `'slot'`, `'embossed'` or
  `'engraved'`), `status`, `measuredMm` (alias `measuredValueMm`),
  `thresholdMm` (alias `limitMm`), `deficitMm`, part-frame `location` and
  `bounds`, `locationBuildFrame`, `uncertaintyMm` (alias
  `samplingUncertaintyMm`), `sampleCount`, optional `requiredRefinementMm` and
  `message`.
- `findings` — below-minimum and unresolved measurements; `highlights` is an
  alias. `violations` holds below-minimum findings and `unresolved` holds
  unresolved measurements.
- `counts` — detected measurement counts per feature kind.
- `mesh` — mesh validity (`printability`, `isWatertight`, `isManifold`,
  `isConsistentOrientation`, `volumeMm3`), independent of feature findings.

Each evaluation resolves its own profile, resolution and frame; no state or
calibration leaks into later calls.

## Failure behavior and diagnostics

Malformed options throw before analysis: an unknown profile id, a non-finite
or negative threshold, a non-positive or non-finite resolution, slice spacing
or `maxSlices`, an invalid frame, or a mesh without `faces` and `vectors`.
Invalid mesh topology does not throw: analysis proceeds best-effort and reports
mesh validity separately.

During a managed evaluation, below-minimum features record an error diagnostic
(`print-feature-below-minimum`) from `print-feature-analysis` naming the kind,
measured value, threshold, deficit and part-frame location; unresolved slots
record a warning (`print-feature-unresolved`) with the required refinement.
Pass `diagnostics: 'warn'` to downgrade below-minimum findings to warnings, or
`'silent'` to suppress diagnostics while keeping the returned report unchanged.

## Example and commands

The default export of `example/manufacturing/feature-gauge.sculpt.ts` builds a
gauge with a thin wall, weak pin, narrow slot, raised detail and engraved
pocket, measures it against one process profile, locates undersized features
and can report the slot as unresolved when the sample resolution is too coarse.
Compile it with:

```sh
node bin/tsculpt.cjs compile example/manufacturing/feature-gauge.sculpt.ts -o feature-gauge.stl
```
