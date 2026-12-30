---
title: manufacturing-profiles
translationPending: true
---

# Manufacturing profiles

Optional printer and material catalogs for printable parts, published from
`tsculpt/manufacturing` through the same library-descriptor contract as any
other library bucket. Models that never import the entry point see no
manufacturing controls.

## Catalogs

```ts
import { getMaterial, getPrinter, materialMassGrams } from 'tsculpt/manufacturing'

const pla = getMaterial('pla') // stable id; density 1.24 g/cm3
materialMassGrams(1000, pla) // 1.24 (1000 mm3 = 1 cm3)
```

- **Printers** (`getPrinter(id)`, `PRINTER_CATALOG`): `generic-fdm-220`,
  `bambu-a1`, `prusa-mk4`. Each carries model, nozzle diameter (mm), layer
  height (mm) and build volume (`[x, y, z]` in mm), plus its process.
- **Materials** (`getMaterial(id)`, `MATERIAL_CATALOG`): `pla`, `petg`,
  `abs`, `asa`. Each carries density (g/cm3), XY/Z shrinkage fractions and
  minimum/recommended wall guidance (mm).

Catalog entries are frozen. `editablePrinterCopy` / `editableMaterialCopy`
return user copies you can adjust (a different nozzle, your measured
density) without mutating the catalog. Unknown ids throw naming the
available catalog ids.

## Controls in the profile editor

Export a descriptor from your sculpt file and its controls appear in the
existing parameter editor under the `tsculpt/manufacturing` bucket, grouped
as **Printer / Material / Fit / Compensation / Validation**, with explicit
units (mm, g/cm3, deg):

```ts
import { manufacturingParameters } from 'tsculpt/manufacturing'

export const libraryParameters = manufacturingParameters()
```

Export only the concerns you use — `printerParameters()`,
`materialParameters()`, `fitParameters()`, `compensationParameters()`,
`validationParameters()` — and only those controls are published. A model
that uses only `materialMassGrams` exports `materialParameters()` and gets
the material selection with its density, without unrelated fit controls.
Reachability still applies: controls for a package no export reaches stay
hidden. Values persist in parameter files under
`libraries: { "tsculpt/manufacturing": { … } }` and resolve back with
`manufacturingSelectionFromValues(values)` (bare or namespaced labels).

Defaults: printer `generic-fdm-220` (0.4 mm nozzle, 0.2 mm layer, 220x220x250
mm), material `pla` (1.24 g/cm3), fit `sliding`, orientation `vertical`,
compensation disabled with the material's shrinkage fractions shown,
validation 0.8 mm minimum wall / 0.4 mm minimum feature / 45 deg overhang.
`Printer model` is a usable alias for the same stable catalog id (changing it
resolves the matching printer when the id is still at its default; an
explicit non-default `Printer` id wins). Validation limits are ordinary
controls: change them in the editor or a parameter file and that value wins
over the profile guidance.

## Calibration coupons and fits

```ts
import {
	calibrationRecordFromCoupon,
	generateLabeledCoupons,
	resolveInputAllowance,
} from 'tsculpt/manufacturing'

const { pairs } = generateLabeledCoupons({
	candidateGapsMm: [0.1, 0.2, 0.3],
	orientation: 'vertical',
	featureClass: 'bore',
})
const record = calibrationRecordFromCoupon(pairs[2], {
	printerId: 'bambu-a1',
	materialId: 'pla',
	process: 'fdm',
	orientation: 'vertical',
	featureClass: 'bore',
	fit: 'sliding',
}, /* measuredGapMm */ 0.36)
```

Each pair is a pin and a four-bar socket frame whose square bore is
`pin + gap` (plus twice any hole correction), generated in the target
orientation (`vertical` = bore axis Z, `horizontal` = bore axis X) and
labelled `gap-0.30mm-vertical-bore`. Print the pairs, find the gap that
gives the feel you want, and save it: `calibrationRecordFromCoupon`
creates a version-1 record keyed by printer, material, process,
orientation, feature class and fit, keeping `nominalGapMm` separate from
`userMeasurements` (the suggested correction is `(measured - nominal) / 2`
per side; nominal values are never overwritten by a measurement).

Resolving a fit is exact-key only. `resolveCalibration` reports a missing
record with the full requested context instead of reusing, say, a
horizontal-bore correction for a vertical bore; records for other contexts
are listed in the diagnostic as unmatched, never applied.
`resolveInputAllowance` follows the mating precedence — explicit per-side
allowance first, then the calibrated fit, then a bucket default, then
zero — and an unknown fit name is an error. Allowance resolution is
independent of process compensation: changing shrinkage never changes the
mechanical gap a mating pair is built with.

## Compensation

```ts
import { applyManufacturingCompensation, compensateMesh, manufacturingReportText } from 'tsculpt/manufacturing'

const { mesh, report } = applyManufacturingCompensation(resolved, {
	xyShrinkage: 0.005,
	zShrinkage: 0.002,
	firstLayerReliefMm: 0.1,
})
console.log(manufacturingReportText(report))
```

- Opt-in only: every correction defaults to off/zero.
- Applied once, in build coordinates, after placement: XY shrinkage scales
  about the XY centre, Z about the bed plane, and first‑layer relief pulls
  only vertices in the first‑layer band toward the centre. Re-applying the
  same profile to an already-compensated mesh (preview mesh reused at
  export) returns it unchanged with `alreadyApplied: true` and the
  originating report — original nominal dimensions and warnings included —
  rather than double-scaling; a different profile on the same input (or on
  a compensated output) is derived from the nominal mesh, never substituted
  with the earlier profile's result. Each fresh sculpt evaluation applies
  its profile once.
- The report retains nominal and compensated sizes and lists every
  correction. `compensateMesh` is the computed-mesh form for sculpt files;
  the compensation group's **Effective XY/Z shrinkage** entries show the
  effective values read-only in the profile editor.
- Hole correction (mm per side) counts as applied compensation, but it is a
  feature-level correction: it is recorded in the report and applied when
  sizing holes at construction — `correctedHoleSizeMm(nominalMm, compensation)`,
  `boreFrameMesh({ nominalBoreMm, compensation })`, or coupon generation
  (`compensation` / `holeCorrectionPerSideMm`, reflected in each pair's
  `clearancePerSideMm`). It is not smeared over solid regions of a bare
  mesh, whose dimensions stay nominal under a hole-only profile. Input
  allowance resolution stays independent of process compensation.
- If you also declare slicer compensation (`slicerDeclared`), overlapping
  axes are flagged as `duplicate-slicer-compensation`. Only your supplied
  declaration is compared — tsculpt never infers your slicer's settings.
  During a managed evaluation each report's warning is recorded once as a
  manufacturing diagnostic; cached report reads do not repeat it. Pass
  `{ diagnostics: 'silent' }` to `applyManufacturingCompensation` or
  `compensateMesh` to suppress it for that call (see
  [Model diagnostics](./model-diagnostics.md)).

## Failure behavior

Unknown printer/material ids, unknown fit names or orientations, non-finite
or negative gaps/densities or wall guidance, and invalid shrinkage fractions
throw descriptive errors naming the field. A missing calibration is a
diagnostic, not a silent fallback. Nothing is written to disk by this entry
point: persist records as JSON/YAML data in your own files or parameter
documents.

## Try it

<<< @/demos/manufacturing-calibration.sculpt.ts

<Demo name="manufacturing-calibration" />

Runnable example: `example/manufacturing/calibration.sculpt.ts`, compiled
headlessly with:

```sh
tsculpt compile example/manufacturing/calibration.sculpt.ts -o calibration.stl
```

## See also

- [Parameter files](./parameter-files.md) — saving the manufacturing bucket.
- [Parameter workspace](./parameter-workspace.md) — reachability and library buckets.
- [Mating fits](./mating-fits.md) — deriving matched male/female pairs with signed clearance from one profile.
