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
  An unknown fit name throws; a missing calibration record falls back to
  the default and carries the diagnostic on the report. Sampling settings
  (`generation.grain`, `segments`, …) never change the nominal clearance.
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

## Reading the report

`report` carries the requested allowance and its source, both offsets,
nominal and sampled pin/bore diameters, the measured per-side clearance
`(sampledBore - sampledPin) / 2`, `deviationFromRequestedMm` (tessellation
kept separate from fit), axial play, seating and socket depths, and the
built rings. A polygon sampled from a circle deviates by fractions of a
micrometre at fine segment counts; coarse polygons (a hexagon's flats)
deviate more — the report says by how much instead of hiding it in the fit.

## Failure behavior

Nothing is returned on failure — the operation throws before either member
is built:

- a collapsing or self-intersecting offset names the member and the failed
  allowance (e.g. `female: offset collapses the profile … (allowance -3mm
  per side)`);
- a negative offset that eliminates a declared key (`features: [{ id,
  points }]`) names the key and the allowance;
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
