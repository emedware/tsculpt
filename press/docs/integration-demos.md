---
title: integration-demos
---

# Integrated examples

These runnable examples combine modeling, parameter, manufacturing and
inspection features into complete objects. Each file supplies a default and an
alternate parameter document under `example/parameters/integration/`.
Manufacturing global values live in the documented `globals:`
bucket keyed by `tsculpt/manufacturing`.

They demonstrate the high-level `tsculpt/manufacturing` workflows rather than
local clearance formulas, label lookup adapters or static mesh outputs. The
examples read shared printing controls from the active evaluation context;
`example/integration-calibrations.mjs` supplies explicit PLA and PETG fixture
records. Ordinary exports return composed geometry directly: hosts and tests
run standard print-feature, drainage and mating checks instead of packaging,
exporting or formatting reports on every preview evaluation.

- **Coat rack** — one shared mating-fit resolution drives every hub, foot and
  hook socket/bore from **Rod diameter** and the active shared printing
  context (**Fit** and **Input allowance mode**/**Input allowance per side**,
  calibrated from the fixture records). Geometry uses the resolved male/female
  profiles, socket member and their shared modeling dimensions rather than a
  diagnostic report; `foot` resolves one pair for both bore radius and socket.
  `hub` is the single printable hub export, the default export mounts the rack
  from shared member definitions, and `multipart` lays out its printable
  pieces for 3MF output (display rods stay reference geometry). Hub benchmark timings are available in the benchmark guide.
- **LEGO brick and plate** — composable box, cylinder, gridArray, union and
  subtract values build the brick/plate with open-bottom cavity and patterned
  studs/tubes without author-managed mesh caches. Hosts and tests run
  `analyzePrintFeatures` from the selected **Process profile** (`fdm`,
  `fdm-fine`, `sla`); the saved alternate configuration selects `sla` once and
  produces the 0.3 mm wall limit in the host report. The stacked preview keeps
  a separate seating check and proves no unintended solid overlap with a public
  boolean intersection.
- **Electronics enclosure** — shared controls define dimensions, board
  keep-outs, mounting seats, buttons, vents, engraving and the optional gasket.
  Fit/profile/compensation controls come from the shared manufacturing
  context (**Printer**, **Material**, **Fit**, **Input allowance per side**,
  **Orientation**, **Feature class**, compensation and validation limits);
  footprint and button profiles resolve through `matingProfiles`, board seats
  use `fastenerSeat`, snap fastening uses `printJoint`, and hole correction is
  applied at feature construction. One member definition per part supplies
  geometry, role and assembly/print placement to both preview and the
  `multipart` export; multipart output excludes the reference PCB and preview
  never performs an export round trip.
- **Articulated arm** — pin and hole geometry resolves from `matingProfiles`;
  one member definition supplies each part's placement to preview and
  multipart output, valid poses follow forward kinematics, and **Obstruction**
  runs the public `checkAssemblyPath` collision and minimum-gap check.
- **Duct manifold** — the inlet and branches loft around shared frames, the
  inner square bore is `sectionSize - 2 * wall`, and **Branch gap** controls
  spacing. Hosts and tests run `analyzePrintFeatures` wall checks and
  `drainCavities` passage-openness checks instead of invoking them on every
  export evaluation.

## Run in the viewer or CLI

```sh
npx tsculpt dev
npx tsculpt dev example/electronics-enclosure.sculpt.ts
npx tsculpt compile example/coat-rack.sculpt.ts -e hub -o hub.stl
npx tsculpt compile example/lego.sculpt.ts --params-file example/parameters/integration/lego.alternate.yaml -o plate.stl
npx tsculpt compile example/electronics-enclosure.sculpt.ts --params-file example/parameters/integration/electronics-enclosure.alternate.yaml -o enclosure.stl
npx tsculpt compile example/articulated-arm.sculpt.ts --params-file example/parameters/integration/articulated-arm.alternate.yaml -o arm.stl
npx tsculpt compile example/duct-manifold.sculpt.ts --params-file example/parameters/integration/duct-manifold.alternate.yaml -o manifold.stl
```

## Examples and controls

| Example | Exports and controls | Configuration documents |
|---|---|---|
| [Coat rack](../../example/coat-rack.sculpt.ts) | mounted rack (default preview), `hub`/`hangerHub` (single printable hub, preview-only **Show rods**), `multipart` (3MF printable pieces), `foot`, `centerHooks`, `sideHooks`; model **Rod diameter**, **Socket depth**, **Foot angle from vertical**, **Hook reach**, **Rod angle from vertical**; shared manufacturing **Fit** and **Input allowance per side** | `example/parameters/integration/coat-rack.{default,alternate}.yaml` |
| [LEGO brick and plate](../../example/lego.sculpt.ts) | `brick` (default, **Height**), `brickStandard`, `plate`, preview-only `assembly` / `stacked`; shared **Process profile** (`fdm`/`fdm-fine`/`sla`) for print-feature limits | `example/parameters/integration/lego.{default,alternate}.yaml` |
| [Electronics enclosure](../../example/electronics-enclosure.sculpt.ts) | `assembly` (default and preview-only), `multipart`, `base`, `lid`, `buttons`, `gasket` printable parts; `pcb` reference only; `exploded` preview-only. Model controls cover dimensions, board keep-outs, mounting seats, **Fastening** (`insert`/`snap`), **Button diameter**, ventilation, **Label**, optional **Gasket**, **Engrave depth** and **Exploded**. Shared manufacturing controls (`globals: tsculpt/manufacturing`) cover **Printer**, **Material**, **Fit**, **Input allowance per side**, **Orientation**, **Feature class**, compensation shrinkage/hole correction/first-layer relief and minimum wall/feature limits. Multipart output excludes the PCB. | `example/parameters/integration/electronics-enclosure.{default,alternate}.yaml` |
| [Articulated arm](../../example/articulated-arm.sculpt.ts) | `assembly` (default and preview-only), `multipart`, `obstructed`, `base`, `link1`/`lowerLink`, `link2`/`upperLink`, `pin`/`basePin`/`elbowPin`/`tipPin`, `obstacle`. Controls cover both joint angles, link lengths and sections, pin diameter and play, base diameter and **Obstruction**. | `example/parameters/integration/articulated-arm.{default,alternate}.yaml` |
| [Duct manifold](../../example/duct-manifold.sculpt.ts) | `manifold` (default, aliases `duct`/`complete`), `inspection` (aliases `section`/`cutaway`). Controls cover **Outlet angle**, **Section size**, **Wall thickness** and **Branch gap**. | `example/parameters/integration/duct-manifold.{default,alternate}.yaml` |

Part exports use shared build coordinates and labels. Parameter labels, defaults,
types and ranges are declared once in each export's signature; part exports
expose only controls that affect their mesh, while shared labels retain
identical declarations across exports. Manufacturing controls come from the
shared printing context rather than model parameters. Print placements are
derived from the same member definitions as preview, and pose or explosion
controls never change part print coordinates. Hosts, tests and explicit
assembly checks expose fit allowances, print-feature limits, drainage status
and collision results; ordinary preview evaluation does not model, format or
package them.

## Checks

`npm run test:smoke` compiles every export at defaults and valid parameter limits,
checks dimensions, volumes, multipart placements and topology, and compares the
alternate configuration documents through the CLI. Integration tests also load
the provided parameter documents through the viewer decoder, apply viewer
control edits, evaluate saved configurations through both the viewer worker
and CLI (comparing bounds and the rack's calibrated socket diameter), exercise
multipart export and readback outside preview, evaluate independently exported
parts across PLA and PETG fixture selections, and assert public manufacturing
analysis results and resolved allowances (fit source/allowance, mating
diameters, print-feature limits, drainage and assembly-path results) rather
than legacy clearance formulas or recorded mesh metrics. See the [current rack responsiveness check](./benchmarks.md#current-rack-responsiveness).
