---
title: print-joints
---

# Print joints

`printJoint(options)` from `tsculpt/manufacturing` generates matched male and
female members for assembly joints: round pins, keyed sockets, dovetails,
tongue-and-groove joints and cantilever snap fits. Both members come from one
keyed cross-section and one common insertion frame, so engagement, stop gap,
lead-in, root relief and snap features stay matched across edits.

<<< @/demos/joints.sculpt.ts

<Demo name="joints" />

## API

```ts
import { printJoint } from 'tsculpt/manufacturing'

const joint = printJoint({
  kind: 'dovetail',
  engagement: 12,
  stopAllowance: 0.4,
  leadIn: 0.8,
  rootRelief: 0.3,
  clearance: 0.12,
  frame: { origin: [20, 0, 0], z: [0, 0, 1] },
})
console.log(joint.report.measurements.stopGapMm, joint.report.accessible)
```

`kind` is `'pin'`, `'keyed'`, `'dovetail'`, `'tongue-and-groove'` or
`'snap'` (default `'pin'`). Every prism kind builds a default cross-section
from `width` and `height`; pass `profile` to supply an explicit keyed
cross-section (one simple ring without holes). Snap joints build their own
keyed arm profile and reject a custom `profile`.

- `frame` — common insertion frame in build coordinates, with insertion along
  its +Z axis from the -Z approach side. Default identity. Both members are
  placed with this frame. The male starts fully below the socket entry at
  local z=0, moves along +Z with its chamfered tip leading, and stops
  `stopAllowance` short of the far stop at `socketDepth`; the socket lead-in
  sits at the z=0 entry and the male root relief at the trailing z=0 root.
- `partFrame` — frame for reported measurements and witness points. Defaults
  to `frame`, so measured engagement, stop gap, socket depth and member bounds
  stay in the part frame when the assembly uses a rotated build frame.
- `engagement` — male length in millimetres. Default `10`.
- `stopAllowance` — fixed axial stop gap at the seated stop. The socket is
  `engagement + stopAllowance` deep, so lengthening a joint updates both
  members together and keeps this gap. Default `0.2`.
- `leadIn` — insertion tip and socket entry chamfer length. Default `0.5`.
- `rootRelief` — male root relief depth. Default `0.3`.
- `width`, `height` — default cross-section dimensions. Default `8` each.
- `clearance`, `fit`, `calibrationRecords`, `printerId`, `materialId`,
  `process`, `orientation`, `featureClass`, `defaultClearance`,
  `femaleShare`, `wall`, `features` — forward to `matingPair` for allowance
  resolution and clearance splitting.
- Snap parameters: `entryChamfer` (default `1`), `rootRadius` (default `1`),
  `armThickness` (default `2`), `armWidth` (default `6`) and `hookDepth`
  (default `1.2`). The chamfer and root arc are built into the arm profile,
  `rootRelief` cuts a relief notch on the back arm face just beyond the root
  fillet, and the socket slot height covers the larger of `rootRadius` and
  `hookDepth` so the male fits for every allowed value. The hook catch keeps
  the stop-limited socket depth. The male share of the resolved allowance
  contracts the arm's lateral mating surfaces and arm width, so positive
  clearance stays split by `femaleShare` as documented.
- Approach check: `obstacles` (fixed parts in build coordinates),
  `approachDistance` (default `2`), `samples`, `samplingBudget`,
  `nearContact`, `minPoseSpacing`, `maxRefinementDepth`, `contactTolerance`
  — forward to `checkAssemblyPath` for the insertion approach.
- `diagnostics` — `'auto'` (default), `'warn'` or `'silent'` for automatic
  findings.

Calibrated offsets move only the mating surfaces: outer socket walls stay on
the nominal profile plus `wall`, and allowance, lead-in and root relief never
move them. Calibration resolution is scoped to the call; later evaluations
never reuse earlier calibration records. During a viewer/CLI evaluation,
omitted printer/material/orientation/feature-class/calibration fields come
from the shared printing context while the joint's own `fit` intent still
takes precedence.

## Report

`result.report` carries:

- `measurements` — `engagementMm`, `stopGapMm`, `socketDepthMm`, `leadInMm`,
  `rootReliefMm`, optional `entryChamferMm` and `rootRadiusMm`, plus male and
  socket bounds in the part frame.
- `mating` — the underlying `matingPair` report with requested and measured
  clearance, offsets, allowance source and diagnostics.
- `accessibility` — `'accessible'`, `'inaccessible'` or `'unresolved'`, with
  `accessible` as a boolean shortcut.
- `obstructions` — each blocking obstacle id, pose `poseT`, signed
  `measuredGapMm`, tolerance extreme and part-frame/build-frame witness.
- `assembly` — the full `checkAssemblyPath` report when obstacles are supplied.
- `message` — a summary naming the kind, accessibility, dimensions and the
  first blocking obstruction.

## Failure behavior and diagnostics

Malformed options throw before geometry is returned: an unknown kind, a
non-finite or non-positive engagement/width/height/wall/arm dimension, a
negative stop allowance, lead-in or root relief, `leadIn + rootRelief`
reaching or exceeding `engagement`, a snap root/entry/hook budget that cannot
fit inside `engagement`, a custom snap profile, or a profile with holes or
multiple shapes. A collapsing offset or a socket wall too small for the bore
offset throws naming the profile, member and offset value. A valid joint does
not throw for interference: the approach check returns a report with the
blocking obstacle located and `accessibility: 'inaccessible'`.

During a managed evaluation, an inaccessible approach records an error
diagnostic (`joint-inaccessible`) from `print-joints` naming the obstruction,
pose and signed gap; an unresolved approach records a warning
(`joint-access-unresolved`) with interval and uncertainty details. Pass
`diagnostics: 'warn'` to downgrade intentional collisions to warnings, or
`'silent'` to suppress findings while keeping the returned report unchanged.

## Example and commands

The default export of `example/manufacturing/joints.sculpt.ts` compares a pin,
keyed pair, dovetail, tongue-and-groove joint and snap fit side by side. Each
pair shares one insertion frame; the dovetail carries a surrounding bracket in
its approach path so the demo reports the obstruction as an inaccessible
joint and records a warning in the viewer diagnostics. The
`example/manufacturing` directory also includes the mating-fits,
manufacturing-profile and assembly-check examples. Compile the demo geometry
with:

```sh
node bin/tsculpt.cjs compile example/manufacturing/joints.sculpt.ts -o joints.stl
```
