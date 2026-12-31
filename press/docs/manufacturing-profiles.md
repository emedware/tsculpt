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
hidden, and known manufacturing operations (mating, joints, threads, fastener
seats, split keys, mass and compensation) contribute per-export reachability
for the controls they consume, so unrelated compensation/validation controls
stay absent. Using a material-dependent operation without exporting a
descriptor is enough to publish the standard manufacturing controls: the
viewer infers the descriptor from reachability and the CLI validates saved
manufacturing selections against the same inferred controls. When a
relationship fixes its own defined `fit` (for example
`matingPair(profile, { fit: 'sliding' })`, including through a simple local
`const` binding), the shared `Fit` control is omitted because it cannot change
that relationship; with no relationship fit it is exposed, and when the value
could be `undefined` shared `Fit` remains available as conditional. Values persist in parameter files under
`libraries: { "tsculpt/manufacturing": { … } }` and resolve back with
`manufacturingSelectionFromValues(values)` (bare or namespaced labels).

## Shared printing context

The viewer and CLI expose one shared printer/material selection per model
evaluation. Evaluation installs the selected library bucket as an
evaluation-scoped printing context; exports that don't declare `lib:` labels
or map library keys by hand consume it through the manufacturing operations:

```ts
import { ContourBase, v2 } from 'tsculpt'
import { currentPrintingSelection, materialMassGrams, matingPair } from 'tsculpt/manufacturing'

// No `lib:tsculpt/manufacturing:*` labels in the export signature.
export default function part({ 'Pin diameter': pinDiameter = 10 }) {
	const profile = ContourBase.from(
		Array.from({ length: 64 }, (_, i) => {
			const a = (2 * Math.PI * i) / 64
			return v2((pinDiameter / 2) * Math.cos(a), (pinDiameter / 2) * Math.sin(a))
		})
	)
	// Relationship fit intent stays on the relationship; shared printer,
	// material, orientation, feature class and allowance defaults come from
	// the active evaluation.
	const joint = matingPair(profile, { fit: 'sliding' })
	const selection = currentPrintingSelection() // printer, material, fit, compensation, validation
	const massGrams = materialMassGrams(1000)
	void selection
	void massGrams
	return joint.socket
}
```

Publish `calibrationRecords` as a module export (an array of version-1
records from `createCalibrationRecord` / `calibrationRecordFromCoupon`, or a
function returning that array) to let the viewer and CLI attach fixture or
configuration calibrations to every evaluation. Function exports that read
`currentPrintingSelection()` or other context state are invoked inside the
host-managed printing context in both CLI and viewer worker paths. Records can
also be supplied explicitly with
`withPrintingContext({ values, calibrationRecords, selection }, fn)` (the
`(fn, context)` order is also accepted).

Evaluation ownership is host-managed: use `withPrintingEvaluation(context, fn)`
(also accepts `(fn, context)`) as the root/queue entry point for independent
host evaluations, including empty selections. Within a host-managed
evaluation, manufacturing operations observe that evaluation's printing
context across awaited work. Hosts with native async context isolate
independent evaluations per async execution, so concurrent partial selections
never inherit another in-flight evaluation's values. A host may serialize
independent evaluations to provide this guarantee; root evaluations do not
inherit fields from an outer or previous context, and the context is released
in `finally` on success or failure before the next evaluation is admitted. In
fallback hosts without a native async-context primitive, root evaluations
serialize on a turn — including roots launched while another turn is held —
and hold their context across awaits; unwrapped reads during that held turn
may observe the active fallback context (ambient) and are not promised
isolation. `withPrintingContext` handles nested and top-level requests:
same-context nested requests overlay consistently across awaits; a nested
request for a different context runs isolated without outer-field inheritance
where native async context exists, and in fallback hosts is rejected explicitly
before invoking its callback or changing the active context.

Every manufacturing operation that depends on the shared selection consumes
it: `matingPair`/`printJoint`/`printThread`/`threadPair`/`fastenerSeat`/split
keys resolve fit, printer, material, orientation and calibrations from the
active context even without local allowance options (thread operations keep
their own `featureClass: 'thread'` default unless explicitly overridden);
`analyzePrintFeatures` uses the context's minimum-wall and minimum-feature
guidance when profile options are omitted; `drainCavities` uses the shared
minimum-wall guidance when `minWallMm`/`materialId` are omitted; and
`correctedHoleSizeMm`, `boreFrameMesh`, `applyManufacturingCompensation` and
`compensateMesh` fall back to the shared compensation profile when their
compensation argument is omitted (`compensateMesh` resolves the shared profile
when the computed mesh resolves inside the evaluation, not at construction
time). Static reachability advertises only the controls each operation actually
reads.

Allowance precedence is unchanged: an explicit per-side allowance (including
an explicit `clearance: 0`) wins over calibration independently of automatic
selection, then the relationship's calibrated fit, then the bucket default,
then zero. A relationship's `fit` remains per-relationship and overrides the
shared `Fit` default. The shared allowance control has distinct
**Input allowance mode** (`automatic` or `explicit`) and numeric
**Input allowance per side** states: selecting `explicit` with `0` requests a
zero allowance through saved settings, while `automatic` resolves the
relationship fit/default. For compatibility, legacy saved values that omit
the mode still interpret `0` as automatic and a non-zero value as explicit. A
missing calibration is diagnosed on the report and never synthesizes or reuses
a record; nominal stock dimensions stay unchanged (for example a fixed-share
male stays at its nominal diameter). Legacy parameter files without a
`libraries` bucket keep loading and evaluating as before, and process
compensation remains opt-in and applied once per evaluation.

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
