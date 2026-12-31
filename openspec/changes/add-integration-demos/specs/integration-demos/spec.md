# Spec Delta

## Purpose

Exercise shared model parameters and public operations across printable parts, assemblies and moving or hollow structures.

## ADDED Requirements

### Requirement: Reproducible integrated models

Each example SHALL provide an assembly preview, individually callable printable exports and two reproducible configurations. Viewer and CLI SHALL produce matching dimensions from the same configuration. Printable members SHALL be closed and consistently oriented. Changing the preview pose SHALL leave part geometry unchanged.

#### Scenario: Coat-rack compatibility

- **WHEN** `coat-rack.sculpt.ts` is evaluated at default and extreme socket depths and foot angles with rods hidden and visible
- **THEN** hangerHub, foot, centerHooks and sideHooks retain their public entry points, respond to one Rod diameter label and match the frozen default-diameter geometry and performance criteria in press/docs/benchmarks.md

#### Scenario: LEGO brick and plate

- **WHEN** `lego.sculpt.ts` builds the default `brick` at Height 9.6 or 3.2 mm
- **THEN** it SHALL match `brickStandard` or `plate` respectively, with a 31.8 × 15.8 mm footprint and total height of 11.4 or 5.0 mm including studs
- **AND** eight studs and three underside tubes SHALL follow the same 8 mm pitch, with tubes centered between adjacent groups of four studs
- **AND** the assembly preview SHALL seat the plate on the brick with the lower studs inside the upper cavity and no unintended solid overlap

#### Scenario: Electronics enclosure

- **WHEN** the PCB footprint, fit or fastening choice changes in `electronics-enclosure.sculpt.ts`
- **THEN** assembly, base, lid, pcb, buttons and gasket exports stay aligned, mounting seats follow the board and button gaps match the selected fit
- **AND** snap and insert variants retain board keep-outs, ventilation and engraving, with the PCB excluded from printable parts and the optional gasket separately exportable
- **AND** the exploded view changes placements only

#### Scenario: Articulated arm

- **WHEN** either joint of `articulated-arm.sculpt.ts` moves through the declared range
- **THEN** base, links and pins retain concentric axes and specified play, the tip follows the two-link reference within sampling tolerance and a deliberately obstructed travel test reports the intermediate collision

#### Scenario: Duct manifold

- **WHEN** outlet angle, section size or wall thickness changes in `duct-manifold.sculpt.ts`
- **THEN** the inlet connects to both outlets, the wall remains a closed solid with no unintended internal partitions and sections show the requested thickness within sampling tolerance
