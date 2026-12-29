# feature-demos Specification

## Purpose

Provide editable files under example/features that isolate the behavior of shipped public modeling operations.

## Requirements

### Requirement: Interactive feature comparisons

Each demo SHALL expose labeled parameters and callable default and named geometry exports, compile at defaults and valid range endpoints and update visibly in the viewer.

#### Scenario: Fillet and chamfer

- **WHEN** a user compares a sharp box with chamfered and filleted copies in `fillet-chamfer.sculpt.ts`
- **THEN** zero size restores the sharp shape, increasing fillet segments refines the rounding and the narrow prism variant demonstrates clamping while remaining printable

#### Scenario: Shell thickness

- **WHEN** the wall control changes in `shell.sculpt.ts`
- **THEN** the complete hollow box retains its exterior dimensions and the cutaway reveals the requested wall thickness on opposite sides

#### Scenario: Loft caps and inclination

- **WHEN** a user varies the upper size and tilt in `loft.sculpt.ts`
- **THEN** the equal-count sections connect in order, the capped variant is a closed solid and the open variant has exactly two boundary loops

#### Scenario: Loft correspondence and bores

- **WHEN** a user varies the diameter, tilt and seam twist in `loft.sculpt.ts`
- **THEN** the square-to-circle export keeps every circle vertex and joins each square corner to its anchored circle vertex, and the reducer export keeps two identified bores open while the upper sections list them in swapped order

#### Scenario: Text counters

- **WHEN** a user extrudes BO with left, center and right alignment in `text.sculpt.ts` offline
- **THEN** alignment shifts the text relative to a fixed origin without resizing it, the three counters stay open and the font license accompanies the local bytes

#### Scenario: Projection and thickening

- **WHEN** a user projects a bracket onto an inclined plane and thickens the planar result in `projection.sculpt.ts`
- **THEN** the source bracket and flattened plate exports compile, the plate lies centered on Z = 0 with the requested thickness and its footprint matches the inclination

#### Scenario: Topology repair modes

- **WHEN** a user selects Original, Default or Opt-in for the non-planar opening or non-manifold seam in `repair.sculpt.ts`
- **THEN** opt-in repair fills the opening and separates the seam shells while Original and Default leave the damage, and repair counts are reported

#### Scenario: Mesh resolution

- **WHEN** a user refines and simplifies a closed box or an open box in `mesh-resolution.sculpt.ts`
- **THEN** each subdivision iteration multiplies the face count by four while the part stays closed, decimation reduces toward the requested target and reports when topology stops it first, and the open box keeps its four-edge rim split into twice as many edges per iteration

#### Scenario: Surface sewing

- **WHEN** a user varies the box size and lid subdivision in `stitching.sculpt.ts`
- **THEN** six independently built panels with unequal lid-edge sampling sew into a watertight cube without Boolean cuts, with volume equal to the requested cube and zero unmatched edges, and the `lid` export shows the open subdivided lid panel alone

#### Scenario: Surface patches

- **WHEN** a user varies lift and sag in `patches.sculpt.ts`
- **THEN** the default export builds a smooth four-boundary patch whose four boundaries match the inputs with sampled tangent error within one degree and no corner gaps, and the `ruled` export preserves both unequal 5/3 sample chains without cracks or corner gaps

#### Scenario: Wall draft

- **WHEN** a user varies the draft angle in `draft.sculpt.ts`
- **THEN** the four selected enclosure walls tilt about the fixed bottom neutral plane while holding the bottom dimensions, and the `reversed` export reverses the wall slope and pull direction without moving the neutral section
