---
title: fastener-seats
---

# Fastener seats

`fastenerSeat(options)` from `tsculpt/manufacturing` builds screw bosses,
pilot holes, heat-set insert seats, nut traps and captive fastener pockets
from editable axial hardware dimensions. Each seat reports its measured
remaining wall and floor thickness, checks the driver or lateral entry tool
path against neighboring parts, and keeps measurements in the part frame even
when the assembly is placed in a rotated build frame.

<<< @/demos/fasteners.sculpt.ts

<Demo name="fasteners" />

## API

```ts
import { fastenerSeat } from 'tsculpt/manufacturing'

const boss = fastenerSeat({
  kind: 'screw-boss',
  height: 14,
  insertDiameter: 4.8,
  insertDepth: 6,
  pilotDiameter: 3,
  pilotDepth: 4,
  clearance: 0.1,
  frame: { origin: [0, 0, 0], z: [0, 0, 1] },
})
console.log(boss.report.measurements.floorThicknessMm, boss.report.wall.ok)
```

`kind` is `'screw-boss'`, `'pilot'`, `'nut-trap'`, `'captive-pocket'` or
`'heat-set-insert'` (default `'screw-boss'`). The local frame origin sits at
the entry face centre and local +Z points inward along the insertion
direction. Circular kinds (`screw-boss`, `pilot`, `heat-set-insert`) are
built as a cylindrical boss and cut through the dimensioned hole API; the
pilot and optional insert seat step down from the entry face. Rectangular
kinds (`nut-trap`, `captive-pocket`) are built directly as a block with a
pocket open at the entry face and an optional lateral entry slot.

- `frame` — insertion frame in build coordinates. Default identity. Both
  the feature and the tool path use this frame.
- `partFrame` — frame for reported measurements and bounds. Defaults to
  `frame`.
- `height` — overall axial height from the entry face. Default `12`.
- `outerDiameter` — circular boss outer diameter. Default `12`.
- `width`, `depth` — rectangular block extents along local X and Y. Default
  `20` each.
- `segments` — circular sampling resolution. Default `32`.
- `pilotDiameter` — nominal pilot bore diameter. Default `3`.
- `pilotDepth` — axial pilot depth below the seat. Default `4` for boss and
  insert kinds and `8` for a plain pilot.
- `pilotThrough` — cut the pilot through the far face instead of leaving a
  blind floor. Default `false`.
- `insertDiameter` — nominal insert seat diameter. Default `4.2` for a
  screw boss and `5` for a heat-set insert.
- `insertDepth` — axial seat depth. Default `5` for a screw boss, `6` for a
  heat-set insert and `0` for a pilot. Setting `0` on a screw boss builds
  the pilot alone.
- `nutWidth`, `nutLength`, `nutThickness` — editable nut envelope
  dimensions for nut traps and captive pockets. Defaults `5.5`, `5.5` and
  `3`.
- `pocketClearance` — per-side clearance added to the nut envelope. Default
  `0.2`.
- `pocketWidth`, `pocketLength`, `pocketDepth` — explicit pocket overrides
  (defaults derive from the nut dimensions and clearance).
- `slot` — lateral entry slot. `false` disables it, leaving the pocket open
  only on the entry face and checking axial access along +Z; `{ width, side }`
  overrides the slot width or entry side (`'+x'`, `'-x'`, `'+y'`, `'-y'`).
  Default enabled on the `'+x'` side with the slot width equal to the pocket
  dimension perpendicular to the entry side (pocket length on `±x`, pocket
  width on `±y`). `slotWidth` and `entrySide` are accepted as top-level
  shortcuts. `slotWidth` must not exceed that perpendicular pocket dimension.
- `minWall` — minimum acceptable remaining wall in millimetres. Default
  `1.2`.
- `clearance`, `fit`, `calibrationRecords`, `printerId`, `materialId`,
  `process`, `orientation`, `featureClass`, `defaultClearance` — resolve a
  signed per-side allowance for the hardware diameters and pocket
  clearance, using the same precedence as other manufacturing operations.
- Tool path: `toolDiameter` (axial circular driver width; defaults to the
  widest recess diameter plus 2 mm), `toolLength` (approach length; default
  `20`), `toolWidth` and `toolHeight` (lateral entry width through the slot
  and height along the insertion axis, defaulting to the slot width and
  pocket depth; for `slot: false` the axial opening width and depth,
  defaulting to the pocket width and length), and `approachDistance`
  (default `2`).
- `obstacles` — fixed neighboring parts in build coordinates. The driver or
  lateral entry tool is checked along its approach with
  `checkAssemblyPath`; `samples`, `samplingBudget`, `nearContact`,
  `minPoseSpacing`, `maxRefinementDepth` and `contactTolerance` forward to
  that check.
- `diagnostics` — `'auto'` (default), `'warn'` or `'silent'` for automatic
  findings.

All clearance, calibration and sampling state is scoped to the call; later
evaluations never reuse earlier calibration records. Omitted allowance
context fields default from the evaluation-scoped shared printing context,
whereas explicit allowance overrides (including zero) win independently.

## Report

`result.report` carries:

- `id`, `kind` and `partFrame` — the seat identity and measurement frame.
- `measurements` — `heightMm`, `seatDiameterMm` (widest recess),
  `seatDepthMm`, `pilotDiameterMm`, `pilotDepthMm`, `totalDepthMm`,
  `floorThicknessMm`, plus `outerDiameterMm` or `pocketWidthMm`,
  `pocketLengthMm`, `pocketDepthMm`, `slotWidthMm` and `entrySide` where
  applicable, and part-frame `bounds`.
- `wall` — `minimumWallMm`, `requiredMinWallMm`, `ok`, `floorThicknessMm`,
  optional `radialWallMm`, per-side `sides` for rectangular pockets
  (`open` marks the slot side), and `samples`.
- `allowance` — requested and applied per-side clearance, source and
  optional calibration diagnostic.
- `toolPath` — path `kind` (`'axial'` or `'lateral'`), motion `direction`,
  `from`/`to` translations and tool envelope dimensions.
- `accessibility` — `'clear'`, `'blocked'` or `'unresolved'`, with
  `accessible` as a boolean shortcut.
- `obstructions` — each blocking obstacle id, seat id, pose `poseT`, signed
  `measuredGapMm`, tolerance extreme and witness.
- `assembly` — the full `checkAssemblyPath` report when obstacles are
  supplied.
- `message` — a summary naming the seat, tool path, dimensions and first
  blocking obstruction.

## Failure behavior and diagnostics

Malformed options throw before geometry is returned: an unknown kind, a
non-finite or non-positive dimension, a pilot that does not fit inside the
outer diameter or block, an insert diameter no larger than the pilot, a seat
or pocket deeper than the part height, an invalid entry side, a slot wider
than the pocket dimension perpendicular to its entry side, or a clearance
that eliminates a bore. A valid seat does not throw for interference: the
tool path check returns a report with the blocking obstacle located, the
blocked seat identified and `accessibility: 'blocked'`.

During a managed evaluation, a blocked tool path records an error diagnostic
(`fastener-tool-blocked`) from `fastener-seats` naming the blocked seat,
obstacle, path kind, pose and signed gap; an unresolved path records a
warning (`fastener-tool-unresolved`) with interval and uncertainty details; a
remaining wall below `minWall` records a warning (`fastener-wall-thin`) with
the measured wall and floor. Pass `diagnostics: 'warn'` to downgrade the
blocked path to a warning, or `'silent'` to suppress findings while keeping
the returned report unchanged.

## Example and commands

The default export of `example/manufacturing/fasteners.sculpt.ts` compares a
screw boss with pilot and insert seat, a through pilot, a heat-set insert, a
captive nut trap with a lateral entry slot and a captive pocket. The screw
boss carries a neighboring wall above its entry face so the demo reports the
blocked driver path and records a warning in the viewer diagnostics, and each
feature reports its measured floor thickness and remaining wall. Compile the
demo geometry with:

```sh
node bin/tsculpt.cjs compile example/manufacturing/fasteners.sculpt.ts -o fasteners.stl
```
