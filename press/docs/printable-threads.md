---
title: printable-threads
---

# Printable threads

`printThread(options)` from `tsculpt/manufacturing` generates a matched
external (male) threaded shaft and internal (female) threaded sleeve from one
pitch, trapezoidal thread profile, handedness, start count, engagement length,
lead-in and flank clearance. Both members sample the same helical phase grid
at matching angles, so the lead is `pitch * starts`, starts are evenly phased
around one lead, and a right-handed helix advances in the opposite angular
direction from a left-handed one.

<<< @/demos/threads.sculpt.ts

<Demo name="threads" />

## API

```ts
import { printThread } from 'tsculpt/manufacturing'

const pair = printThread({
  pitch: 1.5,
  starts: 2,
  engagement: 8,
  leadIn: 0.6,
  flankClearance: 0.15,
  handedness: 'right',
  frame: { origin: [0, 0, 0], z: [0, 0, 1] },
})
console.log(pair.report.measurements.leadMm, pair.report.measurements.measuredFlankGapMm)
```

`printThread` returns `{ male, female, socket, report }`; `socket` is an alias
of `female`. `threadPair` is an alias of `printThread`.

- `pitch` — axial distance between adjacent ridges in millimetres. Default
  `1.5`.
- `profile` — nominal trapezoidal thread profile:
  - `majorDiameter` — external crest / internal root diameter. Default `10`.
  - `minorDiameter` — external root / internal crest diameter. Default
    `majorDiameter - 1.2 * pitch`.
  - `crestWidth` — axial width of the flat crest at the major diameter.
    Default `pitch / 8`.
  - `rootWidth` — axial width of the flat root at the minor diameter. Default
    derived as `pitch - crestWidth - 2 * flankRun`; when supplied it must
    match the other dimensions.
  - `flankAngleDegrees` — flank angle from the radial plane. Default `30`
    (60° included thread angle).
- `handedness` — `'right'` (default) or `'left'`. Right-handed crests advance
  counter-clockwise with +Z; left-handed crests advance clockwise. The report
  exposes the sign through `handednessSign` (`+1` / `-1`).
- `starts` — positive integer number of evenly phased thread starts. Default
  `1`. The lead is `pitch * starts`, so one complete turn advances by
  `leadMm` (for two starts of 1.5 mm pitch, one turn advances 3 mm).
- `engagement` — total threaded length along +Z in millimetres. Default `10`.
- `leadIn` — entry fade length in millimetres. Default `0.5`. Over the
  lead-in the male thread fades to its core and the female bore fades to the
  root radius; past the lead-in the full profile and flank clearance are
  retained. Must be smaller than `engagement`.
- `flankClearance` — requested total normal gap between matching flanks in
  millimetres. Default `0.15`. Each member is offset along its flank normals
  by half the gap (male boundary inward, female bore boundary outward), so the
  measured normal flank gap matches the request. Positive clearance trims the
  male and female crests and widens the roots.
- `wall` — radial wall outside the female root radius in millimetres. Default
  `3`.
- `frame` — placement frame in build coordinates. The entry face is at local
  z=0 and the thread runs along +Z. Default identity. Both members share the
  frame.
- `partFrame` — frame for reported measurements and bounds. Defaults to
  `frame`, so measurements stay in the part frame under a rotated build
  frame.
- `fit`, `calibrationRecords`, `printerId`, `materialId`, `process`,
  `orientation`, `featureClass`, `defaultClearance` — forward to
  `resolveMatingAllowance` for per-call allowance resolution when
  `flankClearance` is omitted. The resolved per-side allowance becomes a total
  flank gap of `2 * perSideMm`; `featureClass` defaults to `'thread'`.
  Explicit `flankClearance` wins. Calibration is scoped to the current
  evaluation and never reused later. Omitted printer/material/orientation/
  calibration fields default from the shared printing context; `featureClass`
  defaults to `'thread'` (or an explicit option) rather than the shared
  Feature class control. The thread's `fit` intent overrides the shared
  default, and when an active shared context supplies a fit, `printThread`/
  `threadPair` resolve it even without local fit/calibration options.
- `segments` — angular samples around the circumference. Default
  `max(32, 12 * starts)`.
- `pitchSegments` — axial slices per pitch. Default `6`.
- `diagnostics` — `'auto'` (default), `'warn'` or `'silent'` for automatic
  findings.

## Report

`result.report` carries:

- `handedness`, `handednessSign` — resolved handedness and its sign.
- `partFrame` — resolved part frame axes and handedness.
- `measurements` — `pitchMm`, `starts`, `leadMm`, `turnAdvanceMm` (same as
  `leadMm`), `handedness`, `handednessSign`, `engagementMm`, `leadInMm`,
  `flankClearanceMm`, `measuredFlankGapMm` (sampled on a full-thread section
  past the lead-in at matching angles), `majorDiameterMm`,
  `minorDiameterMm`, `threadDepthMm`, `crestWidthMm`, `rootWidthMm`,
  `flankAngleDegrees`, effective `maleCrestWidthMm` / `femaleCrestWidthMm`,
  `outerDiameterMm` and part-frame `bounds` for both members.
- `allowance` — requested total flank gap, per-side share, applied per-side
  offset, source (`explicit`, `calibration`, `default` or `none`) and any
  calibration diagnostic.
- `message` — a summary naming handedness, starts, pitch, lead, measured flank
  gap, engagement, lead-in and profile diameters.

## Failure behavior and diagnostics

Malformed options throw before geometry is returned: a non-finite or
non-positive pitch, engagement, wall or dimension, a non-integer or
non-positive start count, an unknown handedness, a lead-in reaching or
exceeding engagement, a non-positive or inconsistent profile, or a profile
whose crest, root and flank runs do not fit the pitch.

When the chosen flank clearance erases a crest (male crest width or female
crest width reaches zero) or collapses a root/flank pair, the operation
throws an error naming the conflicting profile dimensions: pitch,
majorDiameter, minorDiameter, crestWidth, rootWidth, flankAngleDegrees,
flankClearance and the resulting crest/root widths. No pair is returned.

When a calibrated fit is requested but no matching record exists, the report
includes the missing-calibration diagnostic and `thread-calibration-missing`
warning is recorded in viewer diagnostics (downgraded in `'warn'` mode and
suppressed in `'silent'` mode).

## Example and commands

The default export of `example/manufacturing/threads.sculpt.ts` compares a
right-handed multi-start pair and a left-handed pair with an entry lead-in
side by side. Its controls vary pitch, starts, lead-in, flank clearance and
engagement, and each pair logs its lead, measured flank gap past the lead-in
and engagement to **Status**. The `example/manufacturing` directory also
includes the mating-fits, manufacturing-profile, assembly-check, joint and
fastener examples. Compile the demo geometry with:

```sh
node bin/tsculpt.cjs compile example/manufacturing/threads.sculpt.ts -o threads.stl
```
