---
title: captive-mechanisms
---

# Captive mechanisms

`captiveMechanism(options)` from `tsculpt/manufacturing` builds
print-in-place hinges, sliders and headed captive pins as separate closed
bodies. Each mechanism keeps a moving body distinct from its fixed parts,
sweeps the clearance envelope across the requested travel interval, evaluates
build-plane first-layer fusion, and checks sacrificial support removal
corridors against the mechanism. Measurements stay in the part frame under a
rotated build frame, compensation applies once in build coordinates, and
calibration resolves per call.

<<< @/demos/print-in-place.sculpt.ts

<Demo name="print-in-place" />

## API

```ts
import { captiveMechanism } from 'tsculpt/manufacturing'

const hinge = captiveMechanism({
  kind: 'hinge',
  clearance: 0.2,
  leafGap: 0.4,
  fromAngle: 0,
  toAngle: Math.PI / 2,
})
console.log(hinge.report.measurements.pinCaptive, hinge.report.travel.status)
```

`kind` is `'hinge'` (default), `'slider'` or `'captive'`. Each body has a
stable id and role. A hinge returns fixed `pin` and `leaf-a` plus moving
`leaf-b`; a slider returns fixed `rail` and moving `carriage`; a captive joint
returns fixed `collar` and moving `pin`. Override names with `bodyIds`.

- `frame` — mechanism frame in build coordinates. A hinge or captive joint
  rotates about its local +Z axis through the frame origin; a slider travels
  along local +X. Default identity.
- `partFrame` — frame for reported measurements and bounds. Defaults to
  `frame`.
- `clearance`, `fit`, `calibrationRecords`, `printerId`, `materialId`,
  `process`, `orientation`, `featureClass`, `defaultClearance` — resolve a
  per-side clearance with the usual precedence. Default per-side clearance is
  `0.2` mm. The same clearance sizes the pin bore or carriage channel.
- `segments` — circular sampling resolution. Default `32`.
- Hinge and captive dimensions: `pinRadius` (`2`), `pinLength` (`12` for a
  hinge, derived for a captive collar), `headRadius`
  (`pinRadius + max(1, clearance)`), `headThickness` (`1.5`), `knuckleWall`
  (`2`), `leafLength` (`14`), `leafThickness` (`2.4`), `leafGap` (`0.4`) and
  `collarHeight` (`6`). The retaining heads sit outside the leaf stack or
  collar so the pin stays captive.
- Slider dimensions: `railLength` (derived from carriage length, travel and
  margins), `carriageLength` (`12`), `carriageWidth` (`6`), `railHeight`
  (`8`), `floorThickness` (`2`), `railWall` (`2`), `lipThickness` (`1.5`),
  `lipWidth` (`1.5`) and `travel` (`10`). Retention lips overhang the
  carriage more than the clearance, keeping it in the C-channel.
- `fromAngle`, `toAngle` — rotation interval in radians for hinges and captive
  pins. Defaults `0` and `π/2` (90 degrees).
- `samples` (default `8`) — coarse subdivisions for the full path collision
  check. `gapSamples` (default `9`) — uniform poses in `report.gapSweep`,
  including both endpoints. `samplingBudget`, `nearContact`,
  `minPoseSpacing`, `maxRefinementDepth` and `contactTolerance` forward to
  `checkAssemblyPath`.
- `obstacles` — external fixed parts in build coordinates for the travel
  sweep.
- `buildPlaneZ` (`0`), `layerHeight` (`0.2`), `firstLayerHeight` (the
  compensation band or `layerHeight`) and `firstLayerExpansion` (`0`) control
  the build-plane evaluation. `compensation` accepts `ManufacturingCompensation`
  plus `firstLayerExpansionMm`; all bodies are compensated once in build
  coordinates before checks and output.
- `supports` — sacrificial support meshes in build coordinates, each with an
  optional `id` and `removal: { direction, distance }`. The default direction
  is build +Z (`removalDirection`) and default distance is `20` mm
  (`removalDistance`). Every removal corridor is checked against all mechanism
  bodies and external obstacles.
- `diagnostics` — `'auto'` (default), `'warn'` or `'silent'` for automatic
  findings.

All clearance, calibration, compensation and sampling state is scoped to the
call; later evaluations never reuse earlier calibration records.

## Report

`result` returns `bodies` (with `id`, `role`, `part` and `mesh`), plus
`moving`, `fixed` and convenient `pin`, `leaves`, `rail`, `carriage` and
`collar` aliases where the kind has them. `result.report` carries:

- `id`, `kind`, `ok`, `partFrame`, `movingBodyId`, `fixedBodyIds` and `bodies`
  with part-frame bounds, volume and mesh validity.
- `allowance` — applied per-side clearance, source and optional calibration
  diagnostic or key.
- `measurements` — clearance, kind-specific dimensions, `pinCaptive`,
  `leafSeparationMm` and `leavesSeparate` where applicable, travel limits and
  per-body part-frame bounds.
- `travel` — rotation or translation limits with `status`, `ok`,
  `minimumGapMm`, `minimumGapSample` and the underlying `assembly` path check.
- `gapSweep` — uniform clearance samples across the full travel interval with
  `t`, angle or travel parameter, `minimumGapMm`, obstacle id and status. A
  hinge reports angles from `fromAngle` through `toAngle`, so the arc is
  covered end to end; a slider reports travel from `0` through the limit.
- `firstLayer` — build plane, layer height, band, expansion, nominal and
  effective gaps, all band layers with moving/fixed presence, fused layers,
  `fused` and a summary message.
- `supports` — per-support `trapped`, `status`, part-frame `location`,
  `removalPath` translation and blocking `obstructions`; `trappedSupports`
  lists the trapped ids.
- `message` — a summary naming travel status, minimum gap, first-layer status,
  pin/leaf checks and support statuses.

## Failure behavior and diagnostics

Malformed options throw before geometry is built: an unknown kind, empty or
non-finite dimensions, clearance that collapses a pin bore or carriage channel,
knuckle wall not exceeding clearance, a pin length or leaf gap that leaves no
leaf height, a rail shorter than the carriage plus travel, lips without an
entry slot, duplicate body, obstacle or support ids, a non-positive support
removal distance or a zero removal direction. A valid mechanism does not throw
for interference: travel, first layer and support findings stay in the report.
A pin whose retaining heads do not exceed the bore radius returns a valid mesh
with `pinCaptive: false` and the `pin-not-captive` diagnostic; a zero leaf gap
returns `leavesSeparate: false` and the `leaves-not-separate` diagnostic.

During a managed evaluation, failures record diagnostics from
`captive-mechanisms`: `captive-path-collision` for a travel collision with its
obstacle, pose and gap; `captive-path-unresolved` for unresolved clearance
samples; `pin-not-captive` or `leaves-not-separate` when a pin or leaf check
fails; `first-layer-fusion` naming the affected build layers and effective
gap; `support-removal-blocked` naming the support id, part-frame location,
removal path and blocking obstacle; and `support-removal-unresolved` for an
unresolved removal corridor. Pass `diagnostics: 'warn'` to downgrade errors to
warnings, or `'silent'` to suppress findings while keeping the report intact.

## Example and commands

The default export of `example/manufacturing/print-in-place.sculpt.ts` builds
a hinge swept through 90 degrees, a captive pin in a collar, and a slider with
fixed under-lip sacrificial support and first-layer expansion. The slider
reports fused first-layer indices and the trapped support location, removal
path and blocking rail, and warning mode records both findings for the viewer
diagnostics while the union still builds. Compile the demo geometry with:

```sh
node bin/tsculpt.cjs compile example/manufacturing/print-in-place.sculpt.ts -o print-in-place.stl
```
