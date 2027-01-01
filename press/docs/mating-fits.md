---
title: mating-fits
translationPending: true
---

# Mating fits

Derive both members of a fitted interface from one nominal profile with a
signed per-side allowance, instead of resizing whole parts. Exported from
`tsculpt/manufacturing` alongside the printer/material catalogs and
calibrated fits; models that never import the entry point are unaffected.

## Build a pair

In a sculpt file, build the profile concretely from plain numbers (as the
coupon demos do) so the pair resolves synchronously; computed profiles
return a `Computed` result to resolve with `.compute()`.

```ts
import { ContourBase, v2 } from 'tsculpt'
import { matingPair } from 'tsculpt/manufacturing'

const points = Array.from({ length: 64 }, (_, i) => {
	const a = (2 * Math.PI * i) / 64
	return v2(5 * Math.cos(a), 5 * Math.sin(a))
})
const { male, socket, report } = matingPair(ContourBase.from(points), {
	clearance: 0.15, // mm per side; negative is interference
	length: 12,
})
// male: 10.00 mm pin (fixed). socket: block with a 10.30 mm bore.
```

- **Allowance resolution** follows the fitting precedence: explicit
  `clearance` first, then a calibrated `fit` (`press`/`snug`/`sliding`/
  `loose` from `calibrationRecords`), then `defaultClearance`, then zero.
  During a viewer/CLI evaluation, missing printer/material/orientation/
  feature-class/calibration fields default from the evaluation-scoped
  printing context; a relationship's explicit `fit` still takes precedence
  over the shared `Fit` default, and an explicit `clearance: 0` resolves to
  zero independently of calibration. An unknown fit name throws; a missing
  calibration record falls back to the default and carries the diagnostic on
  the report. Sampling settings (`generation.grain`, `segments`, …) never
  change the nominal clearance.
- **Distribution:** for signed allowance `g`, the socket offset is
  `femaleShare * g` and the male offset is `-(1 - femaleShare) * g`
  (`femaleShare` in `[0, 1]`, default 1 = male fixed at nominal). With
  `g = +0.2` and an even split, each side moves 0.1 mm in opposite
  directions; with `g = -0.05` and the default share, a 10 mm pin gets a
  9.90 mm bore (press fit).
- **Axial play** is independent of the radial allowance: `axialClearance`
  deepens the socket beyond the seating depth, so the seated pin still has
  end play. `seatingDepth` (default: full `length`) sets where the pin
  seats.
- **Tapered profiles** pass a second section as `profileTop`; the fit is
  measured at `seatingPlane` (`'base'` by default, or `'top'`).

Both rings are offset along adjacent edge normals in a common frame, so
corresponding vertices stay aligned and unaffected surfaces are preserved.
`matingSocketCutter(profile, options)` returns just the offset bore ring
and its prism cutter for subtracting from your own socket block.
`matingProfiles(profile, options)` resolves the same male, female and cutter
rings, report and shared `dimensions` modeling result without building solids,
for models that use the resolved profiles directly or size downstream features
from `dimensions.male`/`dimensions.female` extents and diameters. `matingPair`
returns the same `dimensions` result alongside its members.

## Reading the report

`report` carries the requested allowance and its source, both offsets,
nominal and sampled pin/bore diameters, the measured per-side clearance
`(sampledBore - sampledPin) / 2`, `deviationFromRequestedMm` (tessellation
kept separate from fit), axial play, seating and socket depths, and the
built rings. A polygon sampled from a circle deviates by fractions of a
micrometre at fine segment counts; coarse polygons (a hexagon's flats)
deviate more — the report says by how much instead of hiding it in the fit.

## Keyed features

Name features with object keys, as in `features: { key: { points } }`.
Generated arrays such as `[{ id, points }]` also work. Matching, measured gaps
and survival checks use the same geometry in both forms. Record values are
`{ points }` payloads without `id`: each own enumerable key supplies the id,
empty keys, non-object payloads and inline `id` fields (even equal to the
key) are rejected with collection and key context, an empty record behaves
like an empty array, and inherited properties never contribute. A collapsed
key names its record key in the diagnostic.

The type is `MatingFeaturesInput = readonly MatingFeature[] |
NamedCollection<MatingFeaturePayload>`; positional arrays still require
their `id`. When reading an un-narrowed `features` option field, narrow with
`Array.isArray(features)` before calling array methods.

```ts
import { ContourBase, v2 } from 'tsculpt'
import { matingPair } from 'tsculpt/manufacturing'

const bodyHalf = 3
const keyWidth = 1.2
const keyedProfile = ContourBase.from([
  v2(-bodyHalf, -bodyHalf),
  v2(bodyHalf, -bodyHalf),
  v2(bodyHalf, -keyWidth / 2),
  v2(bodyHalf + 1.4, -keyWidth / 2),
  v2(bodyHalf + 1.4, keyWidth / 2),
  v2(bodyHalf, keyWidth / 2),
  v2(bodyHalf, bodyHalf),
  v2(-bodyHalf, bodyHalf),
])
const { male, female } = matingPair(keyedProfile, {
  clearance: 0.2,
  femaleShare: 0.5,
  length: 8,
  features: {
    key: {
      points: [
        [3, -0.6],
        [4.4, -0.6],
        [4.4, 0.6],
        [3, 0.6],
      ],
    },
  },
})
```

## Failure behavior

Nothing is returned on failure — the operation throws before either member
is built:

- a collapsing or self-intersecting offset names the member and the failed
  allowance (e.g. `female: offset collapses the profile … (allowance -3mm
  per side)`);
- a negative offset that eliminates a declared key (identified array or keyed
  record) names the key and the allowance;
- unknown fits, out-of-range `femaleShare`, invalid lengths/walls, seating
  deeper than the pin, and multi-shape profiles are rejected up front;
- a profile shape with holes is rejected rather than silently dropping
  the hole, and a `profileTop` whose winding differs from the base profile
  is rejected instead of lofting an inconsistent solid.

Process compensation (`applyManufacturingCompensation`) stays separate and
is applied once afterwards; it never feeds back into the mating allowance.

## Try it

<<< @/demos/mating-fits.sculpt.ts

<Demo name="mating-fits" />

Runnable example: `example/manufacturing/clearance.sculpt.ts`, compiled
headlessly with:

```sh
tsculpt compile example/manufacturing/clearance.sculpt.ts -o clearance.stl
```

## See also

- [Manufacturing profiles](./manufacturing-profiles.md) — catalogs, calibration records and one-time compensation.
- [Contour offset](./contour-offset.md) — the signed 2D offset this builds on.
