# integration-demos Specification

## Purpose

Provide shipped integrated example sculpts that combine public modeling and manufacturing operations into printable, reproducible multi-part models.

## Requirements

### Requirement: Consumer authoring workflow

The five sculpts SHALL express their geometry and manufacturing relationships using public composable values. Ordinary part construction SHALL require no intermediate mesh computation, mesh casts, manual face aggregation, author-managed evaluation caches or preview-time packaging, export/readback, analysis or report formatting. Preview and multipart output SHALL derive from one definition of each member's geometry, role and assembly/print placement.

#### Scenario: Evaluate a printable export

- **WHEN** the viewer or CLI evaluates an individual part or the assembly preview
- **THEN** the export SHALL return its composed geometry directly without invoking packaging, export readback or print-feature analysis
- **AND** each export SHALL expose its relevant design controls with consistent shared values across exports
- **AND** changing an exploded or posed preview SHALL leave printable member geometry and print coordinates unchanged.

### Requirement: Manufacturing configuration and verification

Applicable parts SHALL consume standard printing parameters and expose the results of manufacturing checks independently of sculpt-authored log messages. Mating geometry SHALL use resolved profiles, cutters, members or shared resolved dimension results directly; operations needing scalar dimensions SHALL derive them as modeling values rather than by scanning profile vertices, reading diagnostic reports or building dummy solids.

#### Scenario: Resolve a mating feature

- **WHEN** the selected printing material or fit changes for a calibrated fit
- **THEN** dependent socket and bore features SHALL use the corresponding resolved geometry and expose the allowance, source and resolved profile dimensions through the public manufacturing result and host analysis
- **AND** the sculpt SHALL require no catalog redeclaration, selection adapter, calibration generation, local vertex-scanning helper or dummy mating solid.

### Requirement: Reproducible integrated models

Each example SHALL provide an assembly preview, individually callable printable exports and two reproducible configurations. The viewer worker and CLI SHALL evaluate the saved configurations with matching bounds and material-sensitive measurements such as the rack's calibrated socket diameter. Printable members SHALL be closed and consistently oriented. Changing the preview pose SHALL leave part geometry and print coordinates unchanged.

#### Scenario: Coat-rack mating fits

- **WHEN** `coat-rack.sculpt.ts` is evaluated across default and extreme socket depths and foot angles with rods hidden and visible and across fit or clearance selections
- **THEN** hub (alias hangerHub), foot, centerHooks and sideHooks SHALL retain their public printable entry points, the default export SHALL mount the rack from shared member definitions and `multipart` SHALL lay out its printable pieces, all SHALL respond to one Rod diameter label and resolve socket and hook clearances through the public mating-fit allowance workflow from one shared fit source
- **AND** the foot SHALL resolve one mating pair for both its bore radius and socket member
- **AND** changing the selected clearance or calibrated fit SHALL update every mating diameter consistently and report the resolved per-side allowance
- **AND** socket-depth and foot-angle edits in the current mounted preview SHALL reach the matching displayed frame in under 75 ms median (the headless double-rAF presentation floor alone is ~33 ms, so a 50 ms budget is unreachable on shared CI runners), with p95 recorded alongside the median

#### Scenario: LEGO brick and plate

- **WHEN** `lego.sculpt.ts` builds the default `brick` at Height 9.6 or 3.2 mm
- **THEN** it SHALL match `brickStandard` or `plate` respectively, with a 31.8 × 15.8 mm footprint and total height of 11.4 or 5.0 mm including studs
- **AND** eight studs and three underside tubes SHALL follow the same 8 mm pitch, with tubes centered between adjacent groups of four studs
- **AND** wall, stud and tube features SHALL be evaluated through host-managed public print-feature analysis explicitly declared for the export and driven from the selected process profile, including selecting SLA once in a saved configuration to observe the 0.3 mm wall limit
- **AND** the viewer SHALL deliver the mesh first and attach the host report to the matching render only after deferred analysis, while the CLI may wait for its report
- **AND** an unrelated model parameter named `Process profile` SHALL NOT trigger manufacturing preset lookup or fail compilation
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
- **THEN** the inlet SHALL connect to both outlets, the wall SHALL remain a closed solid with no unintended internal partitions and the square bore SHALL be the outer section inset directly by `2 * wall`
- **AND** wall and feature limits SHALL be checked through public print-feature analysis and hollow passage openness through the public drainage or clearance operation in host/test code without model-time analysis reporting
