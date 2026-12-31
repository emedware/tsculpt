## ADDED Requirements

### Requirement: Consumer authoring workflow

The five sculpts SHALL express their geometry and manufacturing relationships using public composable values. Ordinary part construction SHALL require no intermediate mesh computation, mesh casts, manual face aggregation or author-managed evaluation caches.

#### Scenario: Evaluate a printable export

- **WHEN** the viewer or CLI evaluates an individual part
- **THEN** the export SHALL return its composed geometry directly
- **AND** each export SHALL expose its relevant design controls with consistent shared values across exports.

### Requirement: Manufacturing configuration and verification

Applicable parts SHALL consume standard printing parameters and expose the results of manufacturing checks independently of sculpt-authored log messages.

#### Scenario: Resolve a mating feature

- **WHEN** the selected printing material changes for a calibrated fit
- **THEN** dependent features SHALL use the corresponding resolved geometry and report the allowance and its source
- **AND** the sculpt SHALL require no catalog redeclaration, selection adapter or calibration generation.

### Requirement: Reproducible integrated models

Each example SHALL provide an assembly preview, individually callable printable exports and two reproducible configurations. Viewer and CLI SHALL produce matching dimensions from the same configuration. Printable members SHALL be closed and consistently oriented. Changing the preview pose SHALL leave part geometry unchanged.

#### Scenario: Coat-rack mating fits

- **WHEN** `coat-rack.sculpt.ts` is evaluated across default and extreme socket depths and foot angles with rods hidden and visible and across fit or clearance selections
- **THEN** hangerHub, foot, centerHooks and sideHooks SHALL retain their public entry points, respond to one Rod diameter label and resolve socket and hook clearances through the public mating-fit allowance workflow from one shared fit source
- **AND** changing the selected clearance or calibrated fit SHALL update every mating diameter consistently and report the resolved per-side allowance
- **AND** the frozen direct source SHALL remain a benchmark reference rather than a required output mesh

#### Scenario: LEGO brick and plate

- **WHEN** `lego.sculpt.ts` builds the default `brick` at Height 9.6 or 3.2 mm
- **THEN** it SHALL match `brickStandard` or `plate` respectively, with a 31.8 × 15.8 mm footprint and total height of 11.4 or 5.0 mm including studs
- **AND** eight studs and three underside tubes SHALL follow the same 8 mm pitch, with tubes centered between adjacent groups of four studs
- **AND** wall, stud and tube features SHALL be evaluated through public print-feature analysis against the selected process profile
- **AND** the assembly preview SHALL seat the plate on the brick with the lower studs inside the upper cavity and no unintended solid overlap through public shell, pattern and joint operations rather than local insertion margins

#### Scenario: Electronics enclosure

- **WHEN** the PCB footprint, fit, fastening or manufacturing profile changes in `electronics-enclosure.sculpt.ts`
- **THEN** assembly, base, lid, pcb, buttons and gasket exports SHALL stay aligned, mounting seats SHALL use the public fastener-seat operation, button and lid clearances SHALL use public mating-fit resolution, and lid fastening SHALL use public print-joint or fastener-seat workflows
- **AND** snap and insert variants SHALL retain board keep-outs, ventilation and engraving, with the PCB excluded from printable parts, the optional gasket separately exportable, and wall and engraving limits reported through public print-feature analysis
- **AND** the exploded view SHALL change placements only

#### Scenario: Articulated arm

- **WHEN** either joint of `articulated-arm.sculpt.ts` moves through the declared range
- **THEN** base, links and pins SHALL retain concentric axes and pin/hole clearance from public mating-fit allowance resolution, the tip SHALL follow the two-link reference within sampling tolerance, and public assembly-path analysis SHALL report the intermediate collision and minimum gap on obstructed travel

#### Scenario: Duct manifold

- **WHEN** outlet angle, section size or wall thickness changes in `duct-manifold.sculpt.ts`
- **THEN** the inlet SHALL connect to both outlets, the wall SHALL remain a closed solid with no unintended internal partitions and sections SHALL show the requested thickness within sampling tolerance
- **AND** wall and feature limits SHALL be reported through public print-feature analysis and hollow passage openness SHALL be checked through the public drainage or clearance operation
