---
title: integration-demos
---

# Integrated examples

These runnable examples combine modeling, parameter, manufacturing and
inspection features into complete objects. Each file supplies a default and an
alternate parameter document under `example/parameters/integration/`.
Manufacturing library values live in the documented `libraries:` bucket
(`tsculpt/manufacturing`) when provided in a document.

They demonstrate the high-level `tsculpt/manufacturing` workflows rather than
local clearance formulas or frozen mesh outputs:

- **Coat rack** — one shared mating-fit resolution drives every hub, foot and
  hook socket/bore from **Rod diameter** plus either a shared public coupon
  calibration **Fit** (`press`/`snug`/`sliding`/`loose`) or an explicit
  **Clearance per side**. Geometry is composed from public contours, lofts,
  cylinders, tubes, frames and unions; the frozen direct coat-rack baseline is
  benchmark-only.
- **LEGO brick and plate** — public box/cylinder/gridArray operations build the
  brick/plate with open-bottom cavity and patterned studs/tubes; wall, stud and
  tube limits are reported through `analyzePrintFeatures` for the selected
  **Process profile** (`fdm`, `fdm-fine`, `sla`). The stacked preview seats the
  plate on the brick and proves no unintended solid overlap with a public
  boolean intersection.
- **Electronics enclosure** — shared controls define dimensions, board
  keep-outs, mounting seats, buttons, vents, engraving and the optional gasket.
  Fit/profile/compensation controls are sourced from the manufacturing
  descriptors (`lib:tsculpt/manufacturing:*`, including **Printer**,
  **Material**, **Orientation** and **Feature class**) through
  `manufacturingSelectionFromValues` and shared coupon calibration; button and
  footprint clearances use `matingPair`, board seats use `fastenerSeat`, snap
  fastening uses `printJoint`, compensation uses
  `applyManufacturingCompensation` and the lid reports wall/engraving limits
  through `analyzePrintFeatures`. Multipart output excludes the reference PCB.
- **Articulated arm** — pin and hole diameters resolve through `matingPair`;
  valid poses follow forward kinematics, and **Obstruction** reports the actual
  elbow-joint collision and minimum gap through `checkAssemblyPath`.
- **Duct manifold** — the inlet and branches loft around shared frames, the
  branch wall/bore resolves through the public mating-fit cutter and
  **Branch gap** controls spacing, and wall limits and hollow-passage drainage
  are reported through `analyzePrintFeatures` and `drainCavities`.

## Run in the viewer or CLI

```sh
npx tsculpt dev
npx tsculpt dev example/electronics-enclosure.sculpt.ts
npx tsculpt compile example/coat-rack.sculpt.ts -o hub.stl
npx tsculpt compile example/lego.sculpt.ts --params-file example/parameters/integration/lego.alternate.yaml -o plate.stl
npx tsculpt compile example/electronics-enclosure.sculpt.ts --params-file example/parameters/integration/electronics-enclosure.alternate.yaml -o enclosure.stl
npx tsculpt compile example/articulated-arm.sculpt.ts --params-file example/parameters/integration/articulated-arm.alternate.yaml -o arm.stl
npx tsculpt compile example/duct-manifold.sculpt.ts --params-file example/parameters/integration/duct-manifold.alternate.yaml -o manifold.stl
```

## Examples and controls

| Example | Exports and controls | Configuration documents |
|---|---|---|
| [Coat rack](../../example/coat-rack.sculpt.ts) | `hangerHub` (default), `foot`, `centerHooks`, `sideHooks`; shared **Rod diameter**, **Socket depth**, **Foot angle from vertical**, **Hook reach**, **Rod angle from vertical**, **Fit** (shared calibrated `press`/`snug`/`sliding`/`loose`) / explicit **Clearance per side**, preview-only **Show rods** | `example/parameters/integration/coat-rack.{default,alternate}.yaml` |
| [LEGO brick and plate](../../example/lego.sculpt.ts) | `brick` (default, **Height**), `brickStandard`, `plate`, preview-only `assembly` / `stacked`; shared **Process profile** (`fdm`/`fdm-fine`/`sla`) for print-feature limits | `example/parameters/integration/lego.{default,alternate}.yaml` |
| [Electronics enclosure](../../example/electronics-enclosure.sculpt.ts) | `assembly` (default and preview-only), `base`, `lid`, `buttons`, `gasket` printable parts; `pcb` reference only; `exploded` preview-only. Model controls cover dimensions, board keep-outs, mounting seats, **Fastening** (`insert`/`snap`), **Button diameter**, ventilation, **Label**, optional **Gasket**, **Engrave depth** and **Exploded**. Manufacturing descriptor controls (`libraries: tsculpt/manufacturing`) cover **Printer**, **Material**, **Fit**, **Input allowance per side**, **Orientation**, **Feature class**, compensation shrinkage/hole correction/first-layer relief and minimum wall/feature limits. Multipart output excludes the PCB. | `example/parameters/integration/electronics-enclosure.{default,alternate}.yaml` |
| [Articulated arm](../../example/articulated-arm.sculpt.ts) | `assembly` (default and preview-only), `obstructed`, `base`, `link1`/`lowerLink`, `link2`/`upperLink`, `pin`/`basePin`/`elbowPin`/`tipPin`, `obstacle`. Controls cover both joint angles, link lengths and sections, pin diameter and play, base diameter and **Obstruction**. | `example/parameters/integration/articulated-arm.{default,alternate}.yaml` |
| [Duct manifold](../../example/duct-manifold.sculpt.ts) | `manifold` (default, aliases `duct`/`complete`), `inspection` (aliases `section`/`cutaway`). Controls cover **Outlet angle**, **Section size**, **Wall thickness** and **Branch gap**. | `example/parameters/integration/duct-manifold.{default,alternate}.yaml` |

Part exports use shared build coordinates and labels. Parameter labels, defaults,
types and ranges are declared once in each export's signature; part exports
expose only controls that affect their mesh, while shared labels retain
identical declarations across exports. Print placements live in the
assembly/multipart manifest, and pose or explosion controls never change the
part print coordinates. Manufacturing reports are surfaced as informational
findings showing resolved allowances, fit sources, compensation corrections,
print-feature limits, drainage status and collision results.

## Checks

`npm run test:smoke` compiles every export at defaults and valid parameter limits,
checks dimensions, volumes, multipart placements and topology, and compares the
alternate configuration documents through the CLI. Integration tests also load
the provided parameter documents through the viewer decoder, apply viewer
control edits, compare CLI alternate outputs by dimensions and volume, and
assert the manufacturing reports and resolved allowances (fit source/allowance,
mating diameters, print-feature limits, drainage and assembly-path results)
rather than legacy clearance formulas or frozen mesh metrics. The coat-rack
paired benchmark is `coat-rack-hub-direct-parameter-sequence` in
`press/docs/benchmarks.md` and exercises the recast example; the frozen direct
reference is benchmark-only.
